import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import type { CookieOptions, NextFunction, Request, RequestHandler, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { CSRF_HEADER } from '../../shared/contracts.js';
import type { Clock } from './config.js';
import type { Database } from './db.js';
import { AppError, unauthenticated } from './errors.js';
import { resolveIdentity, type Identity } from './policy.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId: string;
      identity?: Identity;
    }
  }
}

// ---------------------------------------------------------------- passwords

const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

function scryptKey(password: string, salt: Buffer, keylen: number, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, options, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptKey(password.normalize('NFC'), salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  return ['scrypt', SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, keyB64] = parts as [string, string, string, string, string, string];
  const expected = Buffer.from(keyB64, 'base64');
  if (expected.length !== SCRYPT_KEYLEN) return false;
  const actual = await scryptKey(password.normalize('NFC'), Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return timingSafeEqual(actual, expected);
}

// Unknown usernames still pay for one scrypt verification to reduce timing differences.
let dummyHash: Promise<string> | undefined;
export function getDummyPasswordHash(): Promise<string> {
  dummyHash ??= hashPassword(randomBytes(24).toString('base64url'));
  return dummyHash;
}

// ------------------------------------------------------------------ tokens

export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

export function digestToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

// ---------------------------------------------------------------- sessions

export const SESSION_COOKIE = 'sdw_session';
export const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

export function sessionCookieOptions(secure: boolean): CookieOptions {
  // Host-only (no Domain), HttpOnly, SameSite=Lax, scoped to the API (plan §8.2).
  return { httpOnly: true, sameSite: 'lax', secure, path: '/api/v1' };
}

export function readSessionToken(req: Request): string | null {
  const value: unknown = req.cookies?.[SESSION_COOKIE];
  if (typeof value !== 'string' || value.length < 16 || value.length > 128) return null;
  return value;
}

/**
 * Default-deny gate for business routes. Every request re-hashes the cookie, checks the
 * stored session and its expiry explicitly, and reloads the user and current groups.
 * No role or membership is cached between requests (plan §8.1).
 */
export function requireSession(database: Database, clock: Clock): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const token = readSessionToken(req);
    if (!token) throw unauthenticated();
    const identity = await resolveIdentity(database, digestToken(token), clock.now());
    if (!identity) throw unauthenticated();
    req.identity = identity;
    next();
  };
}

export function getIdentity(req: Request): Identity {
  if (!req.identity) throw unauthenticated();
  return req.identity;
}

// ------------------------------------------------------------ request safety

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Mutations require the exact configured Origin and the custom CSRF header (plan §8.2). */
export function requireTrustedOrigin(appOrigin: string): RequestHandler {
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    if (req.get('origin') !== appOrigin || req.get(CSRF_HEADER) !== '1') {
      return next(new AppError(403, 'CSRF_REJECTED', 'The request origin could not be verified.'));
    }
    next();
  };
}

export function assignRequestId(): RequestHandler {
  return (req, res, next) => {
    req.requestId = randomUUID();
    res.setHeader('X-Request-Id', req.requestId);
    next();
  };
}

export interface RateLimitSettings {
  windowMs: number;
  limit: number;
}

export function createRateLimiter(settings: RateLimitSettings, code: string, message: string): RequestHandler {
  return rateLimit({
    windowMs: settings.windowMs,
    limit: settings.limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({ error: { code, message, requestId: req.requestId } });
    },
  });
}
