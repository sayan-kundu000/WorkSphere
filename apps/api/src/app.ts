import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env.js';
import { checkDbHealth } from './db/client.js';
import { errorHandler, metricsState, requestContextMiddleware } from './middleware/requestContext.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { integrationsRouter } from './modules/integrations/integrations.routes.js';
import { orgsRouter } from './modules/orgs/orgs.routes.js';
import { projectsRouter } from './modules/projects/projects.routes.js';
import { tasksRouter } from './modules/tasks/tasks.routes.js';
import { workflowsRouter } from './modules/workflows/workflows.routes.js';
import { openApiSpec } from './openapi/spec.js';
import { checkQueueHealth } from './queues/jobQueue.js';
import { realtimeHub } from './realtime/hub.js';

export function createApp() {
  const app = express();

  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(
    cors({
      origin: [env.frontendUrl, 'http://localhost:3000', 'http://127.0.0.1:3000'],
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '2mb' }));
  app.use(requestContextMiddleware);

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 600,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use('/api/v1', apiLimiter);

  // Health, Readiness, Metrics & OpenAPI Documentation
  app.get('/api/v1/health', (_req, res) => {
    res.json({ status: 'ok', service: 'worksphere-api', timestamp: new Date().toISOString() });
  });

  app.get('/api/v1/ready', async (_req, res) => {
    const [db, queue] = await Promise.all([checkDbHealth(), checkQueueHealth()]);
    const ready = db.ok && queue.ok;
    res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'degraded', db, queue });
  });

  app.get('/api/v1/metrics', (_req, res) => {
    res.json({
      uptimeSeconds: Math.round((Date.now() - metricsState.startedAt) / 1000),
      totalRequests: metricsState.totalRequests,
      errorRequests: metricsState.errorRequests,
      conflictResponses: metricsState.conflictResponses,
      activeSseClients: realtimeHub.getConnectedCount(),
    });
  });

  app.get('/api/v1/openapi.json', (_req, res) => {
    res.json(openApiSpec);
  });
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

  // Domain API v1 Modules (public & HMAC-authenticated routes mounted before JWT-guarded /api/v1 routers)
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/integrations', integrationsRouter);
  app.use('/api/v1/projects', projectsRouter);
  app.use('/api/v1/tasks', tasksRouter);
  app.use('/api/v1', orgsRouter);
  app.use('/api/v1', workflowsRouter);

  app.use(errorHandler);
  return app;
}
