import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Router } from 'express';
import type { GrantLevel } from '../server/src/models.js';
import { createTestContext, csrf, download, loginAgent, pdfBytes, upload, userId, type TestContext } from './helpers.js';

// Integration authorization matrix for every Phase 2 action, against real MongoDB.
// Sharing and group APIs arrive in Phase 3, so grants and memberships are fixture state
// written directly to the database; every decision below is still made by the routes.

type Agent = ReturnType<typeof request.agent>;
type User = 'alice' | 'bob' | 'charlie' | 'david';
type DocKey = 'bobPrivate' | 'bobSharedEdit' | 'bobSharedView' | 'bobGroup' | 'charliePrivate' | 'alicePrivate';

let ctx: TestContext;
const agents = {} as Record<User, Agent>;
const ids = {} as Record<DocKey, { id: string; v1: string; ext: 'txt' | 'csv' | 'pdf' }>;
let groupId: string;

const FILES: Record<DocKey, [User, string, string | Buffer]> = {
  bobPrivate: ['bob', 'bob-private.txt', 'bob private notes'],
  bobSharedEdit: ['bob', 'bob-shared-edit.csv', 'a,b\n1,2\n'],
  bobSharedView: ['bob', 'bob-shared-view.txt', 'bob shared view'],
  bobGroup: ['bob', 'bob-group.pdf', pdfBytes('group')],
  charliePrivate: ['charlie', 'charlie-private.txt', 'charlie private'],
  alicePrivate: ['alice', 'alice-private.txt', 'alice private'],
};

const VISIBLE: Record<User, DocKey[]> = {
  alice: ['bobPrivate', 'bobSharedEdit', 'bobSharedView', 'bobGroup', 'charliePrivate', 'alicePrivate'],
  bob: ['bobPrivate', 'bobSharedEdit', 'bobSharedView', 'bobGroup'],
  charlie: ['charliePrivate', 'bobSharedEdit', 'bobSharedView', 'bobGroup'],
  david: ['bobSharedView', 'bobGroup'],
};

// Expected status for appending a version: 201 allowed, 403 visible but forbidden, 404 invisible.
const APPEND: Record<User, Record<DocKey, number>> = {
  alice: { bobPrivate: 201, bobSharedEdit: 201, bobSharedView: 201, bobGroup: 201, charliePrivate: 201, alicePrivate: 201 },
  bob: { bobPrivate: 201, bobSharedEdit: 201, bobSharedView: 201, bobGroup: 201, charliePrivate: 404, alicePrivate: 404 },
  charlie: { bobPrivate: 404, bobSharedEdit: 201, bobSharedView: 403, bobGroup: 403, charliePrivate: 201, alicePrivate: 404 },
  david: { bobPrivate: 404, bobSharedEdit: 404, bobSharedView: 403, bobGroup: 403, charliePrivate: 404, alicePrivate: 404 },
};

const USERS: User[] = ['alice', 'bob', 'charlie', 'david'];
const DOCS = Object.keys(FILES) as DocKey[];

function contentFor(key: DocKey, marker: string): string | Buffer {
  return ids[key].ext === 'pdf' ? pdfBytes(marker) : ids[key].ext === 'csv' ? `x,y\n${marker},1\n` : `version ${marker}`;
}

async function grantUser(key: DocKey, username: User, level: GrantLevel) {
  await ctx.database.documents.updateOne(
    { _id: ids[key].id },
    { $push: { userGrants: { targetId: await userId(ctx.database, username), level, grantedBy: 'fixture', grantedAt: new Date() } } },
  );
}

