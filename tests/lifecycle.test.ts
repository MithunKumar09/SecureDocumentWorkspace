import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { acquireOwnership } from '../server/src/lifecycle.js';
import type { UploadHooks } from '../server/src/services/documents.js';
import { createTestContext, csrf, download, loginAgent, upload, userId, type TestContext } from './helpers.js';

// Phase 3: sharing, groups, roles, trash, restore, purge, recovery and exclusive ownership.

type Agent = ReturnType<typeof request.agent>;
const DAY = 24 * 60 * 60 * 1000;
const hooks: UploadHooks = {};
let ctx: TestContext;
let alice: Agent;
let bob: Agent;
let charlie: Agent;
let david: Agent;
const ids = {} as Record<'alice' | 'bob' | 'charlie' | 'david', string>;

async function createDoc(agent: Agent, name = `doc-${randomUUID()}.txt`, body = 'content') {
  const response = await upload(agent, '/api/v1/documents', name, body);
  expect(response.status).toBe(201);
  return { id: response.body.data.document.id as string, v1: response.body.data.version.id as string };
}

const grant = (agent: Agent, docId: string, kind: string, target: string, level: string) =>
  csrf(agent.put(`/api/v1/documents/${docId}/grants/${kind}/${target}`)).send({ level });

async function listIds(agent: Agent, query = '') {
  const response = await agent.get(`/api/v1/documents?limit=100${query}`);
  expect(response.status).toBe(200);
  return response.body.data as { id: string; state: string; [key: string]: unknown }[];
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

beforeAll(async () => {
  ctx = await createTestContext({ hooks });
  alice = await loginAgent(ctx.app, 'alice');
  bob = await loginAgent(ctx.app, 'bob');
  charlie = await loginAgent(ctx.app, 'charlie');
  david = await loginAgent(ctx.app, 'david');
  for (const name of ['alice', 'bob', 'charlie', 'david'] as const) ids[name] = await userId(ctx.database, name);
});

afterAll(async () => {
  await ctx?.close();
});

describe('sharing API', () => {
  it('owner grants view, recipient sees it, revocation hides it again (404)', async () => {
    const doc = await createDoc(bob);
    expect((await charlie.get(`/api/v1/documents/${doc.id}`)).status).toBe(404);
    expect((await grant(bob, doc.id, 'user', ids.charlie, 'view')).status).toBe(200);
    expect((await charlie.get(`/api/v1/documents/${doc.id}`)).status).toBe(200);
    expect((await upload(charlie, `/api/v1/documents/${doc.id}/versions`, 'x.txt', 'x')).status).toBe(403);
    const grants = await bob.get(`/api/v1/documents/${doc.id}/grants`);
    expect(grants.body.data).toMatchObject([{ kind: 'user', targetId: ids.charlie, level: 'view', name: 'Charlie' }]);
    expect((await csrf(bob.delete(`/api/v1/documents/${doc.id}/grants/user/${ids.charlie}`))).status).toBe(204);
    expect((await charlie.get(`/api/v1/documents/${doc.id}`)).status).toBe(404);
  });

  it('editors cannot grant edit; admins can; viewers never receive direct edit', async () => {
    const doc = await createDoc(bob);
    const escalation = await grant(bob, doc.id, 'user', ids.charlie, 'edit');
    expect(escalation.status).toBe(403);
    expect((await grant(alice, doc.id, 'user', ids.charlie, 'edit')).status).toBe(200);
    expect((await upload(charlie, `/api/v1/documents/${doc.id}/versions`, 'c.txt', 'by charlie')).status).toBe(201);
    const viewerEdit = await grant(alice, doc.id, 'user', ids.david, 'edit');
    expect(viewerEdit.status).toBe(400);
    expect(viewerEdit.body.error.code).toBe('VIEWER_EDIT_GRANT');
  });

  it('shared editors, viewers and strangers cannot manage sharing; hidden documents stay 404', async () => {
    const doc = await createDoc(bob);
    await grant(alice, doc.id, 'user', ids.charlie, 'edit');
    await grant(bob, doc.id, 'user', ids.david, 'view');
    expect((await grant(charlie, doc.id, 'user', ids.alice, 'view')).status).toBe(403);
    expect((await grant(david, doc.id, 'user', ids.charlie, 'view')).status).toBe(403);
    expect((await charlie.get(`/api/v1/documents/${doc.id}/grants`)).status).toBe(403);
    const hidden = await createDoc(bob);
    expect((await grant(charlie, hidden.id, 'user', ids.charlie, 'view')).status).toBe(404);
    expect((await grant(charlie, randomUUID(), 'user', ids.charlie, 'view')).status).toBe(404);
    expect((await david.get('/api/v1/share-targets')).status).toBe(403);
    const targets = await bob.get('/api/v1/share-targets');
    expect(targets.body.data.users[0]).not.toHaveProperty('passwordHash');
  });
});

describe('groups and administration', () => {
  it('group grants combine with direct grants (max) and membership removal is immediate', async () => {
    const created = await csrf(alice.post('/api/v1/admin/groups')).send({ name: `Team ${randomUUID()}` });
    expect(created.status).toBe(201);
    const groupId = created.body.data.id as string;
    const doc = await createDoc(bob);
    await grant(bob, doc.id, 'user', ids.charlie, 'view');
    expect((await grant(alice, doc.id, 'group', groupId, 'edit')).status).toBe(200);
    expect((await csrf(alice.put(`/api/v1/admin/groups/${groupId}/members/${ids.charlie}`))).status).toBe(200);
    expect((await upload(charlie, `/api/v1/documents/${doc.id}/versions`, 'g.txt', 'via group')).status).toBe(201);
    expect((await csrf(alice.delete(`/api/v1/admin/groups/${groupId}/members/${ids.charlie}`))).status).toBe(200);
    expect((await upload(charlie, `/api/v1/documents/${doc.id}/versions`, 'g2.txt', 'no group')).status).toBe(403);
    expect((await charlie.get(`/api/v1/documents/${doc.id}`)).status).toBe(200); // independent direct grant survives
    // Viewer in an edit group stays read-only.
    await csrf(alice.put(`/api/v1/admin/groups/${groupId}/members/${ids.david}`));
    expect((await david.get(`/api/v1/documents/${doc.id}`)).status).toBe(200);
    expect((await upload(david, `/api/v1/documents/${doc.id}/versions`, 'd.txt', 'x')).status).toBe(403);
  });

  it('only admins administer; duplicate group names are rejected', async () => {
    for (const agent of [bob, david]) {
      expect((await agent.get('/api/v1/admin/users')).status).toBe(403);
      expect((await csrf(agent.post('/api/v1/admin/groups')).send({ name: 'x' })).status).toBe(403);
      expect((await csrf(agent.patch(`/api/v1/admin/users/${ids.bob}/role`)).send({ role: 'admin' })).status).toBe(403);
    }
    const name = `Dup ${randomUUID()}`;
    expect((await csrf(alice.post('/api/v1/admin/groups')).send({ name })).status).toBe(201);
    expect((await csrf(alice.post('/api/v1/admin/groups')).send({ name: name.toUpperCase() })).status).toBe(409);
  });

  it('role changes apply to existing sessions on the next action (down and up)', async () => {
    const doc = await createDoc(charlie);
    expect((await csrf(alice.patch(`/api/v1/admin/users/${ids.charlie}/role`)).send({ role: 'viewer' })).status).toBe(200);
    expect((await upload(charlie, `/api/v1/documents/${doc.id}/versions`, 'v.txt', 'x')).status).toBe(403);
    expect((await charlie.get(`/api/v1/documents/${doc.id}`)).status).toBe(200); // demoted owner keeps read access
    expect((await csrf(alice.patch(`/api/v1/admin/users/${ids.charlie}/role`)).send({ role: 'editor' })).status).toBe(200);
    expect((await upload(charlie, `/api/v1/documents/${doc.id}/versions`, 'v.txt', 'x')).status).toBe(201);
  });

  it('rejects self-demotion; reciprocal demotions leave an admin; a queued former admin is denied', async () => {
    const self = await csrf(alice.patch(`/api/v1/admin/users/${ids.alice}/role`)).send({ role: 'editor' });
    expect(self.status).toBe(409);
    expect(self.body.error.code).toBe('SELF_DEMOTION');
    await csrf(alice.patch(`/api/v1/admin/users/${ids.bob}/role`)).send({ role: 'admin' });
    const [a, b] = await Promise.all([
      csrf(alice.patch(`/api/v1/admin/users/${ids.bob}/role`)).send({ role: 'editor' }),
      csrf(bob.patch(`/api/v1/admin/users/${ids.alice}/role`)).send({ role: 'editor' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 403]);
    expect(await ctx.database.users.countDocuments({ role: 'admin' })).toBe(1);
    // Restore: whoever is still admin re-promotes the other, then bob returns to editor.
    const admin = (await ctx.database.users.findOne({ role: 'admin' }))!.username === 'alice' ? alice : bob;
    await csrf(admin.patch(`/api/v1/admin/users/${ids.alice}/role`)).send({ role: 'admin' });
    await csrf(alice.patch(`/api/v1/admin/users/${ids.bob}/role`)).send({ role: 'editor' });
    expect((await ctx.database.users.findOne({ username: 'alice' }))!.role).toBe('admin');
    expect((await ctx.database.users.findOne({ username: 'bob' }))!.role).toBe('editor');
  });
});

describe('trash, restore and purge', () => {
  it('soft delete shows a minimal tombstone to recipients, no content, and no type inference', async () => {
    const doc = await createDoc(bob, 'report.csv', 'a,b\n1,2\n');
    await grant(bob, doc.id, 'user', ids.david, 'view');
    expect((await csrf(david.delete(`/api/v1/documents/${doc.id}`))).status).toBe(403);
    expect((await csrf(bob.delete(`/api/v1/documents/${doc.id}`))).status).toBe(204);
    const tombstone = (await listIds(david)).find((item) => item.id === doc.id)!;
    expect(Object.keys(tombstone).sort()).toEqual(['deletedAt', 'deletedBy', 'filename', 'id', 'state']);
    expect(tombstone).toMatchObject({ state: 'deleted', filename: 'report.csv', deletedBy: { displayName: 'Bob' } });
    expect((await listIds(david, '&type=csv')).some((item) => item.id === doc.id)).toBe(false);
    expect((await david.get(`/api/v1/documents/${doc.id}`)).status).toBe(404);
    expect((await download(david, `/api/v1/documents/${doc.id}/versions/${doc.v1}/download`)).status).toBe(404);
    expect((await listIds(charlie)).some((item) => item.id === doc.id)).toBe(false);
    // Owner and admin can read trashed content and see it in the trash scope.
    expect((await download(bob, `/api/v1/documents/${doc.id}/versions/${doc.v1}/download`)).body.toString()).toBe('a,b\n1,2\n');
    expect((await listIds(alice, '&scope=trash')).some((item) => item.id === doc.id)).toBe(true);
    expect((await listIds(david, '&scope=trash')).some((item) => item.id === doc.id)).toBe(false);
    expect((await upload(bob, `/api/v1/documents/${doc.id}/versions`, 'n.csv', 'a\n1\n')).status).toBe(404);
  });

  it('restore brings back versions and grants exactly and increments generations', async () => {
    const doc = await createDoc(bob);
    await upload(bob, `/api/v1/documents/${doc.id}/versions`, 'v2.txt', 'second');
    await grant(bob, doc.id, 'user', ids.charlie, 'view');
    const before = (await ctx.database.documents.findOne({ _id: doc.id }))!;
    await csrf(bob.delete(`/api/v1/documents/${doc.id}`));
    expect((await csrf(charlie.post(`/api/v1/documents/${doc.id}/restore`))).status).toBe(404);
    expect((await csrf(bob.post(`/api/v1/documents/${doc.id}/restore`))).status).toBe(200);
    const after = (await ctx.database.documents.findOne({ _id: doc.id }))!;
    expect(after.versions).toEqual(before.versions);
    expect(after.userGrants).toEqual(before.userGrants);
    expect(after.lifecycleGeneration).toBe(before.lifecycleGeneration + 1);
    expect(after.linkGeneration).toBe(before.linkGeneration + 1);
    expect(after.state).toBe('active');
    expect((await charlie.get(`/api/v1/documents/${doc.id}`)).status).toBe(200);
  });

  it('enforces the seven-day boundary and automatic purge removes metadata and files', async () => {
    const doc = await createDoc(bob);
    const key = (await ctx.database.documents.findOne({ _id: doc.id }))!.versions[0]!.storageKey;
    await csrf(bob.delete(`/api/v1/documents/${doc.id}`));
    ctx.clock.advance(7 * DAY - 1);
    bob = await loginAgent(ctx.app, 'bob'); // sessions also have a seven-day lifetime
    expect((await bob.get(`/api/v1/documents/${doc.id}`)).status).toBe(200);
    ctx.clock.advance(1);
    expect((await bob.get(`/api/v1/documents/${doc.id}`)).status).toBe(404);
    alice = await loginAgent(ctx.app, 'alice');
    charlie = await loginAgent(ctx.app, 'charlie');
    david = await loginAgent(ctx.app, 'david');
    expect((await csrf(bob.post(`/api/v1/documents/${doc.id}/restore`))).status).toBe(404);
    await ctx.created.documents.runPurgeCycle();
    expect(await ctx.database.documents.findOne({ _id: doc.id })).toBeNull();
    expect(await ctx.store.list()).not.toContain(key);
  });

  it('permanent delete removes files; restore versus purge has exactly one winner', async () => {
    const doc = await createDoc(bob);
    await csrf(bob.delete(`/api/v1/documents/${doc.id}`));
    expect((await csrf(david.delete(`/api/v1/documents/${doc.id}/permanent`))).status).toBe(404);
    const [restored, purged] = await Promise.all([
      csrf(bob.post(`/api/v1/documents/${doc.id}/restore`)),
      csrf(alice.delete(`/api/v1/documents/${doc.id}/permanent`)),
    ]);
    const exists = await ctx.database.documents.findOne({ _id: doc.id });
    if (restored.status === 200) {
      expect(exists?.state).toBe('active');
      expect([404, 409]).toContain(purged.status);
    } else {
      expect(purged.status).toBe(204);
      expect(exists).toBeNull();
    }
  });

  it('a partial purge (unlink failure) is retained and resumes safely', async () => {
    const doc = await createDoc(bob);
    await csrf(bob.delete(`/api/v1/documents/${doc.id}`));
    const original = ctx.store.remove;
    let failed = false;
    ctx.store.remove = async (key) => {
      if (!failed) {
        failed = true;
        throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      }
      return original(key);
    };
    try {
      expect((await csrf(bob.delete(`/api/v1/documents/${doc.id}/permanent`))).status).toBe(202);
      expect((await ctx.database.documents.findOne({ _id: doc.id }))?.state).toBe('purging');
      expect((await bob.get(`/api/v1/documents/${doc.id}`)).status).toBe(404);
      await ctx.created.documents.runPurgeCycle();
      expect(await ctx.database.documents.findOne({ _id: doc.id })).toBeNull();
    } finally {
      ctx.store.remove = original;
    }
  });

  it('upload started before deletion cannot publish after delete + restore (generation)', async () => {
    const doc = await createDoc(bob);
    const paused = deferred();
    const resume = deferred();
    hooks.afterReady = async () => {
      paused.resolve();
      await resume.promise;
    };
    const pending = upload(bob, `/api/v1/documents/${doc.id}/versions`, 'old.txt', 'pre-delete').then((r) => r);
    await paused.promise;
    delete hooks.afterReady;
    await csrf(bob.delete(`/api/v1/documents/${doc.id}`));
    await csrf(bob.post(`/api/v1/documents/${doc.id}/restore`));
    resume.resolve();
    expect((await pending).status).toBe(409);
    const after = (await ctx.database.documents.findOne({ _id: doc.id }))!;
    expect(after.versions).toHaveLength(1);
    expect(after.pendingUploads).toEqual([]);
    expect((await upload(bob, `/api/v1/documents/${doc.id}/versions`, 'new.txt', 'post-restore')).status).toBe(201);
  });

  it('purge waits for a registered writer, then completes with no late file', async () => {
    const doc = await createDoc(bob);
    const atCreate = deferred();
    const resume = deferred();
    hooks.beforeFileCreate = async () => {
      atCreate.resolve();
      await resume.promise;
    };
    const pending = upload(bob, `/api/v1/documents/${doc.id}/versions`, 'w.txt', 'writer bytes').then((r) => r);
    await atCreate.promise;
    delete hooks.beforeFileCreate;
    await csrf(bob.delete(`/api/v1/documents/${doc.id}`));
    expect((await csrf(bob.delete(`/api/v1/documents/${doc.id}/permanent`))).status).toBe(202);
    const held = (await ctx.database.documents.findOne({ _id: doc.id }))!;
    expect(held.pendingUploads[0]?.writerId).toMatch(/:/); // writer ownership preserved
    resume.resolve();
    expect((await pending).status).toBe(409);
    await ctx.created.documents.runPurgeCycle();
    expect(await ctx.database.documents.findOne({ _id: doc.id })).toBeNull();
    const keys = (await ctx.database.documents.find().toArray()).flatMap((d) => d.versions.map((v) => v.storageKey)).sort();
    expect(await ctx.store.list()).toEqual(keys);
  });
});

describe('exclusive ownership and recovery', () => {
  it('a second owner is refused before recovery; release allows reacquisition', async () => {
    const first = await acquireOwnership(ctx.uploadRoot, 'sdw_lock_test');
    await expect(acquireOwnership(ctx.uploadRoot, 'sdw_lock_test')).rejects.toThrow(/already owns/);
    expect(first.held).toBe(true);
    await first.release();
    const again = await acquireOwnership(ctx.uploadRoot, 'sdw_lock_test');
    await again.release();
  });

  it('refuses a second owner sharing only the database or only the storage root, without leaving a partial claim', async () => {
    const otherRoot = `${ctx.uploadRoot}-other`;
    const first = await acquireOwnership(ctx.uploadRoot, 'sdw_scope_test');
    await expect(acquireOwnership(otherRoot, 'sdw_scope_test')).rejects.toThrow(/owns this database/);
    await expect(acquireOwnership(ctx.uploadRoot, 'sdw_scope_other_db')).rejects.toThrow(/owns this storage root/);
    // The refused attempt above must have released its database lock: that database is free.
    const unrelated = await acquireOwnership(otherRoot, 'sdw_scope_other_db');
    await unrelated.release();
    await first.release();
    expect(first.held).toBe(false);
    const afterRelease = await acquireOwnership(otherRoot, 'sdw_scope_test');
    await afterRelease.release();
  });

  it('startup recovery cancels abandoned reservations and claimants and removes their bytes', async () => {
    const doc = await createDoc(bob);
    const keyA = randomUUID();
    const keyB = randomUUID();
    await ctx.store.write(keyA, Buffer.from('abandoned writer'));
    await ctx.store.write(keyB, Buffer.from('abandoned claimant'));
    const now = ctx.clock.now();
    await ctx.database.documents.updateOne(
      { _id: doc.id },
      {
        $push: {
          pendingUploads: {
            $each: [
              { id: randomUUID(), storageKey: keyA, uploadedById: ids.bob, createdAt: now, lifecycleGeneration: 0, state: 'writing', writerId: 'dead:1' },
              { id: randomUUID(), storageKey: keyB, uploadedById: ids.bob, createdAt: now, lifecycleGeneration: 0, state: 'cleanupPending', writerId: 'dead:2' },
            ],
          },
        },
        $inc: { revision: 1 },
      },
    );
    await ctx.created.documents.recover();
    expect((await ctx.database.documents.findOne({ _id: doc.id }))!.pendingUploads).toEqual([]);
    const files = await ctx.store.list();
    expect(files).not.toContain(keyA);
    expect(files).not.toContain(keyB);
  });

  it('readiness reports ownership when configured', async () => {
    const ownership = await acquireOwnership(ctx.uploadRoot, 'sdw_ready_test');
    const second = await createTestContext({ resetDatabase: false, ownership });
    try {
      const ready = await request(second.app).get('/api/v1/health/ready');
      expect(ready.body.data.ownershipHeld).toBe(true);
      await ownership.release();
      const lost = await request(second.app).get('/api/v1/health/ready');
      expect(lost.status).toBe(503);
    } finally {
      await second.close();
    }
  });
});
