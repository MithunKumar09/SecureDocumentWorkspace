import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Logger } from '../server/src/config.js';
import { TEST_ORIGIN, createTestContext, csrf, loginAgent, upload, userId, type TestContext } from './helpers.js';

// Phase 4: temporary view-only links (plan §§11, 12.4, 17.2 Links).

type Agent = ReturnType<typeof request.agent>;
const events: string[] = [];
const logger: Logger = { info: (e) => void events.push(JSON.stringify(e)), error: (e) => void events.push(JSON.stringify(e)) };
let ctx: TestContext;
let alice: Agent;
let bob: Agent;
let charlie: Agent;
let david: Agent;

const pub = (path: string, token: string) => csrf(request(ctx.app).post(`/api/v1/public/${path}`)).send({ token });
const tokenOf = (url: string) => url.split('#')[1]!;

async function createDoc(body = 'shared text v1') {
  const response = await upload(bob, '/api/v1/documents', `link-${Date.now()}-${Math.random()}.txt`, body);
  expect(response.status).toBe(201);
  return response.body.data.document.id as string;
}

async function createLink(agent: Agent, docId: string, minutes = 15) {
  const response = await csrf(agent.post(`/api/v1/documents/${docId}/links`)).send({ minutes });
  expect(response.status).toBe(201);
  return response.body.data as { link: { id: string; expiresAt: string }; url: string };
}

beforeAll(async () => {
  ctx = await createTestContext({ logger });
  alice = await loginAgent(ctx.app, 'alice');
  bob = await loginAgent(ctx.app, 'bob');
  charlie = await loginAgent(ctx.app, 'charlie');
  david = await loginAgent(ctx.app, 'david');
});

afterAll(async () => {
  await ctx?.close();
});

