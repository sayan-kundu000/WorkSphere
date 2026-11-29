import bcrypt from 'bcryptjs';
import { query, withTransaction } from './client.js';
import { logger } from '../config/logger.js';

export async function seedDatabase(): Promise<void> {
  const existing = await query<{ count: string }>('SELECT COUNT(*)::text AS count FROM organizations');
  if (Number(existing.rows[0]?.count ?? 0) > 0) {
    logger.info('Database already seeded; skipping seed');
    return;
  }

  const passwordHash = await bcrypt.hash('WorkSphere123!', 10);

  await withTransaction(async (tx) => {
    // Organizations (2 distinct tenants for strict tenant isolation demos)
    const acmeRes = await tx.query<{ id: string }>(
      `INSERT INTO organizations (name, slug, plan, billing_status)
       VALUES ('Acme Cloud Corp', 'acme-cloud', 'enterprise', 'active')
       RETURNING id`,
    );
    const novaRes = await tx.query<{ id: string }>(
      `INSERT INTO organizations (name, slug, plan, billing_status)
       VALUES ('Nova Health Labs', 'nova-health', 'pro', 'active')
       RETURNING id`,
    );
    const acmeId = acmeRes.rows[0].id;
    const novaId = novaRes.rows[0].id;

    // Users covering every RBAC role
    const insertUser = async (email: string, fullName: string, isPlatformAdmin = false, color = '#4f46e5') => {
      const r = await tx.query<{ id: string }>(
        `INSERT INTO users (email, full_name, password_hash, is_platform_admin, avatar_color)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [email, fullName, passwordHash, isPlatformAdmin, color],
      );
      return r.rows[0].id;
    };

    const platformAdminId = await insertUser('admin@worksphere.io', 'Aria Vance (Platform Admin)', true, '#7c3aed');
    const acmeOwnerId = await insertUser('owner@acme.io', 'Elena Rostova (Org Owner)', false, '#2563eb');
    const acmePmId = await insertUser('pm@acme.io', 'Marcus Chen (Project Manager)', false, '#059669');
    const acmeMemberId = await insertUser('member@acme.io', 'Samira Patel (Team Member)', false, '#d97706');
    const acmeAuditorId = await insertUser('auditor@acme.io', 'Liam OConnor (Auditor)', false, '#475569');
    const novaOwnerId = await insertUser('owner@nova.io', 'Dr. Maya Lin (Nova Owner)', false, '#dc2626');

    // Memberships
    await tx.query(
      `INSERT INTO memberships (organization_id, user_id, role) VALUES
       ($1, $2, 'platform_admin'),
       ($1, $3, 'org_owner'),
       ($1, $4, 'project_manager'),
       ($1, $5, 'team_member'),
       ($1, $6, 'auditor'),
       ($7, $8, 'org_owner')`,
      [acmeId, platformAdminId, acmeOwnerId, acmePmId, acmeMemberId, acmeAuditorId, novaId, novaOwnerId],
    );

    // Teams
    const teamPlat = await tx.query<{ id: string }>(
      `INSERT INTO teams (organization_id, name, description)
       VALUES ($1, 'Core Platform Engineering', 'Backend APIs, security, and cloud infrastructure') RETURNING id`,
      [acmeId],
    );
    const teamGrowth = await tx.query<{ id: string }>(
      `INSERT INTO teams (organization_id, name, description)
       VALUES ($1, 'Customer Delivery', 'Onboarding, workflows, and enterprise rollouts') RETURNING id`,
      [acmeId],
    );
    await tx.query(
      `INSERT INTO team_members (team_id, user_id, organization_id) VALUES
       ($1, $2, $3), ($1, $4, $3), ($5, $6, $3)`,
      [teamPlat.rows[0].id, acmePmId, acmeId, acmeMemberId, teamGrowth.rows[0].id, acmeOwnerId],
    );

    // Projects
    const projAuth = await tx.query<{ id: string }>(
      `INSERT INTO projects (organization_id, team_id, name, key, description, status, owner_id, due_date)
       VALUES ($1, $2, 'Zero-Trust Auth & RBAC Rollout', 'AUTH', 'Implement refresh rotation, tenant guards, and audit trails across all services.', 'active', $3, NOW() + INTERVAL '21 days')
       RETURNING id`,
      [acmeId, teamPlat.rows[0].id, acmePmId],
    );
    const projAuto = await tx.query<{ id: string }>(
      `INSERT INTO projects (organization_id, team_id, name, key, description, status, owner_id, due_date)
       VALUES ($1, $2, 'Workflow Automation Engine v2', 'FLOW', 'Event-driven rule triggers, idempotent BullMQ notifications, and webhook signing.', 'at_risk', $3, NOW() + INTERVAL '10 days')
       RETURNING id`,
      [acmeId, teamGrowth.rows[0].id, acmeOwnerId],
    );
    const projNova = await tx.query<{ id: string }>(
      `INSERT INTO projects (organization_id, name, key, description, status, owner_id, due_date)
       VALUES ($1, 'HIPAA Vault Migration', 'NOVA', 'Isolated tenant clinical portal project — invisible to Acme users.', 'active', $2, NOW() + INTERVAL '30 days')
       RETURNING id`,
      [novaId, novaOwnerId],
    );

    // Milestones
    const ms1 = await tx.query<{ id: string }>(
      `INSERT INTO milestones (organization_id, project_id, title, description, due_date, status)
       VALUES ($1, $2, 'Phase 1: Token Rotation & Tenant Guards', 'Complete API enforcement and integration tests', NOW() + INTERVAL '7 days', 'open')
       RETURNING id`,
      [acmeId, projAuth.rows[0].id],
    );
    const ms2 = await tx.query<{ id: string }>(
      `INSERT INTO milestones (organization_id, project_id, title, description, due_date, status)
       VALUES ($1, $2, 'Phase 2: Dead-Letter Recovery & Alerts', 'Ensure worker restarts never lose or duplicate notifications', NOW() + INTERVAL '10 days', 'open')
       RETURNING id`,
      [acmeId, projAuto.rows[0].id],
    );

    // Tasks & Subtasks
    const t1 = await tx.query<{ id: string }>(
      `INSERT INTO tasks (organization_id, project_id, milestone_id, title, description, status, priority, assignee_id, reporter_id, estimated_hours, due_date, version)
       VALUES ($1, $2, $3, 'Enforce optimistic locking on task PATCH', 'Require expected version on every task mutation and return 409 Conflict on stale writes.', 'in_progress', 'urgent', $4, $5, 6.5, NOW() + INTERVAL '2 days', 1)
       RETURNING id`,
      [acmeId, projAuth.rows[0].id, ms1.rows[0].id, acmeMemberId, acmePmId],
    );
    await tx.query(
      `INSERT INTO tasks (organization_id, project_id, milestone_id, parent_task_id, title, description, status, priority, assignee_id, reporter_id, estimated_hours, due_date, version)
       VALUES ($1, $2, $3, $4, 'Write Supertest concurrent PATCH conflict test', 'Simulate two parallel users updating the same task simultaneously.', 'todo', 'high', $5, $6, 2.0, NOW() + INTERVAL '3 days', 1)`,
      [acmeId, projAuth.rows[0].id, ms1.rows[0].id, t1.rows[0].id, acmeMemberId, acmePmId],
    );
    await tx.query(
      `INSERT INTO tasks (organization_id, project_id, milestone_id, title, description, status, priority, assignee_id, reporter_id, estimated_hours, due_date, completed_at, version)
       VALUES ($1, $2, $3, 'Implement JWT refresh token family revocation', 'Detect token replay and revoke the entire session family inside a PostgreSQL transaction.', 'done', 'high', $4, $5, 8.0, NOW() - INTERVAL '1 day', NOW() - INTERVAL '12 hours', 2)`,
      [acmeId, projAuth.rows[0].id, ms1.rows[0].id, acmePmId, acmeOwnerId],
    );
    await tx.query(
      `INSERT INTO tasks (organization_id, project_id, milestone_id, title, description, status, priority, assignee_id, reporter_id, estimated_hours, due_date, version)
       VALUES ($1, $2, $3, 'Configure HMAC-SHA256 webhook verification', 'Reject unsigned or replayed webhook deliveries using webhook_events deduplication.', 'in_review', 'high', $4, $5, 5.0, NOW() - INTERVAL '2 days', 1)`,
      [acmeId, projAuto.rows[0].id, ms2.rows[0].id, acmeMemberId, acmePmId],
    );
    await tx.query(
      `INSERT INTO tasks (organization_id, project_id, milestone_id, title, description, status, priority, assignee_id, reporter_id, estimated_hours, due_date, version)
       VALUES ($1, $2, $3, 'Add streaming CSV export for audit compliance', 'Stream 50k+ rows via Python generator without exceeding 32MB RSS.', 'todo', 'medium', $4, $5, 4.0, NOW() + INTERVAL '5 days', 1)`,
      [acmeId, projAuto.rows[0].id, ms2.rows[0].id, acmePmId, acmeOwnerId],
    );
    await tx.query(
      `INSERT INTO tasks (organization_id, project_id, title, description, status, priority, assignee_id, reporter_id, estimated_hours, due_date, version)
       VALUES ($1, $2, 'Encrypt Nova patient intake forms', 'Strictly scoped to Nova Health Labs tenant.', 'in_progress', 'urgent', $3, $3, 12.0, NOW() + INTERVAL '6 days', 1)`,
      [novaId, projNova.rows[0].id, novaOwnerId],
    );

    // Comments
    await tx.query(
      `INSERT INTO comments (organization_id, task_id, author_id, body)
       VALUES ($1, $2, $3, 'Remember to return the latest server version in the 409 response so the UI can show a clean merge/refresh prompt.')`,
      [acmeId, t1.rows[0].id, acmePmId],
    );

    // Workflow Automation Rules
    await tx.query(
      `INSERT INTO workflow_rules (organization_id, project_id, name, trigger_event, condition_json, action_type, action_config, is_active, execution_count)
       VALUES
       ($1, $2, 'Notify owner when task is blocked', 'task.status_changed', '{"to_status": "blocked"}', 'send_notification', '{"target": "project_owner", "channel": "in_app"}', true, 3),
       ($1, $2, 'Auto-escalate urgent tasks to in_review alert', 'task.status_changed', '{"to_status": "in_review"}', 'dispatch_webhook', '{"event": "review.requested"}', true, 5)`,
      [acmeId, projAuth.rows[0].id],
    );

    // Notifications
    await tx.query(
      `INSERT INTO notifications (organization_id, user_id, title, message, channel, idempotency_key)
       VALUES
       ($1, $2, 'Task assigned: Enforce optimistic locking', 'Marcus Chen assigned AUTH-1 to you.', 'in_app', 'seed-notif-1'),
       ($1, $3, 'Project FLOW marked At Risk', '1 overdue task requires review in Workflow Automation Engine v2.', 'in_app', 'seed-notif-2')`,
      [acmeId, acmeMemberId, acmeOwnerId],
    );

    // Activity Timeline & Audit Logs
    await tx.query(
      `INSERT INTO activity_events (organization_id, project_id, task_id, actor_id, event_type, summary, metadata)
       VALUES
       ($1, $2, $3, $4, 'task.created', 'Created task "Enforce optimistic locking on task PATCH"', '{"version": 1}'),
       ($1, $2, $3, $5, 'comment.added', 'Marcus Chen commented on optimistic locking requirements', '{}')`,
      [acmeId, projAuth.rows[0].id, t1.rows[0].id, acmePmId, acmePmId],
    );

    await tx.query(
      `INSERT INTO audit_logs (organization_id, actor_id, action, resource_type, resource_id, request_id, details)
       VALUES
       ($1, $2, 'org.seeded', 'organization', $4, 'seed-init-001', '{"plan": "enterprise"}'),
       ($1, $3, 'rule.created', 'workflow_rule', 'seed-rule-1', 'seed-init-002', '{"trigger": "task.status_changed"}')`,
      [acmeId, acmeOwnerId, acmePmId, String(acmeId)],
    );
  });

  logger.info('Seeded WorkSphere demo tenants, users, projects, tasks, workflows, and audit logs');
}
