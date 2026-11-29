import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { query } from '../db/client.js';
import { realtimeHub } from '../realtime/hub.js';

export interface NotificationJobPayload {
  organizationId: string;
  userId: string;
  title: string;
  message: string;
  channel?: string;
  idempotencyKey: string;
  simulateTransientFailOnce?: boolean;
}

const transientFailedKeys = new Set<string>();
let redisConn: Redis | null = null;
let bullQueue: Queue | null = null;
let bullWorker: Worker | null = null;

export async function processNotificationJob(payload: NotificationJobPayload): Promise<void> {
  const { organizationId, userId, title, message, channel = 'in_app', idempotencyKey } = payload;

  const jobRow = await query<{ attempts: number; status: string }>(
    `INSERT INTO job_executions (job_name, idempotency_key, status, attempts, payload)
     VALUES ('notification.dispatch', $1, 'processing', 1, $2::jsonb)
     ON CONFLICT (idempotency_key) DO UPDATE
       SET attempts = job_executions.attempts + 1,
           status = CASE WHEN job_executions.status = 'completed' THEN 'completed' ELSE 'processing' END,
           updated_at = NOW()
     RETURNING attempts, status`,
    [idempotencyKey, JSON.stringify(payload)],
  );

  // Idempotency short-circuit: if already completed, never send duplicate notifications
  if (jobRow.rows[0]?.status === 'completed') {
    logger.info('Skipped duplicate notification job via idempotency_key', { idempotencyKey });
    return;
  }

  if (payload.simulateTransientFailOnce && !transientFailedKeys.has(idempotencyKey)) {
    transientFailedKeys.add(idempotencyKey);
    throw new Error('Simulated transient downstream email/push failure');
  }

  // Insert notification atomically using idempotency_key UNIQUE constraint
  const inserted = await query<{ id: string }>(
    `INSERT INTO notifications (organization_id, user_id, title, message, channel, idempotency_key)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [organizationId, userId, title, message, channel, idempotencyKey],
  );

  await query(
    `UPDATE job_executions SET status = 'completed', last_error = NULL, updated_at = NOW() WHERE idempotency_key = $1`,
    [idempotencyKey],
  );

  if (inserted.rowCount > 0) {
    realtimeHub.emitToOrg(organizationId, 'notification.created', {
      id: inserted.rows[0].id,
      userId,
      title,
      message,
      channel,
    });
  }
}

async function runWithRetries(payload: NotificationJobPayload, maxAttempts = 3): Promise<void> {
  let attempt = 0;
  while (attempt < maxAttempts) {
    attempt += 1;
    try {
      await processNotificationJob(payload);
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.warn('Notification job attempt failed', {
        idempotencyKey: payload.idempotencyKey,
        attempt,
        error: msg,
      });
      if (attempt >= maxAttempts) {
        await query(
          `UPDATE job_executions SET status = 'dead_letter', last_error = $2, updated_at = NOW() WHERE idempotency_key = $1`,
          [payload.idempotencyKey, msg],
        );
        return;
      }
      await new Promise((r) => setTimeout(r, 30 * attempt));
    }
  }
}

export async function initJobQueue(): Promise<void> {
  if (env.useInMemoryQueue) {
    logger.info('Job queue running in resilient in-memory mode with DB idempotency & DLQ');
    return;
  }
  try {
    redisConn = new Redis(env.redisUrl, { maxRetriesPerRequest: null, lazyConnect: true });
    await redisConn.connect();
    bullQueue = new Queue('worksphere-notifications', { connection: redisConn });
    bullWorker = new Worker(
      'worksphere-notifications',
      async (job) => {
        await processNotificationJob(job.data as NotificationJobPayload);
      },
      { connection: redisConn, concurrency: 5 },
    );
    bullWorker.on('failed', async (job, err) => {
      if (job && job.attemptsMade >= (job.opts.attempts ?? 3)) {
        await query(
          `UPDATE job_executions SET status = 'dead_letter', last_error = $2, updated_at = NOW() WHERE idempotency_key = $1`,
          [(job.data as NotificationJobPayload).idempotencyKey, err.message],
        );
      }
    });
    logger.info('Connected BullMQ worker to Redis');
  } catch (err) {
    logger.warn('Redis unavailable; falling back to resilient in-memory queue', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function enqueueNotification(payload: NotificationJobPayload): Promise<{ queued: boolean; mode: string }> {
  if (bullQueue) {
    await bullQueue.add('notification.dispatch', payload, {
      jobId: payload.idempotencyKey,
      attempts: 3,
      backoff: { type: 'exponential', delay: 200 },
      removeOnComplete: true,
    });
    return { queued: true, mode: 'bullmq-redis' };
  }
  setImmediate(() => {
    void runWithRetries(payload);
  });
  return { queued: true, mode: 'in-memory-idempotent' };
}

export async function closeJobQueue(): Promise<void> {
  if (bullWorker) await bullWorker.close();
  if (bullQueue) await bullQueue.close();
  if (redisConn) await redisConn.quit();
  bullWorker = null;
  bullQueue = null;
  redisConn = null;
}

export async function checkQueueHealth(): Promise<{ ok: boolean; mode: string }> {
  if (env.useInMemoryQueue || !redisConn) {
    return { ok: true, mode: 'in-memory-idempotent' };
  }
  try {
    await redisConn.ping();
    return { ok: true, mode: 'bullmq-redis' };
  } catch {
    return { ok: false, mode: 'bullmq-redis' };
  }
}