describe('temporary links', () => {
  it('owner creates a link; anonymous resolve and content work with no session', async () => {
    const docId = await createDoc();
    const { url, link } = await createLink(bob, docId, 1);
    expect(url.startsWith(`${TEST_ORIGIN}/share#`)).toBe(true);
    expect(new Date(link.expiresAt).getTime() - ctx.clock.now().getTime()).toBe(60_000);
    const resolved = await pub('resolve', tokenOf(url));
    expect(resolved.status).toBe(200);
    expect(resolved.body.data).toMatchObject({ type: 'txt', size: 14, expiresAt: link.expiresAt, serverTime: ctx.clock.now().toISOString() });
    const content = await pub('content', tokenOf(url));
    expect(content.status).toBe(200);
    expect(content.text).toBe('shared text v1');
    expect(content.headers['cache-control']).toBe('no-store');
    expect(content.headers['x-content-type-options']).toBe('nosniff');
  });

  it('rejects invalid durations and non-managers (403 visible, 404 hidden)', async () => {
    const docId = await createDoc();
    expect((await csrf(bob.post(`/api/v1/documents/${docId}/links`)).send({ minutes: 5 })).status).toBe(400);
    await csrf(bob.put(`/api/v1/documents/${docId}/grants/user/${await userId(ctx.database, 'david')}`)).send({ level: 'view' });
    expect((await csrf(david.post(`/api/v1/documents/${docId}/links`)).send({ minutes: 15 })).status).toBe(403);
    expect((await csrf(charlie.post(`/api/v1/documents/${docId}/links`)).send({ minutes: 15 })).status).toBe(404);
    expect((await csrf(alice.post(`/api/v1/documents/${docId}/links`)).send({ minutes: 1440 })).status).toBe(201);
  });

  it('unknown and malformed tokens are 404; expiry is 410 at the exact deadline', async () => {
    expect((await pub('resolve', 'A'.repeat(43))).status).toBe(404);
    expect((await pub('resolve', 'short')).status).toBe(404);
    const docId = await createDoc();
    const { url } = await createLink(bob, docId, 1);
    ctx.clock.advance(59_999);
    expect((await pub('content', tokenOf(url))).status).toBe(200);
    ctx.clock.advance(1);
    const expired = await pub('content', tokenOf(url));
    expect(expired.status).toBe(410);
    expect(expired.body.error.code).toBe('LINK_EXPIRED');
    expect((await pub('resolve', tokenOf(url))).status).toBe(410);
  });

  it('active list and early revocation; the revoked link stops immediately', async () => {
    const docId = await createDoc();
    const first = await createLink(bob, docId);
    const second = await createLink(bob, docId);
    const listed = await bob.get(`/api/v1/documents/${docId}/links`);
    expect((listed.body.data as { id: string }[]).map((l) => l.id).sort()).toEqual([first.link.id, second.link.id].sort());
    expect((await csrf(bob.delete(`/api/v1/documents/${docId}/links/${first.link.id}`))).status).toBe(204);
    const revoked = await pub('resolve', tokenOf(first.url));
    expect(revoked.status).toBe(410);
    expect(revoked.body.error.code).toBe('LINK_REVOKED');
    // Same-element matching: the other link on the same document still works.
    expect((await pub('resolve', tokenOf(second.url))).status).toBe(200);
    expect(((await bob.get(`/api/v1/documents/${docId}/links`)).body.data as unknown[]).length).toBe(1);
    expect((await csrf(bob.delete(`/api/v1/documents/${docId}/links/${first.link.id}`))).status).toBe(404);
  });

  it('deleting the document ends the link and restoring never revives it', async () => {
    const docId = await createDoc();
    const { url } = await createLink(bob, docId);
    await csrf(bob.delete(`/api/v1/documents/${docId}`));
    expect((await pub('content', tokenOf(url))).status).toBe(410);
    await csrf(bob.post(`/api/v1/documents/${docId}/restore`));
    expect((await pub('content', tokenOf(url))).status).toBe(410);
    expect(((await bob.get(`/api/v1/documents/${docId}/links`)).body.data as unknown[]).length).toBe(0);
    const fresh = await createLink(bob, docId);
    expect((await pub('content', tokenOf(fresh.url))).status).toBe(200);
  });

  it('is bound to the version current at creation', async () => {
    const docId = await createDoc('original bytes');
    const { url } = await createLink(bob, docId);
    expect((await upload(bob, `/api/v1/documents/${docId}/versions`, 'v2.txt', 'newer bytes')).status).toBe(201);
    expect((await pub('content', tokenOf(url))).text).toBe('original bytes');
  });

  it('builds URLs from APP_ORIGIN despite forged Host/forwarded headers; forged Origin is refused', async () => {
    const docId = await createDoc();
    const forgedHost = await csrf(bob.post(`/api/v1/documents/${docId}/links`))
      .set('Host', 'evil.example')
      .set('X-Forwarded-Host', 'evil.example')
      .set('X-Forwarded-Proto', 'https')
      .send({ minutes: 15 });
    expect(forgedHost.status).toBe(201);
    expect(forgedHost.body.data.url.startsWith(`${TEST_ORIGIN}/share#`)).toBe(true);
    const forgedOrigin = await bob.post(`/api/v1/documents/${docId}/links`).set('Origin', 'https://evil.example').set('X-CSRF-Protection', '1').send({ minutes: 15 });
    expect(forgedOrigin.status).toBe(403);
  });

  it('never stores, lists or logs the token; public endpoints give no workspace authority', async () => {
    const docId = await createDoc();
    const { url } = await createLink(bob, docId);
    const token = tokenOf(url);
    const stored = JSON.stringify(await ctx.database.documents.findOne({ _id: docId }));
    expect(stored.includes(token)).toBe(false);
    const listed = JSON.stringify((await bob.get(`/api/v1/documents/${docId}/links`)).body);
    expect(listed.includes(token)).toBe(false);
    expect(listed.includes('tokenHash')).toBe(false);
    await pub('resolve', token);
    expect(events.some((event) => event.includes(token))).toBe(false);
    const resolved = JSON.stringify((await pub('resolve', token)).body);
    for (const field of ['ownerId', 'versions', 'userGrants', 'links', 'storageKey']) expect(resolved.includes(field)).toBe(false);
    // The anonymous caller has no session: workspace routes stay closed.
    expect((await request(ctx.app).get('/api/v1/documents')).status).toBe(401);
    expect((await request(ctx.app).get(`/api/v1/documents/${docId}`)).status).toBe(401);
  });
});
