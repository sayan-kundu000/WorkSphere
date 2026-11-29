import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../../db/client.js';
import { authenticate, requireRole } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { enqueueNotification } from '../../queues/jobQueue.js';
import { realtimeHub } from '../../realtime/hub.js';
import { ConflictError, NotFoundError } from '../../utils/errors.js';

export const tasksRouter = Router();
tasksRouter.use(authenticate);

tasksRouter.get('/', async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 50)));
    const offset = (page - 1) * pageSize;

    const params: unknown[] = [req.auth!.organizationId];
    let where = 't.organization_id = $1';

    if (typeof req.query.projectId === 'string' && req.query.projectId) {
      params.push(req.query.projectId);
      where += ` AND t.project_id = $${params.length}`;
    }
    if (typeof req.query.status === 'string' && req.query.status) {
      params.push(req.query.status);
      where += ` AND t.status = $${params.length}`;
    }

    const itemsRes = await query(
      `SELECT t.*,
              p.name AS project_name,
              p.key AS project_key,
              u.full_name AS assignee_name,
              u.avatar_color AS assignee_color,
              (SELECT COUNT(*)::int FROM comments c WHERE c.task_id = t.id) AS comment_count,
              (SELECT COUNT(*)::int FROM attachments a WHERE a.task_id = t.id) AS attachment_count,
              (SELECT COUNT(*)::int FROM tasks st WHERE st.parent_task_id = t.id) AS subtask_count
       FROM tasks t
       JOIN projects p ON p.id = t.project_id
       LEFT JOIN users u ON u.id = t.assignee_id
       WHERE ${where}
       ORDER BY t.updated_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, offset],
    );

    const countRes = await query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM tasks t WHERE ${where}`,
      params,
    );

    res.json({
      items: itemsRes.rows,
      pagination: { page, pageSize, total: countRes.rows[0]?.total ?? 0 },
    });
  } catch (err) {
    next(err);
  }
});

const createTaskSchema = z.object({
  projectId: z.string().uuid(),
  milestoneId: z.string().uuid().optional(),
  parentTaskId: z.string().uuid().optional(),
  title: z.string().min(2).max(240),
  description: z.string().max(4000).optional(),
  status: z.enum(['todo', 'in_progress', 'in_review', 'done', 'blocked']).optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  assigneeId: z.string().uuid().optional(),
  estimatedHours: z.number().min(0).max(1000).optional(),
  dueDate: z.string().optional(),
});

tasksRouter.post(
  '/',
  requireRole('org_owner', 'project_manager', 'team_member'),
  validateBody(createTaskSchema),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof createTaskSchema>;
      const proj = await query(`SELECT id, name FROM projects WHERE id = $1 AND organization_id = $2`, [
        body.projectId,
        req.auth!.organizationId,
      ]);
      if (proj.rowCount === 0) throw new NotFoundError('Project');

      const task = await withTransaction(async (tx) => {
        const resTask = await tx.query<{ id: string; title: string; assignee_id: string | null }>(
          `INSERT INTO tasks (
             organization_id, project_id, milestone_id, parent_task_id,
             title, description, status, priority, assignee_id, reporter_id, estimated_hours, due_date, version
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 1)
           RETURNING *`,
          [
            req.auth!.organizationId,
            body.projectId,
            body.milestoneId ?? null,
            body.parentTaskId ?? null,
            body.title,
            body.description ?? '',
            body.status ?? 'todo',
            body.priority ?? 'medium',
            body.assigneeId ?? null,
            req.auth!.userId,
            body.estimatedHours ?? 0,
            body.dueDate ?? null,
          ],
        );

        await tx.query(
          `INSERT INTO activity_events (organization_id, project_id, task_id, actor_id, event_type, summary, metadata)
           VALUES ($1, $2, $3, $4, 'task.created', $5, $6::jsonb)`,
          [
            req.auth!.organizationId,
            body.projectId,
            resTask.rows[0].id,
            req.auth!.userId,
            `${req.auth!.fullName} created task "${body.title}"`,
            JSON.stringify({ version: 1 }),
          ],
        );

        return resTask.rows[0];
      });

      if (task.assignee_id) {
        await enqueueNotification({
          organizationId: req.auth!.organizationId,
          userId: task.assignee_id,
          title: 'New Task Assigned',
          message: `${req.auth!.fullName} assigned "${task.title}" to you.`,
          idempotencyKey: `task-assign-${task.id}-v1-${task.assignee_id}`,
        });
      }

      realtimeHub.emitToOrg(req.auth!.organizationId, 'task.created', task);
      res.status(201).json({ task });
    } catch (err) {
      next(err);
    }
  },
);

