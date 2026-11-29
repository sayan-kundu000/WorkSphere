import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  apiPort: Number(process.env.API_PORT ?? 4000),
  useEmbeddedPg: (process.env.USE_EMBEDDED_PG ?? 'true') === 'true',
  databaseUrl:
    process.env.DATABASE_URL ??
    'postgresql://worksphere:worksphere_dev_password@localhost:5432/worksphere',
  pgliteDir: process.env.PGLITE_DIR ?? path.resolve(__dirname, '../../.pglite-data'),
  useInMemoryQueue: (process.env.USE_IN_MEMORY_QUEUE ?? 'true') === 'true',
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET ?? 'dev_access_secret_worksphere_change_in_prod_32',
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET ?? 'dev_refresh_secret_worksphere_change_in_prod_32',
  accessTokenTtlSeconds: Number(process.env.ACCESS_TOKEN_TTL_SECONDS ?? 900),
  refreshTokenTtlDays: Number(process.env.REFRESH_TOKEN_TTL_DAYS ?? 7),
  serviceAuthToken: process.env.SERVICE_AUTH_TOKEN ?? 'dev_internal_service_token_worksphere',
  analyticsServiceUrl: process.env.ANALYTICS_SERVICE_URL ?? 'http://localhost:8000',
  frontendUrl: process.env.FRONTEND_URL ?? 'http://localhost:3000',
  webhookSigningSecret: process.env.WEBHOOK_SIGNING_SECRET ?? 'dev_webhook_hmac_secret',
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? 'whsec_dev_sandbox_secret',
  simulatedDbLatencyMs: Number(process.env.SIMULATE_DB_LATENCY_MS ?? 0),
};