beforeAll(async () => {
  ctx = await createTestContext();
  for (const user of USERS) agents[user] = await loginAgent(ctx.app, user);
  for (const key of DOCS) {
    const [owner, name, content] = FILES[key];
    const response = await upload(agents[owner], '/api/v1/documents', name, content);
    expect(response.status).toBe(201);
    ids[key] = { id: response.body.data.document.id, v1: response.body.data.version.id, ext: name.split('.').pop() as 'txt' };
  }
  await grantUser('bobSharedEdit', 'charlie', 'edit');
  await grantUser('bobSharedView', 'charlie', 'view');
  await grantUser('bobSharedView', 'david', 'view');
  groupId = randomUUID();
  const now = new Date();
  await ctx.database.groups.insertOne({
    _id: groupId,
    name: 'Reviewers',
    nameNormalized: 'reviewers',
    memberIds: [await userId(ctx.database, 'charlie'), await userId(ctx.database, 'david')],
    createdAt: now,
    updatedAt: now,
  });
  await ctx.database.documents.updateOne(
    { _id: ids.bobGroup.id },
    { $push: { groupGrants: { targetId: groupId, level: 'view', grantedBy: 'fixture', grantedAt: now } } },
  );
});

afterAll(async () => {
  await ctx?.close();
});

describe('route inventory: no business route can skip authentication', () => {
  function collect(router: Router, out: string[] = [], skip?: Router): string[] {
    for (const layer of (router as unknown as { stack: { route?: { path: string; methods: Record<string, boolean> }; handle: Router & { stack?: unknown } }[] }).stack) {
      if (layer.route) {
        for (const method of Object.keys(layer.route.methods)) out.push(`${method.toUpperCase()} ${layer.route.path}`);
      } else if (layer.handle !== skip && Array.isArray((layer.handle as { stack?: unknown }).stack)) {
        collect(layer.handle, out, skip);
      }
    }
    return out;
  }

  const PROTECTED = [
    'GET /auth/me',
    'GET /documents',
    'POST /documents',
    'GET /documents/:id',
    'GET /documents/:id/versions',
    'POST /documents/:id/versions',
    'GET /documents/:id/versions/:vid/download',
    'DELETE /documents/:id',
    'POST /documents/:id/restore',
    'DELETE /documents/:id/permanent',
    'GET /share-targets',
    'GET /documents/:id/grants',
    'PUT /documents/:id/grants/:kind/:targetId',
    'DELETE /documents/:id/grants/:kind/:targetId',
    'GET /admin/users',
    'PATCH /admin/users/:id/role',
    'GET /admin/groups',
    'POST /admin/groups',
    'PUT /admin/groups/:id/members/:userId',
    'DELETE /admin/groups/:id/members/:userId',
    'GET /documents/:id/links',
    'POST /documents/:id/links',
    'DELETE /documents/:id/links/:linkId',
  ];

  it('public routes are exactly the explicit allowlist', () => {
    const publicRoutes = collect(ctx.created.routers.api, [], ctx.created.routers.protected).sort();
    expect(publicRoutes).toEqual(['GET /health/live', 'GET /health/ready', 'POST /auth/login', 'POST /auth/logout', 'POST /public/resolve', 'POST /public/content'].sort());
  });

  it('every protected route is inventoried and rejects anonymous requests with 401', async () => {
    expect(collect(ctx.created.routers.protected).sort()).toEqual([...PROTECTED].sort());
    for (const route of PROTECTED) {
      const [method, template] = route.split(' ') as [string, string];
      const url = `/api/v1${template.replace(':id', ids.bobPrivate.id).replace(':vid', ids.bobPrivate.v1)}`;
      const test = method === 'GET' ? request(ctx.app).get(url) : method !== 'POST' ? csrf(request(ctx.app)[method.toLowerCase() as 'put' | 'patch' | 'delete'](url)).send({}) : csrf(request(ctx.app).post(url)).set('Content-Type', 'application/octet-stream').set('X-File-Name', 'a.txt').send(Buffer.from('x'));
      const response = await test;
      expect(response.status, route).toBe(401);
    }
  });
});

