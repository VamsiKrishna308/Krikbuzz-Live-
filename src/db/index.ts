import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

const attachedClients = new WeakSet<object>();

export function isTransientDbError(err: unknown): boolean {
  const candidates = [
    err,
    (err as { cause?: unknown })?.cause,
    ((err as { cause?: { cause?: unknown } })?.cause as { cause?: unknown } | undefined)?.cause,
  ];
  for (const c of candidates) {
    if (!c || typeof c !== 'object') continue;
    const code = String((c as { code?: unknown }).code ?? '');
    const msg = String((c as { message?: unknown }).message ?? '');
    if (
      code === 'ENOENT' ||
      code === 'ECONNREFUSED' ||
      code === 'ECONNRESET' ||
      code === 'EPIPE' ||
      code === 'ETIMEDOUT' ||
      code === '57P01' ||
      code === '57P02' ||
      code === '57P03' ||
      code === '08006' ||
      code === '08003' ||
      code === '08000' ||
      msg.includes('Connection terminated unexpectedly') ||
      msg.includes('Connection terminated due to connection timeout') ||
      msg.includes('Client has encountered a connection error') ||
      msg.includes('ECONNRESET') ||
      msg.includes('ENOENT') ||
      msg.includes('ECONNREFUSED')
    ) {
      return true;
    }
  }
  return false;
}

export async function withTransientDbRetry<T>(
  operation: () => Promise<T>,
  retries = 1,
  delayMs = 250,
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastErr = err;
      if (!isTransientDbError(err) || attempt === retries) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs * (attempt + 1)));
    }
  }
  throw lastErr;
}

function logPgError(scope: string, err: unknown): void {
  const msg = err instanceof Error ? err.message : String(err);
  if (isTransientDbError(err)) {
    console.warn(`${scope} connection recycled: ${msg}`);
  } else {
    console.error(`${scope} error: ${msg}`);
  }
}

export const createPool = () => {
  if (!global._postgresPool) {
    const databaseUrl = process.env['DATABASE_URL']?.trim();
    const hasStructuredSql = Boolean(
      process.env['SQL_HOST']?.trim() &&
        process.env['SQL_USER']?.trim() &&
        process.env['SQL_PASSWORD'] &&
        process.env['SQL_DB_NAME']?.trim(),
    );
    const forceDatabaseUrl = process.env['USE_DATABASE_URL'] === 'true';
    const baseOptions = {
      max: 8,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
    };

    if (databaseUrl && (!hasStructuredSql || forceDatabaseUrl)) {
      let cleanUrl = databaseUrl;
      let urlDisablesSsl = false;
      try {
        const parsed = new URL(databaseUrl);
        const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();
        if (sslMode === 'disable') {
          urlDisablesSsl = true;
        } else if (sslMode && sslMode !== 'verify-full') {
          parsed.searchParams.delete('sslmode');
          parsed.searchParams.delete('uselibpqcompat');
          cleanUrl = parsed.toString();
        }
      } catch {
        // Keep raw databaseUrl if URL parsing fails
      }
      const disableSsl =
        urlDisablesSsl ||
        process.env['DATABASE_SSL'] === 'false' ||
        /localhost|127\.0\.0\.1/i.test(databaseUrl);
      global._postgresPool = new Pool({
        ...baseOptions,
        connectionString: cleanUrl,
        ssl: disableSsl ? undefined : { rejectUnauthorized: false },
      });
    } else {
      global._postgresPool = new Pool({
        ...baseOptions,
        host: process.env['SQL_HOST'],
        user: process.env['SQL_USER'],
        password: process.env['SQL_PASSWORD'],
        database: process.env['SQL_DB_NAME'],
      });
    }

    // Catch errors on every physical PoolClient (including checked-out clients inside transactions)
    // so dropped Cloud SQL sockets never trigger Node's fatal "Unhandled 'error' event".
    global._postgresPool.on('connect', (client) => {
      if (attachedClients.has(client)) return;
      attachedClients.add(client);
      client.on('error', (err) => {
        logPgError('SQL client', err);
      });
    });

    // Catch errors on idle clients sitting in the pool.
    global._postgresPool.on('error', (err) => {
      logPgError('SQL pool idle', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });
