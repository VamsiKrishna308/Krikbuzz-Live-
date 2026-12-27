import 'dotenv/config';
import crypto from 'node:crypto';
import express, { type Request, type Response } from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { createServer as createViteServer } from 'vite';

import { db, isTransientDbError, withTransientDbRetry } from './src/db/index.ts';
import {
  ballEvents,
  chatMessages,
  innings,
  matches,
  matchState,
  predictions,
  profiles,
  teams,
} from './src/db/schema.ts';
import {
  clearAuthCookie,
  extractBearerOrCookieToken,
  hashPassword,
  isSameOriginOrCustomHeader,
  optionalAuth,
  requireAdmin,
  requireAuth,
  resolveUserFromToken,
  setAuthCookie,
  signToken,
  verifyPassword,
  type AuthRequest,
} from './src/server/auth.ts';
import { ensureSeedData } from './src/server/seed.ts';
import {
  buildVerifiedFactsForAI,
  getAllMatchesWithSummary,
  getBallsSince,
  getLatestCommentary,
  getLeaderboard,
  getMatchDetail,
  getUserPredictions,
} from './src/server/matchService.ts';
import {
  controlSimulator,
  getCachedInningsSummaries,
  setBroadcastHandler,
  setCachedInningsSummary,
  setHasViewersHandler,
  startSimulatorLoop,
  stopSimulatorLoop,
} from './src/server/simulator.ts';
import {
  answerMatchQuestion,
  generateInningsSummary,
  moderateChatMessage,
} from './src/server/ai.ts';
import {
  closeRedisPubSub,
  initRedisPubSub,
  isRedisPubSubActive,
  publishMatchEvent,
  setLocalBroadcast,
} from './src/server/realtime.ts';
import {
  deletePushSubscription,
  getPushConfig,
  savePushSubscription,
} from './src/server/push.ts';
import { isValidBucket } from './src/shared/cricket.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', 1);

const allowedOrigins = (process.env['CORS_ORIGIN'] || '')
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

if (allowedOrigins.length > 0) {
  app.use((req, res, next) => {
    const origin = req.headers.origin?.replace(/\/+$/, '');
    if (origin && allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });
}

app.use(express.json({ limit: '1mb' }));

// Rate limiter for fan chat: max 5 messages per user per 10 seconds
const chatRateLimitMap = new Map<number, number[]>();
const CHAT_RATE_WINDOW_MS = 10_000;
const CHAT_RATE_MAX = 5;

function checkChatRateLimit(userId: number): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const timestamps = (chatRateLimitMap.get(userId) ?? []).filter(
    (ts) => now - ts < CHAT_RATE_WINDOW_MS,
  );
  if (timestamps.length >= CHAT_RATE_MAX) {
    const oldest = timestamps[0];
    const retryAfterSec = Math.max(1, Math.ceil((CHAT_RATE_WINDOW_MS - (now - oldest)) / 1000));
    chatRateLimitMap.set(userId, timestamps);
    return { allowed: false, retryAfterSec };
  }
  timestamps.push(now);
  chatRateLimitMap.set(userId, timestamps);
  return { allowed: true };
}

// ---------- WebSocket Room Management with Ordered Replay ----------
interface WsClient {
  ws: WebSocket;
  matchId: string;
  replaying: boolean;
  buffer: Array<{ seq?: number; payload: string }>;
  deliveredSeqs: Set<number>;
}

const wsRooms = new Map<string, Set<WsClient>>();

function broadcastToMatch(matchId: string, payload: Record<string, unknown>): void {
  const room = wsRooms.get(matchId);
  if (!room || room.size === 0) return;
  const serialized = JSON.stringify(payload);
  const seq = typeof payload.seq === 'number' ? payload.seq : undefined;
  const isBall = payload.type === 'ball';

  for (const client of room) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    if (client.replaying) {
      client.buffer.push({ seq, payload: serialized });
      continue;
    }
    if (isBall && seq !== undefined) {
      if (client.deliveredSeqs.has(seq)) continue;
      client.deliveredSeqs.add(seq);
    }
    client.ws.send(serialized);
  }
}

setLocalBroadcast(broadcastToMatch);
setBroadcastHandler(publishMatchEvent);
setHasViewersHandler((matchId) => {
  const room = wsRooms.get(matchId);
  if (!room || room.size === 0) return false;
  for (const c of room) {
    if (c.ws.readyState === WebSocket.OPEN) return true;
  }
  return false;
});

