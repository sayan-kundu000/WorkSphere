import crypto from 'node:crypto';
import { Router } from 'express';
import { env } from '../../config/env.js';
import { query } from '../../db/client.js';
import { AppError, UnauthorizedError } from '../../utils/errors.js';

export const integrationsRouter = Router();

export function computeWebhookSignature(rawBody: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

// HMAC-SHA256 verified webhook receiver with replay deduplication (Assessment 08)
integrationsRouter.post('/webhooks/:provider', async (req, res, next) => {
  try {
    const provider = req.params.provider;
    const signature = req.headers['x-worksphere-signature'] as string | undefined;
    const rawBody = JSON.stringify(req.body ?? {});
    const secret = provider === 'stripe' ? env.stripeWebhookSecret : env.webhookSigningSecret;

    if (!signature) {
      throw new UnauthorizedError('Missing x-worksphere-signature header');
    }

    const expected = computeWebhookSignature(rawBody, secret);
    const sigBuf = Buffer.from(signature, 'utf8');
    const expBuf = Buffer.from(expected, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      throw new UnauthorizedError('Invalid webhook HMAC signature');
    }

    const externalEventId = (req.body?.eventId as string) || (req.headers['x-event-id'] as string);
    if (!externalEventId) {
      throw new AppError(400, 'MISSING_EVENT_ID', 'Webhook payload must include eventId for idempotent deduplication');
    }

    const orgId = (req.body?.organizationId as string | undefined) ?? null;

    const inserted = await query<{ id: string }>(
      `INSERT INTO webhook_events (provider, external_event_id, organization_id, payload)
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (provider, external_event_id) DO NOTHING
       RETURNING id`,
      [provider, externalEventId, orgId, rawBody],
    );

    if (inserted.rowCount === 0) {
      res.status(200).json({ received: true, deduplicated: true, externalEventId });
      return;
    }

    if (provider === 'stripe' && orgId && req.body?.plan) {
      await query(`UPDATE organizations SET plan = $1, updated_at = NOW() WHERE id = $2`, [req.body.plan, orgId]);
    }

    res.status(201).json({ received: true, deduplicated: false, webhookRecordId: inserted.rows[0].id });
  } catch (err) {
    next(err);
  }
});
