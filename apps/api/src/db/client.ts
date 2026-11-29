import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool, type PoolClient, type QueryResultRow } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface DbQueryResult<T extends QueryResultRow = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface DbClient {
  query<T extends QueryResultRow = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<DbQueryResult<T>>;
}

let pgPool: Pool | null = null;
let pgliteInstance: PGlite | null = null;

export async function initDb(): Promise<void> {
  if (pgPool || pgliteInstance) return;

  if (env.useEmbeddedPg) {
    const dataDir = env.nodeEnv === 'test' ? 'memory://' : env.pgliteDir;
    if (dataDir !== 'memory://') {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    pgliteInstance = new PGlite(dataDir);
    await pgliteInstance.waitReady;
    logger.info('Initialized embedded PostgreSQL (PGlite)', { dataDir });
  } else {
    pgPool = new Pool({
      connectionString: env.databaseUrl,
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    });
    await pgPool.query('SELECT 1');
    logger.info('Connected to external PostgreSQL pool');
  }
}

export async function query<T extends QueryResultRow = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<DbQueryResult<T>> {
  if (env.simulatedDbLatencyMs > 0) {
    await new Promise((r) => setTimeout(r, env.simulatedDbLatencyMs));
  }
  await initDb();
  if (pgliteInstance) {
    const res = await pgliteInstance.query<T>(sql, params);
    return { rows: res.rows, rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0) };
  }
  const res = await pgPool!.query<T>(sql, params);
  return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
}

export async function withTransaction<T>(fn: (client: DbClient) => Promise<T>): Promise<T> {
  await initDb();
  if (pgliteInstance) {
    return pgliteInstance.transaction(async (tx) => {
      const adapter: DbClient = {
        async query<R extends QueryResultRow = Record<string, unknown>>(sql: string, params: unknown[] = []) {
          const res = await tx.query<R>(sql, params);
          return { rows: res.rows, rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0) };
        },
      };
      return fn(adapter);
    });
  }

  const client: PoolClient = await pgPool!.connect();
  try {
    await client.query('BEGIN');
    const adapter: DbClient = {
      async query<R extends QueryResultRow = Record<string, unknown>>(sql: string, params: unknown[] = []) {
        const res = await client.query<R>(sql, params);
        return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
      },
    };
    const result = await fn(adapter);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function runMigrations(): Promise<void> {
  await initDb();
  const migrationsDir = path.resolve(__dirname, 'migrations');
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    if (pgliteInstance) {
      await pgliteInstance.exec(sql);
    } else {
      await pgPool!.query(sql);
    }
    logger.info('Applied SQL migration', { file });
  }
}

export async function closeDb(): Promise<void> {
  if (pgliteInstance) {
    await pgliteInstance.close();
    pgliteInstance = null;
  }
  if (pgPool) {
    await pgPool.end();
    pgPool = null;
  }
}

export async function checkDbHealth(): Promise<{ ok: boolean; latencyMs: number; engine: string }> {
  const start = performance.now();
  try {
    await query('SELECT 1 AS up');
    return {
      ok: true,
      latencyMs: Math.round((performance.now() - start) * 100) / 100,
      engine: env.useEmbeddedPg ? 'pglite-postgres' : 'postgresql',
    };
  } catch {
    return {
      ok: false,
      latencyMs: Math.round((performance.now() - start) * 100) / 100,
      engine: env.useEmbeddedPg ? 'pglite-postgres' : 'postgresql',
    };
  }
}