// ---------- CSRF / Origin Check Helper for cookie-mutating routes ----------
function guardMutation(req: Request, res: Response): boolean {
  if (!isSameOriginOrCustomHeader(req)) {
    res.status(403).json({ error: 'Cross-origin request rejected.' });
    return false;
  }
  return true;
}

// ---------- Health & Capabilities ----------
app.get('/api/health', async (_req, res) => {
  let dbOk = false;
  let dbCode: string | undefined;
  let schemaOk = false;
  let schemaCode: string | undefined;
  try {
    await db.execute(sql`SELECT 1`);
    dbOk = true;
    try {
      await db.execute(sql`SELECT 1 FROM "match_state" LIMIT 1`);
      await db.execute(sql`SELECT 1 FROM "prediction_scores" LIMIT 1`);
      schemaOk = true;
    } catch (sErr) {
      const rawCode =
        (sErr as { code?: unknown })?.code ??
        (sErr as { cause?: { code?: unknown } })?.cause?.code;
      schemaCode =
        typeof rawCode === 'string' && /^[A-Za-z0-9_]{2,40}$/.test(rawCode)
          ? rawCode
          : 'SCHEMA_ERROR';
    }
  } catch (err) {
    const rawCode =
      (err as { code?: unknown })?.code ??
      (err as { cause?: { code?: unknown } })?.cause?.code;
    dbCode =
      typeof rawCode === 'string' && /^[A-Za-z0-9_]{2,40}$/.test(rawCode)
        ? rawCode
        : 'DB_ERROR';
  }
  res.json({
    status: 'ok',
    db: dbOk,
    ...(dbCode ? { dbCode } : {}),
    schema: schemaOk,
    ...(schemaCode ? { schemaCode } : {}),
    redisPubSub: isRedisPubSubActive(),
    webPush: getPushConfig().enabled,
  });
});

// ---------- Web Push (VAPID) ----------
app.get('/api/push/config', (_req, res) => {
  res.json(getPushConfig());
});

app.post('/api/push/subscribe', async (req: Request, res: Response) => {
  if (!guardMutation(req, res)) return;
  try {
    const matchId = typeof req.body?.matchId === 'string' && req.body.matchId.trim()
      ? req.body.matchId.trim()
      : 'demo';
    const subscription = req.body?.subscription;
    const endpoint = typeof subscription?.endpoint === 'string' ? subscription.endpoint.trim() : '';
    const p256dh = typeof subscription?.keys?.p256dh === 'string' ? subscription.keys.p256dh.trim() : '';
    const auth = typeof subscription?.keys?.auth === 'string' ? subscription.keys.auth.trim() : '';

    if (!endpoint || !p256dh || !auth || !endpoint.startsWith('https://')) {
      res.status(400).json({ error: 'Invalid push subscription payload.' });
      return;
    }

    await savePushSubscription({ matchId, endpoint, p256dh, auth });
    res.status(201).json({ ok: true });
  } catch (err) {
    console.error('Push subscribe error:', err);
    res.status(500).json({ error: 'Unable to save push subscription.' });
  }
});

app.post('/api/push/unsubscribe', async (req: Request, res: Response) => {
  if (!guardMutation(req, res)) return;
  try {
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
    if (!endpoint) {
      res.status(400).json({ error: 'Missing subscription endpoint.' });
      return;
    }
    await deletePushSubscription(endpoint);
    res.json({ ok: true });
  } catch (err) {
    console.error('Push unsubscribe error:', err);
    res.status(500).json({ error: 'Unable to remove push subscription.' });
  }
});

// ---------- Authentication ----------
app.post('/api/auth/signup', async (req: Request, res: Response) => {
  try {
    const { email, password, name } = req.body ?? {};
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanName = typeof name === 'string' ? name.trim() : '';
    const cleanPassword = typeof password === 'string' ? password : '';

    if (!cleanName || cleanName.length < 2 || cleanName.length > 80) {
      res.status(400).json({ error: 'Full name must be between 2 and 80 characters.' });
      return;
    }
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (cleanPassword.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }

    const [existing] = await db
      .select({ id: profiles.id })
      .from(profiles)
      .where(eq(profiles.email, cleanEmail))
      .limit(1);

    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    // Never trust role from frontend signup; always assign FAN
    const passwordHash = hashPassword(cleanPassword);
    const [created] = await db
      .insert(profiles)
      .values({
        email: cleanEmail,
        name: cleanName,
        passwordHash,
        role: 'FAN',
      })
      .returning();

    const user = {
      id: created.id,
      email: created.email,
      name: created.name,
      role: 'FAN' as const,
      uid: created.uid,
    };
    const token = signToken(user);
    setAuthCookie(res, token);
    res.status(201).json({ token, user });
  } catch (err) {
    console.error('Signup failed:', err);
    res.status(500).json({ error: 'Unable to create account right now.' });
  }
});

