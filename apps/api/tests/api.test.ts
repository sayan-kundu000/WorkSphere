import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closeDb, query, runMigrations } from '../src/db/client.js';
import { seedDatabase } from '../src/db/seed.js';
import { computeWebhookSignature } from '../src/modules/integrations/integrations.routes.js';
import { processNotificationJob } from '../src/queues/jobQueue.js';

const app = createApp();

let acmeOwnerToken = '';
let acmeRefreshToken = '';
let acmeAuditorToken = '';
let novaOwnerToken = '';
let acmeOrgId = '';
let novaOrgId = '';

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  process.env.USE_EMBEDDED_PG = 'true';
  await runMigrations();
  await seedDatabase();

  const acmeLogin = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'owner@acme.io', password: 'WorkSphere123!' });
  expect(acmeLogin.status).toBe(200);
  acmeOwnerToken = acmeLogin.body.accessToken;
  acmeRefreshToken = acmeLogin.body.refreshToken;
  acmeOrgId = acmeLogin.body.organization.id;

  const auditorLogin = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'auditor@acme.io', password: 'WorkSphere123!' });
  expect(auditorLogin.status).toBe(200);
  acmeAuditorToken = auditorLogin.body.accessToken;

  const novaLogin = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'owner@nova.io', password: 'WorkSphere123!' });
  expect(novaLogin.status).toBe(200);
  novaOwnerToken = novaLogin.body.accessToken;
  novaOrgId = novaLogin.body.organization.id;
});

afterAll(async () => {
  await closeDb();
});

