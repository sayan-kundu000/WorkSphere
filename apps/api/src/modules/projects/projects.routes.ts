import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/client.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { realtimeHub } from '../../realtime/hub.js';
import { ConflictError, NotFoundError } from '../../utils/errors.js';

export const projectsRouter = Router();
projectsRouter.use(authenticate);

projectsRouter.get('/', async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 20)));
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const offset = (page - 1) * pageSize;

    const params: unknown[] = [req.auth!.organizationId];
    let whereClause = 'p.organization_id = $1';
    if (status) {
      params.push(status);
      whereClause += ` AND p.status = $${params.length}`;
    }

    const itemsRes = await query(
      `SELECT p.*,
              u.full_name AS owner_name,
              COUNT(DISTINCT t.id)::int AS task_count,
              COUNT(DISTINCT t.id) FILTER (WHERE t.status = 'done')::int AS done_count
       FROM projects p
       LEFT JOIN users u ON u.id = p.owner_id
       LEFT JOIN tasks t ON t.project_id = p.id AND t.organization_id = p.organization_id
       WHERE ${whereClause}
       GROUP BY p.id, u.full_name
       ORDER BY p.created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, offset],
    );

    const countRes = await query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM projects p WHERE ${whereClause}`,
      params,
    );

    res.json({
      items: itemsRes.rows,
      pagination: {
        page,
        pageSize,
        total: countRes.rows[0]?.total ?? 0,
      },
    });
  } catch (err) {
    next(err);
  }
});

const createProjectSchema = z.object({
  name: z.string().min(2).max(180),
  key: z.string().min(2).max(16).regex(/^[A-Z0-9]+$/, 'Key must be uppercase alphanumeric'),
  description: z.string().max(2000).optional(),
  status: z.enum(['planning', 'active', 'at_risk', 'completed', 'archived']).optional(),
  teamId: z.string().uuid().optional(),
  dueDate: z.string().optional(),
});

projectsRouter.post(
  '/',
  requireRole('org_owner', 'project_manager'),
  validateBody(createProjectSchema),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof createProjectSchema>;
      const existing = await query(
        `SELECT id FROM projects WHERE organization_id = $1 AND key = $2`,
        [req.auth!.organizationId, body.key],
      );
      if (existing.rowCount > 0) {
        throw new ConflictError(`Project key '${body.key}' already exists in this organization`);
      }

      const project = await withTransaction(async (tx) => {
        const resProj = await tx.query<{ id: string }>(
          `INSERT INTO projects (organization_id, team_id, name, key, description, status, owner_id, due_date)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING *`,
          [
            req.auth!.organizationId,
            body.teamId ?? null,
            body.name,
            body.key,
            body.description ?? '',
            body.status ?? 'active',
            req.auth!.userId,
            body.dueDate ?? null,
          ],
        );

        await tx.query(
          `INSERT INTO activity_events (organization_id, project_id, actor_id, event_type, summary)
           VALUES ($1, $2, $3, 'project.created', $4)`,
          [req.auth!.organizationId, resProj.rows[0].id, req.auth!.userId, `Created project ${body.key}: ${body.name}`],
        );

        await tx.query(
          `INSERT INTO audit_logs (organization_id, actor_id, action, resource_type, resource_id, request_id)
           VALUES ($1, $2, 'project.created', 'project', $3, $4)`,
          [req.auth!.organizationId, req.auth!.userId, resProj.rows[0].id, req.requestId],
        );

        return resProj.rows[0];
      });

      realtimeHub.emitToOrg(req.auth!.organizationId, 'project.created', project);
      res.status(201).json({ project });
    } catch (err) {
      next(err);
    }
  },
);

projectsRouter.get('/:projectId', async (req, res, next) => {
  try {
    const projectRes = await query(
      `SELECT p.*, u.full_name AS owner_name
       FROM projects p
       LEFT JOIN users u ON u.id = p.owner_id
       WHERE p.id = $1 AND p.organization_id = $2`,
      [req.params.projectId, req.auth!.organizationId],
    );
    if (projectRes.rowCount === 0) throw new NotFoundError('Project');

    const milestonesRes = await query(
      `SELECT * FROM milestones WHERE project_id = $1 AND organization_id = $2 ORDER BY due_date ASC NULLS LAST`,
      [req.params.projectId, req.auth!.organizationId],
    );

    res.json({
      project: projectRes.rows[0],
      milestones: milestonesRes.rows,
    });
  } catch (err) {
    next(err);
  }
});

const milestoneSchema = z.object({
  title: z.string().min(2).max(180),
  description: z.string().max(1000).optional(),
  dueDate: z.string().optional(),
});

projectsRouter.post(
  '/:projectId/milestones',
  requireRole('org_owner', 'project_manager'),
  validateBody(milestoneSchema),
  async (req, res, next) => {
    try {
      const { title, description = '', dueDate } = req.body as z.infer<typeof milestoneSchema>;
      const proj = await query(`SELECT id FROM projects WHERE id = $1 AND organization_id = $2`, [
        req.params.projectId,
        req.auth!.organizationId,
      ]);
      if (proj.rowCount === 0) throw new NotFoundError('Project');

      const ms = await query(
        `INSERT INTO milestones (organization_id, project_id, title, description, due_date)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [req.auth!.organizationId, req.params.projectId, title, description, dueDate ?? null],
      );
      res.status(201).json({ milestone: ms.rows[0] });
    } catch (err) {
      next(err);
    }
  },
);