app.post('/api/auth/login', async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body ?? {};
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanPassword = typeof password === 'string' ? password : '';

    if (!cleanEmail || !cleanPassword) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const [profile] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.email, cleanEmail))
      .limit(1);

    if (!profile || !profile.passwordHash || !verifyPassword(cleanPassword, profile.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const user = {
      id: profile.id,
      email: profile.email,
      name: profile.name,
      role: (profile.role === 'ADMIN' ? 'ADMIN' : 'FAN') as 'FAN' | 'ADMIN',
      uid: profile.uid,
    };
    const token = signToken(user);
    setAuthCookie(res, token);
    res.json({ token, user });
  } catch (err) {
    console.error('Login failed:', err);
    res.status(500).json({ error: 'Unable to sign in right now.' });
  }
});

app.post('/api/auth/google', async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization;
    const idToken =
      (authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '') ||
      (typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '');
    if (!idToken) {
      res.status(400).json({ error: 'Missing Google ID token.' });
      return;
    }
    const user = await resolveUserFromToken(idToken);
    if (!user) {
      res.status(401).json({ error: 'Google authentication could not be verified.' });
      return;
    }
    const token = signToken(user);
    setAuthCookie(res, token);
    res.json({ token, user });
  } catch (err) {
    console.error('Google auth failed:', err);
    res.status(401).json({ error: 'Google sign-in verification failed.' });
  }
});

app.post('/api/auth/logout', (_req: Request, res: Response) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

app.get('/api/auth/me', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    const adminRows = await withTransientDbRetry(() =>
      db
        .select({ id: profiles.id })
        .from(profiles)
        .where(eq(profiles.role, 'ADMIN'))
        .limit(1),
    );
    const hasAdmin = adminRows.length > 0;
    const hasEnvPasscode = Boolean(process.env['ADMIN_SETUP_PASSWORD']?.trim());

    res.json({
      user: req.user ?? null,
      adminClaimAvailable: !hasAdmin && !hasEnvPasscode,
      adminPasscodeConfigured: hasEnvPasscode,
    });
  } catch (err) {
    if (isTransientDbError(err)) {
      res.status(503).json({ error: 'Database is warming up. Please retry in a moment.' });
      return;
    }
    console.error('Auth me failed:', err);
    res.status(500).json({ error: 'Failed to read account state.' });
  }
});

// Secure one-time admin claim or env passcode verification
app.post('/api/auth/claim-admin', requireAuth, async (req: AuthRequest, res: Response) => {
  if (!guardMutation(req, res)) return;
  try {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    const envPasscode = process.env['ADMIN_SETUP_PASSWORD']?.trim() || '';

    const adminRows = await db
      .select({ id: profiles.id })
      .from(profiles)
      .where(eq(profiles.role, 'ADMIN'))
      .limit(1);

    if (envPasscode) {
      const a = Buffer.from(passcode);
      const b = Buffer.from(envPasscode);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.status(403).json({ error: 'Invalid administrator setup passcode.' });
        return;
      }
    } else if (adminRows.length > 0) {
      res.status(403).json({ error: 'An administrator account has already been configured.' });
      return;
    }

    const [updated] = await db
      .update(profiles)
      .set({ role: 'ADMIN', updatedAt: new Date() })
      .where(eq(profiles.id, req.user!.id))
      .returning();

    const user = {
      id: updated.id,
      email: updated.email,
      name: updated.name,
      role: 'ADMIN' as const,
      uid: updated.uid,
    };
    const token = signToken(user);
    setAuthCookie(res, token);
    res.json({ token, user });
  } catch (err) {
    console.error('Claim admin error:', err);
    res.status(500).json({ error: 'Failed to update administrator role.' });
  }
});

