import crypto from 'node:crypto';
import { createClient } from 'redis';

function resolveChannelName(): string {
  const explicit = process.env['REDIS_CHANNEL']?.trim();
  if (explicit) return explicit;
  const dbUrl = process.env['DATABASE_URL']?.trim();
  const hasStructuredSql = Boolean(
    process.env['SQL_HOST']?.trim() &&
      process.env['SQL_USER']?.trim() &&
      process.env['SQL_PASSWORD'] &&
      process.env['SQL_DB_NAME']?.trim(),
  );
  const forceDatabaseUrl = process.env['USE_DATABASE_URL'] === 'true';

  let scope = 'local';
  if (dbUrl && (!hasStructuredSql || forceDatabaseUrl)) {
    try {
      const parsed = new URL(dbUrl);
      scope = `${parsed.hostname}:${parsed.port || '5432'}${parsed.pathname}`;
    } catch {
      scope = dbUrl;
    }
  } else if (hasStructuredSql) {
    scope = `${process.env['SQL_HOST']?.trim()}:${process.env['SQL_DB_NAME']?.trim()}`;
  }
  const hash = crypto.createHash('sha256').update(scope).digest('hex').slice(0, 12);
  return `krikbuzz:ws:events:${hash}`;
}

const CHANNEL_NAME = resolveChannelName();
const ORIGIN_ID = `kb-hub-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;

type LocalBroadcastFn = (matchId: string, payload: Record<string, unknown>) => void;

let localDeliver: LocalBroadcastFn = () => {};
let pubClient: ReturnType<typeof createClient> | null = null;
let subClient: ReturnType<typeof createClient> | null = null;
let redisReady = false;

export function setLocalBroadcast(fn: LocalBroadcastFn): void {
  localDeliver = fn;
}

export function isRedisPubSubActive(): boolean {
  return redisReady;
}

export async function initRedisPubSub(): Promise<void> {
  const redisUrl = process.env['REDIS_URL']?.trim();
  if (!redisUrl) {
    return;
  }

  try {
    pubClient = createClient({ url: redisUrl });
    subClient = pubClient.duplicate();

    pubClient.on('error', (err) => {
      redisReady = false;
      console.warn('Redis publisher connection issue:', err instanceof Error ? err.message : err);
    });
    subClient.on('error', (err) => {
      redisReady = false;
      console.warn('Redis subscriber connection issue:', err instanceof Error ? err.message : err);
    });
    pubClient.on('ready', () => {
      redisReady = true;
    });

    await Promise.all([pubClient.connect(), subClient.connect()]);

    await subClient.subscribe(CHANNEL_NAME, (message) => {
      try {
        const parsed = JSON.parse(message) as {
          originId?: string;
          matchId?: string;
          payload?: Record<string, unknown>;
        };
        if (!parsed.matchId || !parsed.payload || parsed.originId === ORIGIN_ID) {
          return;
        }
        localDeliver(parsed.matchId, parsed.payload);
      } catch {
        // ignore malformed pub/sub message
      }
    });

    redisReady = true;
    console.log('Redis pub/sub WebSocket hub connected.');
  } catch (err) {
    redisReady = false;
    console.warn(
      'Redis pub/sub unavailable; continuing in single-instance WS mode:',
      err instanceof Error ? err.message : err,
    );
  }
}

export function publishMatchEvent(matchId: string, payload: Record<string, unknown>): void {
  // Deliver locally immediately for sub-10ms latency
  localDeliver(matchId, payload);

  // Fan out to sibling server instances via Redis pub/sub when configured
  if (redisReady && pubClient?.isOpen) {
    const envelope = JSON.stringify({
      originId: ORIGIN_ID,
      matchId,
      payload,
    });
    void pubClient.publish(CHANNEL_NAME, envelope).catch(() => {
      // local delivery already succeeded
    });
  }
}

export async function closeRedisPubSub(): Promise<void> {
  redisReady = false;
  await Promise.allSettled([
    subClient?.isOpen ? subClient.quit() : Promise.resolve(),
    pubClient?.isOpen ? pubClient.quit() : Promise.resolve(),
  ]);
  subClient = null;
  pubClient = null;
}