tasksRouter.get('/:taskId', async (req, res, next) => {
  try {
    const taskRes = await query(
      `SELECT t.*, p.name AS project_name, p.key AS project_key, u.full_name AS assignee_name
       FROM tasks t
       JOIN projects p ON p.id = t.project_id
       LEFT JOIN users u ON u.id = t.assignee_id
       WHERE t.id = $1 AND t.organization_id = $2`,
      [req.params.taskId, req.auth!.organizationId],
    );
    if (taskRes.rowCount === 0) throw new NotFoundError('Task');

    const [commentsRes, attachmentsRes, activityRes, subtasksRes] = await Promise.all([
      query(
        `SELECT c.*, u.full_name AS author_name, u.avatar_color AS author_color
         FROM comments c
         JOIN users u ON u.id = c.author_id
         WHERE c.task_id = $1 AND c.organization_id = $2
         ORDER BY c.created_at ASC`,
        [req.params.taskId, req.auth!.organizationId],
      ),
      query(
        `SELECT a.*, u.full_name AS uploaded_by_name
         FROM attachments a
         JOIN users u ON u.id = a.uploaded_by
         WHERE a.task_id = $1 AND a.organization_id = $2
         ORDER BY a.created_at DESC`,
        [req.params.taskId, req.auth!.organizationId],
      ),
      query(
        `SELECT ae.*, u.full_name AS actor_name
         FROM activity_events ae
         LEFT JOIN users u ON u.id = ae.actor_id
         WHERE ae.task_id = $1 AND ae.organization_id = $2
         ORDER BY ae.created_at DESC`,
        [req.params.taskId, req.auth!.organizationId],
      ),
      query(
        `SELECT id, title, status, priority, version FROM tasks WHERE parent_task_id = $1 AND organization_id = $2`,
        [req.params.taskId, req.auth!.organizationId],
      ),
    ]);

    res.json({
      task: taskRes.rows[0],
      comments: commentsRes.rows,
      attachments: attachmentsRes.rows,
      activity: activityRes.rows,
      subtasks: subtasksRes.rows,
    });
  } catch (err) {
    next(err);
  }
});

const updateTaskSchema = z.object({
  expectedVersion: z.number().int().min(1),
  title: z.string().min(2).max(240).optional(),
  description: z.string().max(4000).optional(),
  status: z.enum(['todo', 'in_progress', 'in_review', 'done', 'blocked']).optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  assigneeId: z.string().uuid().nullable().optional(),
  dueDate: z.string().nullable().optional(),
});

// Capstone Domain Challenge: Optimistic Concurrency Control + Complete Activity History + Idempotent Workflow Triggers
tasksRouter.patch(
  '/:taskId',
  requireRole('org_owner', 'project_manager', 'team_member'),
  validateBody(updateTaskSchema),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof updateTaskSchema>;
      const taskId = req.params.taskId;
      const orgId = req.auth!.organizationId;

      const outcome = await withTransaction(async (tx) => {
        const currentRes = await tx.query<{
          id: string;
          project_id: string;
          title: string;
          description: string;
          status: string;
          priority: string;
          assignee_id: string | null;
          due_date: string | null;
          version: number;
        }>(
          `SELECT id, project_id, title, description, status, priority, assignee_id, due_date, version
           FROM tasks WHERE id = $1 AND organization_id = $2 FOR UPDATE`,
          [taskId, orgId],
        );

        if (currentRes.rowCount === 0) {
          throw new NotFoundError('Task');
        }

        const current = currentRes.rows[0];
        if (current.version !== body.expectedVersion) {
          throw new ConflictError(
            `Stale task update rejected: expected version ${body.expectedVersion}, but server is at version ${current.version}. Refresh before retrying.`,
            {
              serverVersion: current.version,
              expectedVersion: body.expectedVersion,
              latestTask: current,
            },
          );
        }

        const nextStatus = body.status ?? current.status;
        const completedAtSql = nextStatus === 'done' && current.status !== 'done' ? 'NOW()' : nextStatus !== 'done' ? 'NULL' : 'completed_at';

        const updatedRes = await tx.query<{
          id: string;
          project_id: string;
          title: string;
          status: string;
          priority: string;
          assignee_id: string | null;
          version: number;
        }>(
          `UPDATE tasks
           SET title = $1,
               description = $2,
               status = $3,
               priority = $4,
               assignee_id = $5,
               due_date = $6,
               completed_at = ${completedAtSql},
               version = version + 1,
               updated_at = NOW()
           WHERE id = $7 AND organization_id = $8 AND version = $9
           RETURNING *`,
          [
            body.title ?? current.title,
            body.description ?? current.description,
            nextStatus,
            body.priority ?? current.priority,
            body.assigneeId === undefined ? current.assignee_id : body.assigneeId,
            body.dueDate === undefined ? current.due_date : body.dueDate,
            taskId,
            orgId,
            body.expectedVersion,
          ],
        );

        const updated = updatedRes.rows[0];
        const changes: Record<string, { from: unknown; to: unknown }> = {};
        if (body.title && body.title !== current.title) changes.title = { from: current.title, to: body.title };
        if (body.status && body.status !== current.status) changes.status = { from: current.status, to: body.status };
        if (body.priority && body.priority !== current.priority) changes.priority = { from: current.priority, to: body.priority };

        await tx.query(
          `INSERT INTO activity_events (organization_id, project_id, task_id, actor_id, event_type, summary, metadata)
           VALUES ($1, $2, $3, $4, 'task.updated', $5, $6::jsonb)`,
          [
            orgId,
            current.project_id,
            taskId,
            req.auth!.userId,
            `${req.auth!.fullName} updated task "${updated.title}" (v${current.version} -> v${updated.version})`,
            JSON.stringify({ fromVersion: current.version, toVersion: updated.version, changes }),
          ],
        );

        // Evaluate active workflow rules inside same tenant
        let triggeredRules: Array<{ id: string; name: string; action_type: string }> = [];
        if (body.status && body.status !== current.status) {
          const rulesRes = await tx.query<{
            id: string;
            name: string;
            condition_json: { to_status?: string };
            action_type: string;
          }>(
            `SELECT id, name, condition_json, action_type
             FROM workflow_rules
             WHERE organization_id = $1
               AND (project_id IS NULL OR project_id = $2)
               AND trigger_event = 'task.status_changed'
               AND is_active = true`,
            [orgId, current.project_id],
          );

          for (const rule of rulesRes.rows) {
            if (!rule.condition_json?.to_status || rule.condition_json.to_status === nextStatus) {
              triggeredRules.push({ id: rule.id, name: rule.name, action_type: rule.action_type });
              await tx.query(`UPDATE workflow_rules SET execution_count = execution_count + 1 WHERE id = $1`, [rule.id]);
            }
          }
        }

        return { updated, current, triggeredRules };
      });

      // Dispatch idempotent notifications keyed by taskId + new version so retries never duplicate
      for (const rule of outcome.triggeredRules) {
        const targetUser = outcome.updated.assignee_id ?? req.auth!.userId;
        await enqueueNotification({
          organizationId: orgId,
          userId: targetUser,
          title: `Workflow Triggered: ${rule.name}`,
          message: `Task "${outcome.updated.title}" moved to ${outcome.updated.status}.`,
          idempotencyKey: `wf-${rule.id}-task-${outcome.updated.id}-v${outcome.updated.version}`,
        });
      }

      realtimeHub.emitToOrg(orgId, 'task.updated', outcome.updated);
      res.json({ task: outcome.updated, triggeredRules: outcome.triggeredRules });
    } catch (err) {
      next(err);
    }
  },
);