// ---------- Matches ----------
app.get('/api/matches', async (_req: Request, res: Response) => {
  try {
    await ensureSeedData();
    const list = await withTransientDbRetry(() => getAllMatchesWithSummary());
    res.json({ matches: list });
  } catch (err) {
    if (isTransientDbError(err)) {
      res.status(503).json({ error: 'Database is warming up. Please retry in a moment.' });
      return;
    }
    console.error('Failed to load matches:', err);
    res.status(500).json({ error: 'Failed to load matches.' });
  }
});

app.get('/api/matches/:id', async (req: Request, res: Response) => {
  try {
    await ensureSeedData();
    const matchId = String(req.params.id);
    const detail = await getMatchDetail(matchId);
    if (!detail) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    res.json(detail);
  } catch (err) {
    if (isTransientDbError(err)) {
      console.warn('Database temporarily unavailable while loading match detail.');
      res.status(503).json({ error: 'Database is warming up. Please retry in a moment.' });
      return;
    }
    console.error('Failed to load match detail:', err);
    res.status(500).json({ error: 'Failed to load match details.' });
  }
});

app.get('/api/matches/:id/balls', async (req: Request, res: Response) => {
  try {
    await ensureSeedData();
    const matchId = String(req.params.id);
    const sinceRaw = req.query.since;
    const since = sinceRaw !== undefined ? Math.max(0, Number.parseInt(String(sinceRaw), 10) || 0) : 0;
    const balls = await getBallsSince(matchId, since);
    res.json({ balls });
  } catch (err) {
    if (isTransientDbError(err)) {
      console.warn('Database temporarily unavailable while loading balls.');
      res.status(503).json({ error: 'Database is warming up. Please retry in a moment.' });
      return;
    }
    console.error('Failed to load balls:', err);
    res.status(500).json({ error: 'Failed to load deliveries.' });
  }
});

app.get('/api/commentary/latest', async (_req: Request, res: Response) => {
  try {
    await ensureSeedData();
    const commentary = await getLatestCommentary(12);
    res.json({ commentary });
  } catch (err) {
    if (isTransientDbError(err)) {
      console.warn('Database temporarily unavailable while loading commentary.');
      res.status(503).json({ error: 'Database is warming up. Please retry in a moment.' });
      return;
    }
    console.error('Failed to load commentary:', err);
    res.status(500).json({ error: 'Failed to load latest commentary.' });
  }
});

// ---------- Predictions ----------
app.post('/api/matches/:id/predictions', requireAuth, async (req: AuthRequest, res: Response) => {
  if (!guardMutation(req, res)) return;
  try {
    const matchId = String(req.params.id);
    const inningsNum = Number(req.body?.innings);
    const overNum = Number(req.body?.over);
    const bucket = String(req.body?.bucket ?? '');

    if (!Number.isInteger(inningsNum) || (inningsNum !== 1 && inningsNum !== 2)) {
      res.status(400).json({ error: 'Innings must be 1 or 2.' });
      return;
    }
    if (!Number.isInteger(overNum) || overNum < 1) {
      res.status(400).json({ error: 'Over must be a positive integer.' });
      return;
    }
    if (!isValidBucket(bucket)) {
      res.status(400).json({ error: 'Bucket must be one of "0-5", "6-10", or "11+".' });
      return;
    }

    const [match] = await db.select().from(matches).where(eq(matches.id, matchId)).limit(1);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    if (overNum > match.oversLimit) {
      res.status(400).json({ error: `Over cannot exceed match limit of ${match.oversLimit}.` });
      return;
    }

    const [inn] = await db
      .select()
      .from(innings)
      .where(and(eq(innings.matchId, matchId), eq(innings.inningsNumber, inningsNum)))
      .limit(1);

    const [state] = await db
      .select()
      .from(matchState)
      .where(eq(matchState.matchId, matchId))
      .limit(1);

    // Check if the over has already started (lock enforcement)
    if (inn && state) {
      if (inningsNum < state.currentInnings) {
        res.status(409).json({ error: 'This innings has already completed.' });
        return;
      }
      if (inningsNum === state.currentInnings) {
        const currentOverNumber = Math.floor(inn.legalBalls / 6) + 1;
        const ballsBowledInCurrentOver = inn.legalBalls % 6;
        if (overNum < currentOverNumber) {
          res.status(409).json({ error: `Over ${overNum} is already locked.` });
          return;
        }
        if (overNum === currentOverNumber && ballsBowledInCurrentOver > 0) {
          res.status(409).json({
            error: `Over ${overNum} has already started and predictions are locked. Predict Over ${overNum + 1}.`,
          });
          return;
        }
      }
    }

    try {
      const [inserted] = await db
        .insert(predictions)
        .values({
          matchId,
          userId: req.user!.id,
          inningsNumber: inningsNum,
          overNumber: overNum,
          bucket,
          status: 'LOCKED',
        })
        .returning();

      res.status(201).json({
        prediction: {
          ...inserted,
          createdAt: inserted.createdAt.toISOString(),
        },
      });
    } catch (dbErr: unknown) {
      const code = (dbErr as { code?: string; cause?: { code?: string } })?.code ||
        (dbErr as { cause?: { code?: string } })?.cause?.code;
      if (code === '23505') {
        res.status(409).json({
          error: 'You have already submitted a prediction for this over.',
        });
        return;
      }
      throw dbErr;
    }
  } catch (err) {
    console.error('Prediction error:', err);
    res.status(500).json({ error: 'Failed to save prediction.' });
  }
});

