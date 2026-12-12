import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { digestToken } from '../server/src/security.js';
import { DEMO_USERS, seedUsers } from '../server/src/seed.js';
import { TEST_ORIGIN, createTestContext, csrf, loginAgent, passwordFor, sessionCookie, type TestContext } from './helpers.js';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestContext();
});

afterAll(async () => {
  await ctx?.close();
});

describe('login', () => {
  it.each(DEMO_USERS.map((user) => [user.username, user.role] as const))('%s signs in with role %s', async (username, role) => {
    const agent = request.agent(ctx.app);
    const login = await csrf(agent.post('/api/v1/auth/login')).send({ username, password: passwordFor(username) });
    expect(login.status).toBe(200);
    expect(login.body.data.user).toMatchObject({ username, role });
    expect(login.body.data.user).not.toHaveProperty('passwordHash');
    const me = await agent.get('/api/v1/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.data.user.role).toBe(role);
    expect(me.body.data.capabilities).toEqual({ createDocument: role !== 'viewer', administer: role === 'admin' });
  });

  it('normalizes the username', async () => {
    const response = await csrf(request(ctx.app).post('/api/v1/auth/login')).send({ username: '  BOB ', password: passwordFor('bob') });
    expect(response.status).toBe(200);
  });

  it('returns one generic error for unknown users and wrong passwords', async () => {
    const wrong = await csrf(request(ctx.app).post('/api/v1/auth/login')).send({ username: 'bob', password: 'nope' });
    const unknown = await csrf(request(ctx.app).post('/api/v1/auth/login')).send({ username: 'mallory', password: 'nope' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
    expect({ ...wrong.body.error, requestId: '' }).toEqual({ ...unknown.body.error, requestId: '' });
    expect(wrong.headers['set-cookie']).toBeUndefined();
  });

  it('rejects malformed and unknown-field bodies', async () => {
    const extra = await csrf(request(ctx.app).post('/api/v1/auth/login')).send({ username: 'bob', password: passwordFor('bob'), role: 'admin' });
    expect(extra.status).toBe(400);
    const badJson = await csrf(request(ctx.app).post('/api/v1/auth/login')).set('Content-Type', 'application/json').send('{"username":');
    expect(badJson.status).toBe(400);
    expect(badJson.body.error.code).toBe('INVALID_JSON');
  });

  it('sets a host-only HttpOnly SameSite=Lax cookie scoped to the API and stores only a digest', async () => {
    const response = await csrf(request(ctx.app).post('/api/v1/auth/login')).send({ username: 'alice', password: passwordFor('alice') });
    const cookie = sessionCookie(response);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\/api\/v1/);
    expect(cookie).toMatch(/Max-Age=604800/);
    expect(cookie).not.toMatch(/Domain=/i);
    expect(cookie).not.toMatch(/Secure/i);
    const token = decodeURIComponent(cookie.split(';')[0]!.split('=')[1]!);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await ctx.database.sessions.findOne({ _id: token })).toBeNull();
    const stored = await ctx.database.sessions.findOne({ _id: digestToken(token) });
    expect(stored).not.toBeNull();
    expect(JSON.stringify(await ctx.database.sessions.find().toArray())).not.toContain(token);
  });

  it('marks the cookie Secure when configured for HTTPS', async () => {
    const secureCtx = await createTestContext({ cookieSecure: true, resetDatabase: false });
    try {
      const response = await csrf(request(secureCtx.app).post('/api/v1/auth/login')).send({ username: 'bob', password: passwordFor('bob') });
      expect(sessionCookie(response)).toMatch(/Secure/i);
    } finally {
      await secureCtx.close();
    }
  });
});

describe('CSRF and origin protection', () => {
  it('rejects login without the CSRF header', async () => {
    const response = await request(ctx.app).post('/api/v1/auth/login').set('Origin', TEST_ORIGIN).send({ username: 'bob', password: passwordFor('bob') });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('CSRF_REJECTED');
  });

  it('rejects a foreign or missing Origin', async () => {
    const foreign = await request(ctx.app)
      .post('/api/v1/auth/login')
      .set('Origin', 'http://evil.example')
      .set('X-CSRF-Protection', '1')
      .send({ username: 'bob', password: passwordFor('bob') });
    expect(foreign.status).toBe(403);
    const missing = await request(ctx.app).post('/api/v1/auth/login').set('X-CSRF-Protection', '1').send({ username: 'bob', password: passwordFor('bob') });
    expect(missing.status).toBe(403);
  });

  it('rejects logout without CSRF protection and keeps the session', async () => {
    const agent = await loginAgent(ctx.app, 'bob');
    const response = await agent.post('/api/v1/auth/logout');
    expect(response.status).toBe(403);
    expect((await agent.get('/api/v1/auth/me')).status).toBe(200);
  });
});

describe('sessions', () => {
  it('rejects missing and forged session cookies', async () => {
    expect((await request(ctx.app).get('/api/v1/auth/me')).status).toBe(401);
    const forged = await request(ctx.app).get('/api/v1/auth/me').set('Cookie', 'sdw_session=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
    expect(forged.status).toBe(401);
    expect(forged.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('revokes the session on logout so the old cookie no longer works', async () => {
    const login = await csrf(request(ctx.app).post('/api/v1/auth/login')).send({ username: 'charlie', password: passwordFor('charlie') });
    const cookie = sessionCookie(login).split(';')[0]!;
    expect((await request(ctx.app).get('/api/v1/auth/me').set('Cookie', cookie)).status).toBe(200);
    const logout = await csrf(request(ctx.app).post('/api/v1/auth/logout').set('Cookie', cookie));
    expect(logout.status).toBe(204);
    expect(sessionCookie(logout)).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect((await request(ctx.app).get('/api/v1/auth/me').set('Cookie', cookie)).status).toBe(401);
    const token = decodeURIComponent(cookie.split('=')[1]!);
    expect(await ctx.database.sessions.findOne({ _id: digestToken(token) })).toBeNull();
  });

  it('expires sessions after seven days by explicit server check', async () => {
    const agent = await loginAgent(ctx.app, 'david');
    expect((await agent.get('/api/v1/auth/me')).status).toBe(200);
    ctx.clock.advance(7 * 24 * 60 * 60 * 1000);
    expect((await agent.get('/api/v1/auth/me')).status).toBe(401);
  });

  it('reads the current role on every request', async () => {
    const agent = await loginAgent(ctx.app, 'charlie');
    await ctx.database.users.updateOne({ username: 'charlie' }, { $set: { role: 'viewer' } });
    const me = await agent.get('/api/v1/auth/me');
    expect(me.body.data.user.role).toBe('viewer');
    expect(me.body.data.capabilities.createDocument).toBe(false);
    await ctx.database.users.updateOne({ username: 'charlie' }, { $set: { role: 'editor' } });
  });

  it('rejects requests whose user no longer exists', async () => {
    const agent = await loginAgent(ctx.app, 'bob');
    const bob = await ctx.database.users.findOne({ username: 'bob' });
    await ctx.database.users.deleteOne({ username: 'bob' });
    expect((await agent.get('/api/v1/auth/me')).status).toBe(401);
    await ctx.database.users.insertOne(bob!);
  });
});

describe('seed', () => {
  it('is idempotent and never overwrites changed roles or passwords', async () => {
    await ctx.database.users.updateOne({ username: 'david' }, { $set: { role: 'editor', passwordHash: 'changed' } });
    const result = await seedUsers(ctx.database);
    expect(result.inserted).toBe(0);
    expect(await ctx.database.users.countDocuments()).toBe(4);
    const david = await ctx.database.users.findOne({ username: 'david' });
    expect(david?.role).toBe('editor');
    expect(david?.passwordHash).toBe('changed');
    await ctx.database.users.deleteOne({ username: 'david' });
    expect((await seedUsers(ctx.database)).inserted).toBe(1);
    expect((await ctx.database.users.findOne({ username: 'david' }))?.role).toBe('viewer');
  });
});

describe('throttling and operations', () => {
  it('rate-limits repeated login attempts', async () => {
    const limited = await createTestContext({ loginRateLimit: { windowMs: 60_000, limit: 3 }, resetDatabase: false });
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const response = await csrf(request(limited.app).post('/api/v1/auth/login')).send({ username: 'bob', password: 'wrong' });
        expect(response.status).toBe(401);
      }
      const blocked = await csrf(request(limited.app).post('/api/v1/auth/login')).send({ username: 'bob', password: passwordFor('bob') });
      expect(blocked.status).toBe(429);
      expect(blocked.body.error.code).toBe('TOO_MANY_LOGIN_ATTEMPTS');
    } finally {
      await limited.close();
    }
  });

  it('reports liveness and readiness without a session', async () => {
    expect((await request(ctx.app).get('/api/v1/health/live')).status).toBe(200);
    const ready = await request(ctx.app).get('/api/v1/health/ready');
    expect(ready.status).toBe(200);
    expect(ready.body.data).toMatchObject({ databaseOk: true, storageOk: true });
  });

  it('returns JSON errors with request IDs, no-store caching and no framework fingerprint', async () => {
    const response = await request(ctx.app).get('/api/v1/auth/me');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
  });

  it('hides unknown API routes behind authentication', async () => {
    expect((await request(ctx.app).get('/api/v1/unknown')).status).toBe(401);
    const agent = await loginAgent(ctx.app, 'alice');
    expect((await agent.get('/api/v1/unknown')).status).toBe(404);
  });
});
