import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { query, withTransaction } from '../../db/client.js';
import { authenticate, signAccessToken, type OrgRole } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { AppError, ConflictError, UnauthorizedError } from '../../utils/errors.js';

export const authRouter = Router();

const registerSchema = z.object({
  organizationName: z.string().min(2).max(160),
  fullName: z.string().min(2).max(160),
  email: z.string().email(),
  password: z.string().min(8).max(128),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  organizationSlug: z.string().optional(),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(10),
});

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) +
    '-' +
    Math.random().toString(36).slice(2, 6)
  );
}

authRouter.post('/register', validateBody(registerSchema), async (req, res, next) => {
  try {
    const { organizationName, fullName, email, password } = req.body as z.infer<typeof registerSchema>;
    const normalizedEmail = email.toLowerCase();

    const existing = await query('SELECT id FROM users WHERE email = $1', [normalizedEmail]);
    if (existing.rowCount > 0) {
      throw new ConflictError('An account with this email already exists');
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const refreshRaw = crypto.randomBytes(40).toString('hex');
    const familyId = uuidv4();

    const result = await withTransaction(async (tx) => {
      const orgRes = await tx.query<{ id: string; name: string; slug: string; plan: string }>(
        `INSERT INTO organizations (name, slug, plan) VALUES ($1, $2, 'starter') RETURNING id, name, slug, plan`,
        [organizationName, slugify(organizationName)],
      );
      const userRes = await tx.query<{ id: string; email: string; full_name: string }>(
        `INSERT INTO users (email, full_name, password_hash) VALUES ($1, $2, $3) RETURNING id, email, full_name`,
        [normalizedEmail, fullName, passwordHash],
      );
      const org = orgRes.rows[0];
      const user = userRes.rows[0];

      await tx.query(
        `INSERT INTO memberships (organization_id, user_id, role) VALUES ($1, $2, 'org_owner')`,
        [org.id, user.id],
      );

      await tx.query(
        `INSERT INTO refresh_tokens (user_id, organization_id, token_hash, family_id, expires_at)
         VALUES ($1, $2, $3, $4, NOW() + ($5 || ' days')::interval)`,
        [user.id, org.id, hashToken(refreshRaw), familyId, String(env.refreshTokenTtlDays)],
      );

      await tx.query(
        `INSERT INTO audit_logs (organization_id, actor_id, action, resource_type, resource_id, request_id)
         VALUES ($1, $2, 'org.registered', 'organization', $4, $3)`,
        [org.id, user.id, req.requestId, String(org.id)],
      );

      return { org, user };
    });

    const accessToken = signAccessToken({
      sub: result.user.id,
      email: result.user.email,
      fullName: result.user.full_name,
      orgId: result.org.id,
      role: 'org_owner',
      isPlatformAdmin: false,
    });

    res.status(201).json({
      accessToken,
      refreshToken: refreshRaw,
      user: {
        id: result.user.id,
        email: result.user.email,
        fullName: result.user.full_name,
        role: 'org_owner',
        isPlatformAdmin: false,
      },
      organization: result.org,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', validateBody(loginSchema), async (req, res, next) => {
  try {
    const { email, password, organizationSlug } = req.body as z.infer<typeof loginSchema>;
    const userRes = await query<{
      id: string;
      email: string;
      full_name: string;
      password_hash: string;
      is_platform_admin: boolean;
      avatar_color: string;
    }>(`SELECT id, email, full_name, password_hash, is_platform_admin, avatar_color FROM users WHERE email = $1`, [
      email.toLowerCase(),
    ]);

    if (userRes.rowCount === 0) {
      throw new UnauthorizedError('Invalid email or password');
    }
    const user = userRes.rows[0];
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const membershipsRes = await query<{
      organization_id: string;
      org_name: string;
      org_slug: string;
      org_plan: string;
      role: OrgRole;
    }>(
      `SELECT m.organization_id, o.name AS org_name, o.slug AS org_slug, o.plan AS org_plan, m.role
       FROM memberships m
       JOIN organizations o ON o.id = m.organization_id
       WHERE m.user_id = $1 AND m.status = 'active'
       ORDER BY m.created_at ASC`,
      [user.id],
    );

    if (membershipsRes.rowCount === 0) {
      throw new AppError(403, 'NO_ACTIVE_ORG', 'No active organization memberships found');
    }

    const activeMembership = organizationSlug
      ? membershipsRes.rows.find((m) => m.org_slug === organizationSlug) ?? membershipsRes.rows[0]
      : membershipsRes.rows[0];

    const refreshRaw = crypto.randomBytes(40).toString('hex');
    const familyId = uuidv4();

    await query(
      `INSERT INTO refresh_tokens (user_id, organization_id, token_hash, family_id, expires_at)
       VALUES ($1, $2, $3, $4, NOW() + ($5 || ' days')::interval)`,
      [user.id, activeMembership.organization_id, hashToken(refreshRaw), familyId, String(env.refreshTokenTtlDays)],
    );

    const accessToken = signAccessToken({
      sub: user.id,
      email: user.email,
      fullName: user.full_name,
      orgId: activeMembership.organization_id,
      role: activeMembership.role,
      isPlatformAdmin: user.is_platform_admin,
    });

    res.json({
      accessToken,
      refreshToken: refreshRaw,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.full_name,
        role: activeMembership.role,
        isPlatformAdmin: user.is_platform_admin,
        avatarColor: user.avatar_color,
      },
      organization: {
        id: activeMembership.organization_id,
        name: activeMembership.org_name,
        slug: activeMembership.org_slug,
        plan: activeMembership.org_plan,
      },
      memberships: membershipsRes.rows.map((m) => ({
        organizationId: m.organization_id,
        name: m.org_name,
        slug: m.org_slug,
        role: m.role,
      })),
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/refresh', validateBody(refreshSchema), async (req, res, next) => {
  try {
    const { refreshToken } = req.body as z.infer<typeof refreshSchema>;
    const tokenHash = hashToken(refreshToken);

    const existingRes = await query<{
      id: string;
      user_id: string;
      organization_id: string;
      family_id: string;
      revoked_at: string | null;
      expires_at: string;
    }>(
      `SELECT id, user_id, organization_id, family_id, revoked_at, expires_at
       FROM refresh_tokens WHERE token_hash = $1`,
      [tokenHash],
    );

    if (existingRes.rowCount === 0) {
      throw new UnauthorizedError('Invalid refresh token');
    }
    const existing = existingRes.rows[0];

    // Replay attack detection: if already revoked, revoke entire family immediately
    if (existing.revoked_at !== null) {
      await query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE family_id = $1 AND revoked_at IS NULL`, [
        existing.family_id,
      ]);
      throw new UnauthorizedError('Refresh token reuse detected; session family revoked');
    }

    if (new Date(existing.expires_at).getTime() < Date.now()) {
      throw new UnauthorizedError('Refresh token expired');
    }

    const nextRefreshRaw = crypto.randomBytes(40).toString('hex');
    const userInfo = await withTransaction(async (tx) => {
      await tx.query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1`, [existing.id]);
      await tx.query(
        `INSERT INTO refresh_tokens (user_id, organization_id, token_hash, family_id, expires_at)
         VALUES ($1, $2, $3, $4, NOW() + ($5 || ' days')::interval)`,
        [
          existing.user_id,
          existing.organization_id,
          hashToken(nextRefreshRaw),
          existing.family_id,
          String(env.refreshTokenTtlDays),
        ],
      );

      const uRes = await tx.query<{
        id: string;
        email: string;
        full_name: string;
        is_platform_admin: boolean;
        role: OrgRole;
      }>(
        `SELECT u.id, u.email, u.full_name, u.is_platform_admin, m.role
         FROM users u
         JOIN memberships m ON m.user_id = u.id AND m.organization_id = $2
         WHERE u.id = $1`,
        [existing.user_id, existing.organization_id],
      );
      return uRes.rows[0];
    });

    const accessToken = signAccessToken({
      sub: userInfo.id,
      email: userInfo.email,
      fullName: userInfo.full_name,
      orgId: existing.organization_id,
      role: userInfo.role,
      isPlatformAdmin: userInfo.is_platform_admin,
    });

    res.json({ accessToken, refreshToken: nextRefreshRaw });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', validateBody(refreshSchema), async (req, res, next) => {
  try {
    const { refreshToken } = req.body as z.infer<typeof refreshSchema>;
    const tokenHash = hashToken(refreshToken);
    await query(
      `UPDATE refresh_tokens SET revoked_at = NOW()
       WHERE family_id IN (SELECT family_id FROM refresh_tokens WHERE token_hash = $1)`,
      [tokenHash],
    );
    res.json({ ok: true, message: 'Session revoked' });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', authenticate, async (req, res, next) => {
  try {
    const orgRes = await query<{ id: string; name: string; slug: string; plan: string }>(
      `SELECT id, name, slug, plan FROM organizations WHERE id = $1`,
      [req.auth!.organizationId],
    );
    res.json({
      user: req.auth,
      organization: orgRes.rows[0],
    });
  } catch (err) {
    next(err);
  }
});