app.get('/api/matches/:id/predictions/me', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const matchId = String(req.params.id);
    const list = await getUserPredictions(req.user!.id, matchId);
    res.json({ predictions: list });
  } catch (err) {
    console.error('Failed to fetch user predictions:', err);
    res.status(500).json({ error: 'Failed to load predictions.' });
  }
});

app.get('/api/predictions/me', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const list = await getUserPredictions(req.user!.id);
    res.json({ predictions: list });
  } catch (err) {
    console.error('Failed to fetch all predictions:', err);
    res.status(500).json({ error: 'Failed to load prediction history.' });
  }
});

// ---------- Leaderboard ----------
app.get('/api/leaderboard', async (_req: Request, res: Response) => {
  try {
    const entries = await withTransientDbRetry(() => getLeaderboard());
    res.json({ leaderboard: entries });
  } catch (err) {
    if (isTransientDbError(err)) {
      res.status(503).json({ error: 'Database is warming up. Please retry in a moment.' });
      return;
    }
    console.error('Leaderboard error:', err);
    res.status(500).json({ error: 'Failed to load leaderboard.' });
  }
});

app.get('/api/matches/:id/leaderboard', async (req: Request, res: Response) => {
  try {
    const matchId = String(req.params.id);
    const entries = await withTransientDbRetry(() => getLeaderboard(matchId));
    res.json({ leaderboard: entries });
  } catch (err) {
    if (isTransientDbError(err)) {
      res.status(503).json({ error: 'Database is warming up. Please retry in a moment.' });
      return;
    }
    console.error('Match leaderboard error:', err);
    res.status(500).json({ error: 'Failed to load match leaderboard.' });
  }
});

// ---------- Fan Chat (Rate-limited + Gemini AI Moderation) ----------
app.get('/api/matches/:id/chat', async (req: Request, res: Response) => {
  try {
    const matchId = String(req.params.id);
    const rows = await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.matchId, matchId))
      .orderBy(desc(chatMessages.createdAt))
      .limit(60);
    res.json({
      messages: rows.reverse().map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
    });
  } catch (err) {
    console.error('Chat list error:', err);
    res.status(500).json({ error: 'Failed to load chat messages.' });
  }
});

app.post('/api/matches/:id/chat', requireAuth, async (req: AuthRequest, res: Response) => {
  if (!guardMutation(req, res)) return;
  try {
    const matchId = String(req.params.id);
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) {
      res.status(400).json({ error: 'Message text cannot be empty.' });
      return;
    }
    if (text.length > 400) {
      res.status(400).json({ error: 'Message must be 400 characters or fewer.' });
      return;
    }

    const rate = checkChatRateLimit(req.user!.id);
    if (!rate.allowed) {
      res.status(429).json({
        error: `Slow down! Maximum 5 messages every 10 seconds. Try again in ${rate.retryAfterSec}s.`,
      });
      return;
    }

    const [match] = await db.select({ id: matches.id }).from(matches).where(eq(matches.id, matchId)).limit(1);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }

    const moderation = await moderateChatMessage(text);
    if (!moderation.allowed) {
      res.status(422).json({
        error: moderation.reason || 'Message rejected by moderation policy.',
        moderated: true,
        source: moderation.source,
      });
      return;
    }

    const [inserted] = await db
      .insert(chatMessages)
      .values({
        matchId,
        userId: req.user!.id,
        userName: req.user!.name,
        text,
        moderationStatus: 'APPROVED',
      })
      .returning();

    const dto = {
      ...inserted,
      createdAt: inserted.createdAt.toISOString(),
    };
    broadcastToMatch(matchId, { type: 'chat', matchId, message: dto });
    res.status(201).json({ message: dto });
  } catch (err) {
    console.error('Chat post error:', err);
    res.status(500).json({ error: 'Failed to send message.' });
  }
});

