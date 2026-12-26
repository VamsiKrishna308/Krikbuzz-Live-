import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { profiles } from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';

const JWT_SECRET =
  process.env['JWT_SECRET'] || crypto.randomBytes(32).toString('hex');

export const AUTH_COOKIE_NAME = 'krikbuzz_session';

export interface AuthUser {
  id: number;
  email: string;
  name: string;
  role: 'FAN' | 'ADMIN';
  uid: string | null;
}

export interface AuthRequest extends Request {
  user?: AuthUser;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function signToken(user: AuthUser): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      iat: nowSec,
      exp: nowSec + 60 * 60 * 24 * 7, // 7 days
    }),
  );
  const sig = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${sig}`;
}

export function verifyAppJwt(token: string): {
  sub: number;
  email: string;
  name: string;
  role: string;
  exp: number;
} | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  const expectedSig = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`${header}.${payload}`)
    .digest('base64url');
  const sigBuf = Buffer.from(signature, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(base64UrlDecode(payload));
    if (typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    if (typeof parsed.sub !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    out[key] = decodeURIComponent(val);
  }
  return out;
}

export function setAuthCookie(res: Response, token: string): void {
  res.setHeader(
    'Set-Cookie',
    `${AUTH_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${60 * 60 * 24 * 7}`,
  );
}

export function clearAuthCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${AUTH_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`,
  );
}

export async function resolveUserFromToken(token: string): Promise<AuthUser | null> {
  // 1. Try app JWT first
  const jwtPayload = verifyAppJwt(token);
  if (jwtPayload) {
    const [row] = await db
      .select({
        id: profiles.id,
        email: profiles.email,
        name: profiles.name,
        role: profiles.role,
        uid: profiles.uid,
      })
      .from(profiles)
      .where(eq(profiles.id, jwtPayload.sub))
      .limit(1);
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role === 'ADMIN' ? 'ADMIN' : 'FAN',
      uid: row.uid,
    };
  }

  // 2. Fallback: verify Firebase Google ID token
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = (decoded.email ?? '').toLowerCase();
    if (!email) return null;
    const displayName = decoded.name || email.split('@')[0] || 'Cricket Fan';
    const configuredAdminEmail = (process.env['ADMIN_EMAIL'] || '').trim().toLowerCase();
    const shouldBeAdmin = Boolean(configuredAdminEmail && email === configuredAdminEmail);

    const [existingByUid] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.uid, decoded.uid))
      .limit(1);

    if (existingByUid) {
      return {
        id: existingByUid.id,
        email: existingByUid.email,
        name: existingByUid.name,
        role: existingByUid.role === 'ADMIN' ? 'ADMIN' : 'FAN',
        uid: existingByUid.uid,
      };
    }

    const [existingByEmail] = await db
      .select()
      .from(profiles)
      .where(eq(profiles.email, email))
      .limit(1);

    if (existingByEmail) {
      const [updated] = await db
        .update(profiles)
        .set({
          uid: decoded.uid,
          updatedAt: new Date(),
        })
        .where(eq(profiles.id, existingByEmail.id))
        .returning();
      return {
        id: updated.id,
        email: updated.email,
        name: updated.name,
        role: updated.role === 'ADMIN' ? 'ADMIN' : 'FAN',
        uid: updated.uid,
      };
    }

    const [created] = await db
      .insert(profiles)
      .values({
        uid: decoded.uid,
        email,
        name: displayName,
        role: shouldBeAdmin ? 'ADMIN' : 'FAN',
      })
      .returning();

    return {
      id: created.id,
      email: created.email,
      name: created.name,
      role: created.role === 'ADMIN' ? 'ADMIN' : 'FAN',
      uid: created.uid,
    };
  } catch {
    return null;
  }
}

export function extractBearerOrCookieToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token) return token;
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  if (cookies[AUTH_COOKIE_NAME]) {
    return cookies[AUTH_COOKIE_NAME];
  }
  return null;
}

export async function optionalAuth(
  req: AuthRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = extractBearerOrCookieToken(req);
    if (token) {
      const user = await resolveUserFromToken(token);
      if (user) req.user = user;
    }
  } catch {
    // ignore for optional auth
  }
  next();
}

export async function requireAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const token = extractBearerOrCookieToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    const user = await resolveUserFromToken(token);
    if (!user) {
      res.status(401).json({ error: 'Invalid or expired session. Please sign in again.' });
      return;
    }
    req.user = user;
    next();
  } catch (error) {
    console.error('Auth verification error:', error);
    res.status(401).json({ error: 'Authentication failed.' });
  }
}

export async function requireAdmin(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  await requireAuth(req, res, () => {
    if (req.user?.role !== 'ADMIN') {
      res.status(403).json({ error: 'Forbidden: Administrator role required.' });
      return;
    }
    next();
  });
}

export function isSameOriginOrCustomHeader(req: Request): boolean {
  if (req.headers.authorization?.startsWith('Bearer ')) {
    return true;
  }
  if (req.headers['x-requested-with'] === 'krikbuzz-live') {
    return true;
  }
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host;
    const expectedHost = (req.headers['x-forwarded-host'] || req.headers.host || '')
      .toString()
      .split(',')[0]
      .trim();
    return Boolean(expectedHost && originHost === expectedHost);
  } catch {
    return false;
  }
}