tasksRouter.post(
  '/:taskId/comments',
  requireRole('org_owner', 'project_manager', 'team_member'),
  validateBody(z.object({ body: z.string().min(1).max(2000) })),
  async (req, res, next) => {
    try {
      const { body } = req.body as { body: string };
      const taskRes = await query<{ id: string; project_id: string; title: string }>(
        `SELECT id, project_id, title FROM tasks WHERE id = $1 AND organization_id = $2`,
        [req.params.taskId, req.auth!.organizationId],
      );
      if (taskRes.rowCount === 0) throw new NotFoundError('Task');

      const comment = await withTransaction(async (tx) => {
        const cRes = await tx.query(
          `INSERT INTO comments (organization_id, task_id, author_id, body) VALUES ($1, $2, $3, $4) RETURNING *`,
          [req.auth!.organizationId, req.params.taskId, req.auth!.userId, body],
        );
        await tx.query(
          `INSERT INTO activity_events (organization_id, project_id, task_id, actor_id, event_type, summary)
           VALUES ($1, $2, $3, $4, 'comment.added', $5)`,
          [
            req.auth!.organizationId,
            taskRes.rows[0].project_id,
            req.params.taskId,
            req.auth!.userId,
            `${req.auth!.fullName} commented on "${taskRes.rows[0].title}"`,
          ],
        );
        return cRes.rows[0];
      });

      realtimeHub.emitToOrg(req.auth!.organizationId, 'comment.added', comment);
      res.status(201).json({ comment });
    } catch (err) {
      next(err);
    }
  },
);

tasksRouter.post(
  '/:taskId/attachments',
  requireRole('org_owner', 'project_manager', 'team_member'),
  validateBody(
    z.object({
      fileName: z.string().min(1).max(255),
      mimeType: z.string().min(3).max(120),
      sizeBytes: z.number().int().min(1).max(25 * 1024 * 1024),
    }),
  ),
  async (req, res, next) => {
    try {
      const { fileName, mimeType, sizeBytes } = req.body as {
        fileName: string;
        mimeType: string;
        sizeBytes: number;
      };
      const taskRes = await query<{ id: string; project_id: string }>(
        `SELECT id, project_id FROM tasks WHERE id = $1 AND organization_id = $2`,
        [req.params.taskId, req.auth!.organizationId],
      );
      if (taskRes.rowCount === 0) throw new NotFoundError('Task');

      const storageKey = `s3-mock/${req.auth!.organizationId}/${req.params.taskId}/${Date.now()}-${fileName}`;
      const attachment = await query(
        `INSERT INTO attachments (organization_id, task_id, uploaded_by, file_name, mime_type, size_bytes, storage_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [req.auth!.organizationId, req.params.taskId, req.auth!.userId, fileName, mimeType, sizeBytes, storageKey],
      );

      res.status(201).json({ attachment: attachment.rows[0] });
    } catch (err) {
      next(err);
    }
  },
);