app.get('/api/matches/:id/summary', async (req: Request, res: Response) => {
  try {
    await ensureSeedData();
    const matchId = String(req.params.id);
    const cached = getCachedInningsSummaries(matchId);
    const detail = await getMatchDetail(matchId);
    if (!detail) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }

    const summaries = [...cached];
    for (const card of detail.scorecards) {
      if (card.legalBalls === 0) continue;
      const already = summaries.find((s) => s.inningsNumber === card.inningsNumber);
      if (already && card.status === 'COMPLETED') continue;
      if (card.status === 'COMPLETED' || req.query.live === '1') {
        const battingTeam = card.battingTeamId === detail.teamA?.id ? detail.teamA : detail.teamB;
        const bowlingTeam = card.bowlingTeamId === detail.teamA?.id ? detail.teamA : detail.teamB;
        const topBatter =
          card.batters.length > 0 ? [...card.batters].sort((a, b) => b.runs - a.runs)[0] : null;
        const topBowler =
          card.bowlers.length > 0
            ? [...card.bowlers].sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)[0]
            : null;
        const fours = detail.balls.filter((b) => b.inningsNumber === card.inningsNumber && b.isFour).length;
        const sixes = detail.balls.filter((b) => b.inningsNumber === card.inningsNumber && b.isSix).length;

        const generated = await generateInningsSummary({
          matchTitle: detail.match.title,
          inningsNumber: card.inningsNumber,
          battingTeam: battingTeam?.name ?? card.battingTeamId,
          bowlingTeam: bowlingTeam?.name ?? card.bowlingTeamId,
          runs: card.runs,
          wickets: card.wickets,
          overs: card.overs,
          runRate: card.runRate,
          extras: card.extras,
          target: card.target,
          fours,
          sixes,
          topBatter,
          topBowler,
        });
        if (card.status === 'COMPLETED') {
          setCachedInningsSummary(matchId, generated);
        }
        const existingIdx = summaries.findIndex((s) => s.inningsNumber === card.inningsNumber);
        if (existingIdx >= 0) summaries[existingIdx] = generated;
        else summaries.push(generated);
      }
    }

    res.json({ summaries: summaries.sort((a, b) => a.inningsNumber - b.inningsNumber) });
  } catch (err) {
    if (isTransientDbError(err)) {
      res.status(503).json({ error: 'Database is warming up. Please retry in a moment.' });
      return;
    }
    console.error('Innings summary error:', err);
    res.status(500).json({ error: 'Unable to load innings summary.' });
  }
});

// ---------- Ask the Match AI ----------
app.post('/api/matches/:id/ask', async (req: Request, res: Response) => {
  try {
    await ensureSeedData();
    const matchId = String(req.params.id);
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question || question.length < 2) {
      res.status(400).json({ error: 'Please enter a valid question.' });
      return;
    }
    if (question.length > 300) {
      res.status(400).json({ error: 'Question must be 300 characters or fewer.' });
      return;
    }

    const factsJson = await buildVerifiedFactsForAI(matchId);
    if (!factsJson) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }

    const result = await answerMatchQuestion(question, factsJson);
    res.json({ answer: result.answer, source: result.source });
  } catch (err) {
    console.error('Ask AI error:', err);
    res.status(500).json({ error: 'Unable to answer right now. Please try again.' });
  }
});

// ---------- Admin Simulator & Management ----------
app.post('/api/matches/:id/simulate', requireAdmin, async (req: AuthRequest, res: Response) => {
  if (!guardMutation(req, res)) return;
  try {
    const matchId = String(req.params.id);
    const action = String(req.body?.action ?? 'start');
    if (!['start', 'pause', 'resume', 'step', 'reset'].includes(action)) {
      res.status(400).json({ error: 'Invalid action. Use start, pause, resume, step, or reset.' });
      return;
    }
    const result = await controlSimulator(
      matchId,
      action as 'start' | 'pause' | 'resume' | 'step' | 'reset',
    );
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error('Simulator control error:', err);
    res.status(500).json({ error: err instanceof Error ? err.message : 'Simulator control failed.' });
  }
});