describe('visibility in lists, counts and search', () => {
  it.each(USERS)('%s lists exactly the documents they may see, with a matching count', async (user) => {
    const response = await agents[user].get('/api/v1/documents?limit=100');
    expect(response.status).toBe(200);
    const listed = (response.body.data as { id: string }[]).map((item) => item.id).sort();
    expect(listed).toEqual(VISIBLE[user].map((key) => ids[key].id).sort());
    expect(response.body.pagination.total).toBe(VISIBLE[user].length);
  });

  it('search never reveals a hidden filename, and type filters respect visibility', async () => {
    const hidden = await agents.charlie.get('/api/v1/documents?q=bob-private');
    expect(hidden.body.data).toEqual([]);
    expect(hidden.body.pagination.total).toBe(0);
    const own = await agents.bob.get('/api/v1/documents?q=BOB-PRIVATE');
    expect(own.body.pagination.total).toBe(1);
    const regexLike = await agents.alice.get(`/api/v1/documents?q=${encodeURIComponent('.*')}`);
    expect(regexLike.body.pagination.total).toBe(0);
    expect((await agents.david.get('/api/v1/documents?type=pdf')).body.pagination.total).toBe(1);
    expect((await agents.david.get('/api/v1/documents?type=csv')).body.pagination.total).toBe(0);
    expect((await agents.alice.get('/api/v1/documents?type=txt')).body.pagination.total).toBe(4);
  });

  it('paginates with a stable total and validates query parameters', async () => {
    const first = await agents.alice.get('/api/v1/documents?limit=2&page=1');
    expect(first.body.data).toHaveLength(2);
    expect(first.body.pagination).toEqual({ page: 1, limit: 2, total: 6 });
    const beyond = await agents.alice.get('/api/v1/documents?limit=2&page=4');
    expect(beyond.body.data).toEqual([]);
    expect(beyond.body.pagination.total).toBe(6);
    for (const query of ['limit=101', 'page=0', 'type=exe', 'unknown=1', 'q=a&q=b', `q=${'x'.repeat(101)}`]) {
      expect((await agents.alice.get(`/api/v1/documents?${query}`)).status, query).toBe(400);
    }
  });

  it('list items expose role-appropriate capabilities', async () => {
    const david = await agents.david.get('/api/v1/documents');
    for (const item of david.body.data as { capabilities: Record<string, boolean> }[]) {
      expect(item.capabilities.download).toBe(true);
      expect(Object.entries(item.capabilities).filter(([key, value]) => key !== 'download' && key !== 'readVersions' && value)).toEqual([]);
    }
  });
});

describe('direct requests: every role against every document', () => {
  for (const user of USERS) {
    for (const key of DOCS) {
      it(`${user} â†’ ${key}: metadata, history, current and earlier downloads`, async () => {
        const visible = VISIBLE[user].includes(key);
        const base = `/api/v1/documents/${ids[key].id}`;
        const meta = await agents[user].get(base);
        const history = await agents[user].get(`${base}/versions`);
        const current = await download(agents[user], `${base}/versions/${meta.body.data?.latestVersion.id ?? ids[key].v1}/download`);
        const earlier = await download(agents[user], `${base}/versions/${ids[key].v1}/download`);
        for (const response of [meta, history, current, earlier]) expect(response.status).toBe(visible ? 200 : 404);
        if (!visible) expect(meta.body.error.code).toBe('DOCUMENT_NOT_FOUND');
      });
    }
  }
});

describe('mutations: create and append', () => {
  it('viewers cannot create documents; admins and editors can', async () => {
    const denied = await upload(agents.david, '/api/v1/documents', 'david.txt', 'nope');
    expect(denied.status).toBe(403);
    expect(await ctx.database.documents.countDocuments({ filename: 'david.txt' })).toBe(0);
    expect((await ctx.store.list()).length).toBe(DOCS.length);
  });

  for (const user of USERS) {
    it(`${user} appends versions only where the role and grants allow`, async () => {
      for (const key of DOCS) {
        const response = await upload(agents[user], `/api/v1/documents/${ids[key].id}/versions`, `${key}-by-${user}.${ids[key].ext}`, contentFor(key, `${user}-${key}`));
        expect(response.status, `${user} append ${key}`).toBe(APPEND[user][key]);
        if (response.status === 404) expect(response.body.error.code).toBe('DOCUMENT_NOT_FOUND');
      }
    });
  }

  it('denied appends leave no files or reservations behind', async () => {
    const documents = await ctx.database.documents.find().toArray();
    const versionCount = documents.reduce((sum, document) => sum + document.versions.length, 0);
    expect(documents.every((document) => document.pendingUploads.length === 0)).toBe(true);
    expect((await ctx.store.list()).length).toBe(versionCount);
  });
});

