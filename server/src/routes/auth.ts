import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { SessionInfo } from '../../../shared/contracts.js';
import type { Clock } from '../config.js';
import type { Database } from '../db.js';
import { AppError, badRequest } from '../errors.js';
import { globalCapabilities, resolveIdentity } from '../policy.js';
import {
  SESSION_COOKIE,
  SESSION_LIFETIME_MS,
  digestToken,
  generateToken,
  getDummyPasswordHash,
  getIdentity,
  readSessionToken,
  sessionCookieOptions,
  verifyPassword,
} from '../security.js';

const loginSchema = z.strictObject({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(256),
});

export function normalizeUsername(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase();
}

interface AuthRouteDeps {
  database: Database;
  clock: Clock;
  cookieSecure: boolean;
  loginLimiter: RequestHandler;
}

/** Public authentication routes: login and logout. */
export function createPublicAuthRouter(deps: AuthRouteDeps): Router {
  const router = Router();
  const { database, clock } = deps;

  router.post('/auth/login', deps.loginLimiter, async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) throw badRequest('INVALID_REQUEST', 'Username and password are required.');
    const username = normalizeUsername(parsed.data.username);
    const user = await database.users.findOne({ username });
    const passwordOk = await verifyPassword(parsed.data.password, user?.passwordHash ?? (await getDummyPasswordHash()));
    if (!user || !passwordOk) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid username or password.');
    }

    // Never reuse a presented token: revoke any previous session carried by this browser.
    const previous = readSessionToken(req);
    if (previous) await database.sessions.deleteOne({ _id: digestToken(previous) });

    const token = generateToken();
    const now = clock.now();
    const sessionId = digestToken(token);
    await database.sessions.insertOne({
      _id: sessionId,
      userId: user._id,
      createdAt: now,
      expiresAt: new Date(now.getTime() + SESSION_LIFETIME_MS),
    });
    const identity = await resolveIdentity(database, sessionId, now);
    if (!identity) throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid username or password.');

    res.cookie(SESSION_COOKIE, token, { ...sessionCookieOptions(deps.cookieSecure), maxAge: SESSION_LIFETIME_MS });
    const body: { data: SessionInfo } = {
      data: { user: identity.user, capabilities: globalCapabilities(identity) },
    };
    res.status(200).json(body);
  });

  // Idempotent: revokes the presented session when one exists and always clears the cookie.
  router.post('/auth/logout', async (req, res) => {
    const token = readSessionToken(req);
    if (token) await database.sessions.deleteOne({ _id: digestToken(token) });
    res.clearCookie(SESSION_COOKIE, sessionCookieOptions(deps.cookieSecure));
    res.status(204).end();
  });

  return router;
}

/** Session-protected authentication routes. Mounted behind requireSession. */
export function createProtectedAuthRouter(): Router {
  const router = Router();
  router.get('/auth/me', (req, res) => {
    const identity = getIdentity(req);
    const body: { data: SessionInfo } = {
      data: { user: identity.user, capabilities: globalCapabilities(identity) },
    };
    res.json(body);
  });
  return router;
}