app.get('/api/admin/overview', requireAdmin, async (_req: AuthRequest, res: Response) => {
  try {
    const [allMatches, allFans, recentBalls, recentChat, recentPreds, allTeams] =
      await Promise.all([
        getAllMatchesWithSummary(),
        db
          .select({
            id: profiles.id,
            name: profiles.name,
            email: profiles.email,
            role: profiles.role,
            createdAt: profiles.createdAt,
          })
          .from(profiles)
          .orderBy(desc(profiles.createdAt))
          .limit(100),
        db
          .select()
          .from(ballEvents)
          .orderBy(desc(ballEvents.id))
          .limit(30),
        db
          .select()
          .from(chatMessages)
          .orderBy(desc(chatMessages.createdAt))
          .limit(30),
        db
          .select({
            id: predictions.id,
            matchId: predictions.matchId,
            userId: predictions.userId,
            userName: profiles.name,
            inningsNumber: predictions.inningsNumber,
            overNumber: predictions.overNumber,
            bucket: predictions.bucket,
            status: predictions.status,
            createdAt: predictions.createdAt,
          })
          .from(predictions)
          .innerJoin(profiles, eq(predictions.userId, profiles.id))
          .orderBy(desc(predictions.createdAt))
          .limit(30),
        db.select().from(teams).orderBy(asc(teams.name)),
      ]);

    const connectedClients = Array.from(wsRooms.values()).reduce(
      (sum, set) => sum + set.size,
      0,
    );

    res.json({
      stats: {
        totalMatches: allMatches.length,
        liveMatches: allMatches.filter((m) => m.status === 'LIVE').length,
        registeredUsers: allFans.length,
        connectedClients,
      },
      matches: allMatches,
      teams: allTeams,
      users: allFans.map((u) => ({ ...u, createdAt: u.createdAt.toISOString() })),
      recentBalls: recentBalls.map((b) => ({ ...b, createdAt: b.createdAt.toISOString() })),
      recentChat: recentChat.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })),
      recentPredictions: recentPreds.map((p) => ({
        ...p,
        createdAt: p.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    console.error('Admin overview failed:', err);
    res.status(500).json({ error: 'Failed to load admin overview.' });
  }
});

app.post('/api/admin/matches', requireAdmin, async (req: AuthRequest, res: Response) => {
  if (!guardMutation(req, res)) return;
  try {
    const { id, title, series, format, venue, teamAId, teamBId, oversLimit } = req.body ?? {};
    const cleanId = String(id ?? '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
    if (!cleanId || cleanId.length < 2) {
      res.status(400).json({ error: 'Valid match ID is required.' });
      return;
    }
    if (!title || !teamAId || !teamBId || teamAId === teamBId) {
      res.status(400).json({ error: 'Match title and two different teams are required.' });
      return;
    }
    const overs = Math.max(1, Math.min(50, Number(oversLimit) || 20));
    await db.insert(matches).values({
      id: cleanId,
      title: String(title).trim(),
      series: String(series || 'Krikbuzz Exhibition Series').trim(),
      format: format === 'ODI' ? 'ODI' : 'T20',
      venue: String(venue || 'National Cricket Ground').trim(),
      teamAId: String(teamAId),
      teamBId: String(teamBId),
      oversLimit: overs,
      status: 'UPCOMING',
      scheduledAt: new Date(Date.now() + 3600_000),
      isDemo: false,
    });
    await db.insert(innings).values([
      {
        matchId: cleanId,
        inningsNumber: 1,
        battingTeamId: String(teamAId),
        bowlingTeamId: String(teamBId),
        status: 'NOT_STARTED',
      },
      {
        matchId: cleanId,
        inningsNumber: 2,
        battingTeamId: String(teamBId),
        bowlingTeamId: String(teamAId),
        status: 'NOT_STARTED',
      },
    ]);
    await db.insert(matchState).values({
      matchId: cleanId,
      currentInnings: 1,
      lastSeq: 0,
      strikerId: `${teamAId}_p1`,
      nonStrikerId: `${teamAId}_p2`,
      currentBowlerId: `${teamBId}_p8`,
      simulatorRunning: false,
      simulatorPaused: true,
      simSeed: Math.floor(Math.random() * 90000) + 10000,
    });
    res.status(201).json({ id: cleanId });
  } catch (err) {
    console.error('Create match error:', err);
    res.status(500).json({ error: 'Failed to create match.' });
  }
});

// Delete match (non-demo only)
app.delete('/api/admin/matches/:id', requireAdmin, async (req: AuthRequest, res: Response) => {
  if (!guardMutation(req, res)) return;
  try {
    const matchId = String(req.params.id);
    if (matchId === 'demo') {
      res.status(400).json({ error: 'The permanent demo match cannot be deleted.' });
      return;
    }
    await db.delete(matches).where(eq(matches.id, matchId));
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete match error:', err);
    res.status(500).json({ error: 'Failed to delete match.' });
  }
});

// Error handler for invalid JSON etc.
app.use((err: Error, _req: Request, res: Response, _next: express.NextFunction) => {
  console.error('Unhandled API error:', err);
  res.status(500).json({ error: 'Internal server error.' });
});

async function bootstrap() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('/api/*', (_req, res) => {
      res.status(404).json({ error: 'API endpoint not found.' });
    });
    app.get('*', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const server = http.createServer(app);

  // Attach native WebSocket server on `/ws`
  const wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('error', (err) => {
    console.warn('WebSocket server error:', err instanceof Error ? err.message : err);
  });

  wss.on('connection', async (ws, req) => {
    try {
      const reqUrl = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost:3000'}`);
      const matchId = reqUrl.searchParams.get('matchId') || 'demo';
      const sinceParam = reqUrl.searchParams.get('since');
      const sinceSeq = sinceParam !== null ? Math.max(0, Number.parseInt(sinceParam, 10) || 0) : 0;

      // Authenticate optionally via token query or cookie
      const cookieToken = extractBearerOrCookieToken({
        headers: {
          authorization: req.headers.authorization,
          cookie: req.headers.cookie,
        },
      } as Request);
      if (cookieToken) {
        await resolveUserFromToken(cookieToken).catch(() => null);
      }

      const client: WsClient = {
        ws,
        matchId,
        replaying: true,
        buffer: [],
        deliveredSeqs: new Set<number>(),
      };

      let room = wsRooms.get(matchId);
      if (!room) {
        room = new Set();
        wsRooms.set(matchId, room);
      }
      room.add(client);

      ws.on('close', () => {
        room?.delete(client);
      });

      ws.on('error', () => {
        room?.delete(client);
      });

      // Step 1: replay all stored deliveries with seq > sinceSeq in ascending order
      await ensureSeedData();
      const missed = await getBallsSince(matchId, sinceSeq);
      const [currentStateRow] = await db
        .select()
        .from(matchState)
        .where(eq(matchState.matchId, matchId))
        .limit(1);

      if (ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'connected',
            matchId,
            since: sinceSeq,
            replayCount: missed.length,
            lastSeq: currentStateRow?.lastSeq ?? 0,
          }),
        );

        for (const ball of missed) {
          if (client.deliveredSeqs.has(ball.seq)) continue;
          client.deliveredSeqs.add(ball.seq);
          ws.send(
            JSON.stringify({
              type: 'ball',
              matchId,
              seq: ball.seq,
              ball,
              replay: true,
            }),
          );
        }

        // Step 2: flush buffered live events without duplicates
        const buffered = client.buffer.splice(0, client.buffer.length);
        for (const item of buffered) {
          if (item.seq !== undefined && client.deliveredSeqs.has(item.seq)) continue;
          if (item.seq !== undefined) client.deliveredSeqs.add(item.seq);
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(item.payload);
          }
        }
      }

      client.replaying = false;
    } catch (err) {
      console.error('WebSocket connection error:', err);
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'error', error: 'Sync error' }));
      }
    }
  });

  const PORT = Number(process.env['PORT']) || 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`KRIKBUZZ LIVE server listening on http://localhost:${PORT}`);
    void initRedisPubSub();
    // Initialize seed data & automatic demo match simulator after listen (never blocking module load)
    void ensureSeedData()
      .then(() => {
        startSimulatorLoop();
        console.log('Demo match simulator started.');
      })
      .catch((err) => {
        console.error('Deferred seed/simulator startup error:', err);
      });
  });
  const shutdown = () => {
    stopSimulatorLoop();
    void closeRedisPubSub();
    wss.close();
    server.close();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

void bootstrap();