describe('guessed identifiers and mismatched parents', () => {
  it('unknown, malformed and inaccessible IDs share one 404 body', async () => {
    const inaccessible = await agents.charlie.get(`/api/v1/documents/${ids.bobPrivate.id}`);
    const unknown = await agents.charlie.get(`/api/v1/documents/${randomUUID()}`);
    const malformed = await agents.charlie.get('/api/v1/documents/not-a-uuid');
    const encoded = await agents.charlie.get('/api/v1/documents/%2e%2e%2f%2e%2e');
    const strip = (body: { error: Record<string, string> }) => ({ ...body.error, requestId: '' });
    for (const response of [inaccessible, unknown, malformed]) expect(response.status).toBe(404);
    expect(strip(unknown.body)).toEqual(strip(inaccessible.body));
    expect(strip(malformed.body)).toEqual(strip(inaccessible.body));
    expect(encoded.status).toBe(404);
  });

  it('a version ID from another document is not reachable through a visible parent', async () => {
    const crossed = await download(agents.charlie, `/api/v1/documents/${ids.charliePrivate.id}/versions/${ids.bobPrivate.v1}/download`);
    expect(crossed.status).toBe(404);
    expect(JSON.parse(crossed.body.toString()).error.code).toBe('VERSION_NOT_FOUND');
    const hiddenParent = await download(agents.charlie, `/api/v1/documents/${ids.bobPrivate.id}/versions/${ids.bobPrivate.v1}/download`);
    expect(JSON.parse(hiddenParent.body.toString()).error.code).toBe('DOCUMENT_NOT_FOUND');
  });

  it('appending to a guessed ID is indistinguishable from appending to a hidden one', async () => {
    const hidden = await upload(agents.david, `/api/v1/documents/${ids.alicePrivate.id}/versions`, 'x.txt', 'x');
    const guessed = await upload(agents.david, `/api/v1/documents/${randomUUID()}/versions`, 'x.txt', 'x');
    expect(hidden.status).toBe(404);
    expect(guessed.status).toBe(404);
    expect(hidden.body.error.code).toBe(guessed.body.error.code);
  });
});

describe('live identity: role and group changes apply on the next request', () => {
  it('removing a group member removes group-derived access immediately', async () => {
    const before = await agents.david.get(`/api/v1/documents/${ids.bobGroup.id}`);
    expect(before.status).toBe(200);
    const davidId = await userId(ctx.database, 'david');
    await ctx.database.groups.updateOne({ _id: groupId }, { $pull: { memberIds: davidId } });
    expect((await agents.david.get(`/api/v1/documents/${ids.bobGroup.id}`)).status).toBe(404);
    const list = await agents.david.get('/api/v1/documents');
    expect((list.body.data as { id: string }[]).map((item) => item.id)).not.toContain(ids.bobGroup.id);
    await ctx.database.groups.updateOne({ _id: groupId }, { $push: { memberIds: davidId } });
  });

  it('demoting an editor removes append rights on the very next action, keeping read access', async () => {
    await ctx.database.users.updateOne({ username: 'charlie' }, { $set: { role: 'viewer' } });
    try {
      const append = await upload(agents.charlie, `/api/v1/documents/${ids.bobSharedEdit.id}/versions`, 'demoted.csv', 'a\n1\n');
      expect(append.status).toBe(403);
      const ownAppend = await upload(agents.charlie, `/api/v1/documents/${ids.charliePrivate.id}/versions`, 'own.txt', 'own');
      expect(ownAppend.status).toBe(403);
      expect((await agents.charlie.get(`/api/v1/documents/${ids.charliePrivate.id}`)).status).toBe(200);
      expect((await upload(agents.charlie, '/api/v1/documents', 'new.txt', 'new')).status).toBe(403);
    } finally {
      await ctx.database.users.updateOne({ username: 'charlie' }, { $set: { role: 'editor' } });
    }
  });
});
