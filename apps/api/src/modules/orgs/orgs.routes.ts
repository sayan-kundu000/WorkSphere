import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/client.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { enqueueNotification } from '../../queues/jobQueue.js';
import { ConflictError, NotFoundError } from '../../utils/errors.js';

export const orgsRouter = Router();
orgsRouter.use(authenticate);

orgsRouter.get('/organizations', async (req, res, next) => {
  try {
    if (req.auth!.isPlatformAdmin) {
      const allOrgs = await query(
        `SELECT o.*, COUNT(m.id)::int AS member_count
         FROM organizations o
         LEFT JOIN memberships m ON m.organization_id = o.id
         GROUP BY o.id
         ORDER BY o.created_at ASC`,
      );
      res.json({ items: allOrgs.rows });
      return;
    }

    const myOrgs = await query(
      `SELECT o.*, m.role, COUNT(m2.id)::int AS member_count
       FROM organizations o
       JOIN memberships m ON m.organization_id = o.id AND m.user_id = $1
       LEFT JOIN memberships m2 ON m2.organization_id = o.id
       GROUP BY o.id, m.role`,
      [req.auth!.userId],
    );
    res.json({ items: myOrgs.rows });
  } catch (err) {
    next(err);
  }
});

orgsRouter.get('/members', async (req, res, next) => {
  try {
    const result = await query(
      `SELECT u.id, u.email, u.full_name, u.avatar_color, m.role, m.status, m.created_at AS joined_at
       FROM memberships m
       JOIN users u ON u.id = m.user_id
       WHERE m.organization_id = $1
       ORDER BY m.created_at ASC`,
      [req.auth!.organizationId],
    );
    res.json({ items: result.rows });
  } catch (err) {
    next(err);
  }
});

const inviteSchema = z.object({
  email: z.string().email(),
  role: z.enum(['org_owner', 'project_manager', 'team_member', 'auditor']),
});

orgsRouter.post(
  '/invitations',
  requireRole('org_owner', 'project_manager'),
  validateBody(inviteSchema),
  async (req, res, next) => {
    try {
      const { email, role } = req.body as z.infer<typeof inviteSchema>;
      const normalized = email.toLowerCase();
      const token = crypto.randomBytes(20).toString('hex');

      const existing = await query(
        `SELECT id FROM invitations WHERE organization_id = $1 AND email = $2 AND accepted_at IS NULL`,
        [req.auth!.organizationId, normalized],
      );
      if (existing.rowCount > 0) {
        throw new ConflictError('An active invitation already exists for this email');
      }

      const created = await query<{ id: string; email: string; role: string; token: string; expires_at: string }>(
        `INSERT INTO invitations (organization_id, email, role, token, invited_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, NOW() + INTERVAL '7 days')
         ON CONFLICT (organization_id, email) DO UPDATE
           SET role = EXCLUDED.role, token = EXCLUDED.token, accepted_at = NULL, expires_at = NOW() + INTERVAL '7 days'
         RETURNING id, email, role, token, expires_at`,
        [req.auth!.organizationId, normalized, role, token, req.auth!.userId],
      );

      await query(
        `INSERT INTO audit_logs (organization_id, actor_id, action, resource_type, resource_id, request_id, details)
         VALUES ($1, $2, 'invitation.created', 'invitation', $3, $4, $5::jsonb)`,
        [req.auth!.organizationId, req.auth!.userId, created.rows[0].id, req.requestId, JSON.stringify({ email: normalized, role })],
      );

      await enqueueNotification({
        organizationId: req.auth!.organizationId,
        userId: req.auth!.userId,
        title: 'Invitation Dispatched',
        message: `Sent sandbox email invite to ${normalized} as ${role}.`,
        channel: 'email',
        idempotencyKey: `invite-${created.rows[0].id}-${token.slice(0, 8)}`,
      });

      res.status(201).json({ invitation: created.rows[0] });
    } catch (err) {
      next(err);
    }
  },
);

orgsRouter.get('/invitations', async (req, res, next) => {
  try {
    const result = await query(
      `SELECT id, email, role, token, accepted_at, expires_at, created_at
       FROM invitations
       WHERE organization_id = $1
       ORDER BY created_at DESC`,
      [req.auth!.organizationId],
    );
    res.json({ items: result.rows });
  } catch (err) {
    next(err);
  }
});

orgsRouter.get('/teams', async (req, res, next) => {
  try {
    const teamsRes = await query(
      `SELECT t.*, COUNT(tm.user_id)::int AS member_count
       FROM teams t
       LEFT JOIN team_members tm ON tm.team_id = t.id
       WHERE t.organization_id = $1
       GROUP BY t.id
       ORDER BY t.created_at ASC`,
      [req.auth!.organizationId],
    );
    res.json({ items: teamsRes.rows });
  } catch (err) {
    next(err);
  }
});

const teamSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(500).optional(),
});

orgsRouter.post(
  '/teams',
  requireRole('org_owner', 'project_manager'),
  validateBody(teamSchema),
  async (req, res, next) => {
    try {
      const { name, description = '' } = req.body as z.infer<typeof teamSchema>;
      const team = await withTransaction(async (tx) => {
        const resTeam = await tx.query<{ id: string }>(
          `INSERT INTO teams (organization_id, name, description) VALUES ($1, $2, $3) RETURNING *`,
          [req.auth!.organizationId, name, description],
        );
        await tx.query(
          `INSERT INTO audit_logs (organization_id, actor_id, action, resource_type, resource_id, request_id)
           VALUES ($1, $2, 'team.created', 'team', $3, $4)`,
          [req.auth!.organizationId, req.auth!.userId, resTeam.rows[0].id, req.requestId],
        );
        return resTeam.rows[0];
      });
      res.status(201).json({ team });
    } catch (err) {
      next(err);
    }
  },
);

orgsRouter.patch(
  '/members/:userId/role',
  requireRole('org_owner'),
  validateBody(z.object({ role: z.enum(['org_owner', 'project_manager', 'team_member', 'auditor']) })),
  async (req, res, next) => {
    try {
      const { userId } = req.params;
      const { role } = req.body as { role: string };
      const updated = await query(
        `UPDATE memberships SET role = $1 WHERE organization_id = $2 AND user_id = $3 RETURNING *`,
        [role, req.auth!.organizationId, userId],
      );
      if (updated.rowCount === 0) throw new NotFoundError('Membership');
      res.json({ membership: updated.rows[0] });
    } catch (err) {
      next(err);
    }
  },
);
