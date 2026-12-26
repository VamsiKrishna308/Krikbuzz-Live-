import crypto from 'node:crypto';
import { createClient } from 'redis';

const CHANNEL_NAME = 'krikbuzz:ws:events';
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
