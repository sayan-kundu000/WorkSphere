import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { closeDb, runMigrations } from './db/client.js';
import { seedDatabase } from './db/seed.js';
import { closeJobQueue, initJobQueue } from './queues/jobQueue.js';

async function bootstrap() {
  await runMigrations();
  await seedDatabase();
  await initJobQueue();

  const app = createApp();
  const server = app.listen(env.apiPort, () => {
    logger.info(`WorkSphere Core API listening on http://localhost:${env.apiPort}`, {
      docsUrl: `http://localhost:${env.apiPort}/api/docs`,
    });
  });

  const shutdown = async (signal: string) => {
    logger.info('Graceful shutdown initiated', { signal });
    server.close(async () => {
      await closeJobQueue();
      await closeDb();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  logger.error('Failed to start WorkSphere API', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
