import { createRequire } from 'node:module';
import type * as WebPushTypes from 'web-push';
import { sql } from 'drizzle-orm';
import { db, isTransientDbError, withTransientDbRetry } from '../db/index.ts';

const require = createRequire(import.meta.url);
const webpush = require('web-push') as typeof WebPushTypes;

const publicKey = process.env['VAPID_PUBLIC_KEY']?.trim() || '';
const privateKey = process.env['VAPID_PRIVATE_KEY']?.trim() || '';
const subject = process.env['VAPID_SUBJECT']?.trim() || 'mailto:alerts@krikbuzz.live';

let vapidConfigured = false;
if (publicKey && privateKey) {
  try {
    webpush.setVapidDetails(subject, publicKey, privateKey);
    vapidConfigured = true;
  } catch (err) {
    console.warn('Invalid VAPID configuration; web push disabled:', err instanceof Error ? err.message : err);
  }
}

let tableReady = false;
let ddlDeniedUntil = 0;

function getPgCode(err: unknown): string {
  const e = err as { code?: unknown; cause?: { code?: unknown } };
  if (typeof e?.code === 'string') return e.code;
  if (typeof e?.cause?.code === 'string') return e.cause.code;
  return '';
}

async function ensurePushSubscriptionsTable(): Promise<boolean> {
  if (tableReady) return true;
  if (Date.now() < ddlDeniedUntil) return false;
  try {
    const check = await withTransientDbRetry(() =>
      db.execute(sql`SELECT to_regclass('public.push_subscriptions') AS tbl`),
    );
    const rows = (check as unknown as { rows?: Array<{ tbl?: string | null }> }).rows ?? [];
    if (rows[0]?.tbl) {
      tableReady = true;
      return true;
    }
  } catch (err) {
    if (isTransientDbError(err)) return false;
    // Fall through to CREATE TABLE IF NOT EXISTS on databases where to_regclass is unavailable.
  }
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS "push_subscriptions" (
        "id" serial PRIMARY KEY NOT NULL,
        "match_id" text NOT NULL,
        "endpoint" text NOT NULL UNIQUE,
        "p256dh" text NOT NULL,
        "auth" text NOT NULL,
        "created_at" timestamp DEFAULT now() NOT NULL
      )
    `);
    tableReady = true;
    return true;
  } catch (err) {
    const code = getPgCode(err);
    if (code === '42501') {
      ddlDeniedUntil = Date.now() + 5 * 60 * 1000;
      return false;
    }
    throw err;
  }
}

export function getPushConfig(): { enabled: boolean; publicKey: string | null } {
  return {
    enabled: vapidConfigured,
    publicKey: vapidConfigured ? publicKey : null,
  };
}

export async function savePushSubscription(input: {
  matchId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}): Promise<void> {
  const ready = await ensurePushSubscriptionsTable();
  if (!ready) {
    throw new Error('Push subscription storage is temporarily unavailable.');
  }
  await db.execute(sql`
    INSERT INTO "push_subscriptions" ("match_id", "endpoint", "p256dh", "auth")
    VALUES (${input.matchId}, ${input.endpoint}, ${input.p256dh}, ${input.auth})
    ON CONFLICT ("endpoint") DO UPDATE
    SET "match_id" = EXCLUDED."match_id",
        "p256dh" = EXCLUDED."p256dh",
        "auth" = EXCLUDED."auth"
  `);
}

export async function deletePushSubscription(endpoint: string): Promise<void> {
  const ready = await ensurePushSubscriptionsTable();
  if (!ready) return;
  await db.execute(sql`
    DELETE FROM "push_subscriptions" WHERE "endpoint" = ${endpoint}
  `);
}

export async function sendWicketPushNotification(
  matchId: string,
  payload: { title: string; body: string; url?: string },
): Promise<void> {
  if (!vapidConfigured) return;

  try {
    const ready = await ensurePushSubscriptionsTable();
    if (!ready) return;
    const res = await withTransientDbRetry(() =>
      db.execute(sql`
        SELECT "endpoint", "p256dh", "auth"
        FROM "push_subscriptions"
        WHERE "match_id" = ${matchId} OR "match_id" = '*'
      `),
    );
    const rows = (res as unknown as { rows?: Array<{ endpoint: string; p256dh: string; auth: string }> }).rows ?? [];
    if (rows.length === 0) return;

    const notificationJson = JSON.stringify({
      title: payload.title,
      body: payload.body,
      url: payload.url || '/',
      icon: '/pwa-192x192.png',
    });

    await Promise.allSettled(
      rows.map(async (row) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: row.endpoint,
              keys: {
                p256dh: row.p256dh,
                auth: row.auth,
              },
            },
            notificationJson,
          );
        } catch (err: unknown) {
          const status = (err as { statusCode?: number })?.statusCode;
          if (status === 404 || status === 410) {
            await deletePushSubscription(row.endpoint).catch(() => {});
          }
        }
      }),
    );
  } catch (err) {
    if (isTransientDbError(err)) {
      return;
    }
    console.warn('Wicket web push dispatch skipped:', err instanceof Error ? err.message : err);
  }
}