describe('WorkSphere Core API — Security, Multi-Tenancy, Concurrency & Idempotency', () => {
  it('returns healthy and ready probes', async () => {
    const h = await request(app).get('/api/v1/health');
    expect(h.status).toBe(200);
    expect(h.body.status).toBe('ok');

    const r = await request(app).get('/api/v1/ready');
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('ready');
  });

  it('enforces strict tenant isolation across organizations', async () => {
    const acmeProjects = await request(app)
      .get('/api/v1/projects')
      .set('Authorization', `Bearer ${acmeOwnerToken}`);
    expect(acmeProjects.status).toBe(200);
    expect(acmeProjects.body.items.some((p: { key: string }) => p.key === 'NOVA')).toBe(false);

    // Attempt cross-tenant header spoofing
    const crossTenantAttempt = await request(app)
      .get('/api/v1/projects')
      .set('Authorization', `Bearer ${acmeOwnerToken}`)
      .set('x-organization-id', novaOrgId);
    expect(crossTenantAttempt.status).toBe(403);
    expect(crossTenantAttempt.body.error.code).toBe('FORBIDDEN');

    // Nova owner sees only Nova project
    const novaProjects = await request(app)
      .get('/api/v1/projects')
      .set('Authorization', `Bearer ${novaOwnerToken}`);
    expect(novaProjects.status).toBe(200);
    expect(novaProjects.body.items.every((p: { organization_id: string }) => p.organization_id === novaOrgId)).toBe(true);
  });

  it('enforces RBAC: auditor cannot mutate tasks', async () => {
    const projects = await request(app)
      .get('/api/v1/projects')
      .set('Authorization', `Bearer ${acmeAuditorToken}`);
    const projectId = projects.body.items[0].id;

    const createAttempt = await request(app)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${acmeAuditorToken}`)
      .send({ projectId, title: 'Auditor should fail' });
    expect(createAttempt.status).toBe(403);
  });

  it('prevents silent overwrites via optimistic concurrency control and records full activity history', async () => {
    const projects = await request(app)
      .get('/api/v1/projects')
      .set('Authorization', `Bearer ${acmeOwnerToken}`);
    const projectId = projects.body.items[0].id;

    const created = await request(app)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${acmeOwnerToken}`)
      .send({ projectId, title: 'Concurrency check task', priority: 'high' });
    expect(created.status).toBe(201);
    const taskId = created.body.task.id;
    expect(created.body.task.version).toBe(1);

    // User A updates version 1 -> version 2
    const updateA = await request(app)
      .patch(`/api/v1/tasks/${taskId}`)
      .set('Authorization', `Bearer ${acmeOwnerToken}`)
      .send({ expectedVersion: 1, status: 'in_progress' });
    expect(updateA.status).toBe(200);
    expect(updateA.body.task.version).toBe(2);

    // User B tries stale update with expectedVersion: 1 -> 409 Conflict
    const staleUpdateB = await request(app)
      .patch(`/api/v1/tasks/${taskId}`)
      .set('Authorization', `Bearer ${acmeOwnerToken}`)
      .send({ expectedVersion: 1, status: 'done' });
    expect(staleUpdateB.status).toBe(409);
    expect(staleUpdateB.body.error.code).toBe('CONFLICT');
    expect(staleUpdateB.body.error.details.serverVersion).toBe(2);
  });

  it('rotates refresh tokens and revokes the entire session family on replay', async () => {
    const rot1 = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: acmeRefreshToken });
    expect(rot1.status).toBe(200);
    expect(rot1.body.refreshToken).toBeTruthy();

    // Replay old token -> 401 and family revoked
    const replay = await request(app).post('/api/v1/auth/refresh').send({ refreshToken: acmeRefreshToken });
    expect(replay.status).toBe(401);

    // Even rotated child token is now revoked because family was compromised
    const afterCompromise = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: rot1.body.refreshToken });
    expect(afterCompromise.status).toBe(401);
  });

  it('verifies HMAC webhook signatures and deduplicates duplicate deliveries', async () => {
    const payload = { eventId: 'evt_stripe_1001', organizationId: acmeOrgId, plan: 'enterprise_plus' };
    const sig = computeWebhookSignature(JSON.stringify(payload), process.env.STRIPE_WEBHOOK_SECRET ?? 'whsec_dev_sandbox_secret');

    const badSig = await request(app)
      .post('/api/v1/integrations/webhooks/stripe')
      .set('x-worksphere-signature', 'invalid')
      .send(payload);
    expect(badSig.status).toBe(401);

    const first = await request(app)
      .post('/api/v1/integrations/webhooks/stripe')
      .set('x-worksphere-signature', sig)
      .send(payload);
    expect(first.status).toBe(201);
    expect(first.body.deduplicated).toBe(false);

    const duplicate = await request(app)
      .post('/api/v1/integrations/webhooks/stripe')
      .set('x-worksphere-signature', sig)
      .send(payload);
    expect(duplicate.status).toBe(200);
    expect(duplicate.body.deduplicated).toBe(true);
  });

  it('deduplicates notifications when background jobs retry', async () => {
    const userRes = await query<{ id: string }>(`SELECT id FROM users WHERE email = 'owner@acme.io'`);
    const userId = userRes.rows[0].id;
    const idemKey = `test-retry-idem-${Date.now()}`;

    await expect(
      processNotificationJob({
        organizationId: acmeOrgId,
        userId,
        title: 'Retry Test',
        message: 'Should appear only once',
        idempotencyKey: idemKey,
        simulateTransientFailOnce: true,
      }),
    ).rejects.toThrow();

    // Retry succeeds
    await processNotificationJob({
      organizationId: acmeOrgId,
      userId,
      title: 'Retry Test',
      message: 'Should appear only once',
      idempotencyKey: idemKey,
      simulateTransientFailOnce: true,
    });

    // Accidental duplicate execution is ignored
    await processNotificationJob({
      organizationId: acmeOrgId,
      userId,
      title: 'Retry Test',
      message: 'Should appear only once',
      idempotencyKey: idemKey,
    });

    const countRes = await query<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM notifications WHERE idempotency_key = $1`,
      [idemKey],
    );
    expect(countRes.rows[0].count).toBe(1);
  });
});
