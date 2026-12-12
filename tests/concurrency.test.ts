import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { MongoNetworkError } from 'mongodb';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { PendingUploadRecord } from '../server/src/models.js';
import type { UploadHooks } from '../server/src/services/documents.js';
import type { FileStore } from '../server/src/storage.js';
import { UploadSlots } from '../server/src/uploads.js';
import {
  TEST_ORIGIN,
  createTestContext,
  csrf,
  download,
  loginAgent,
  passwordFor,
  sessionCookie,
  sha256,
  upload,
  userId,
  type TestContext,
} from './helpers.js';

type Agent = ReturnType<typeof request.agent>;

const hooks: UploadHooks = {};
const storeControl = { writes: 0, failNext: false };
let ctx: TestContext;
let bob: Agent;
let charlie: Agent;
let documentId: string;
let v1Id: string;

function wrapStore(store: FileStore): FileStore {
  return {
    ...store,
    async write(key, data) {
      storeControl.writes += 1;
      if (storeControl.failNext) {
        storeControl.failNext = false;
        await store.write(key, data.subarray(0, 3)); // leave a partial file behind
        throw Object.assign(new Error('simulated disk full'), { code: 'ENOSPC' });
      }
      return store.write(key, data);
    },
  };
}

async function waitFor(condition: () => boolean | Promise<boolean>, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

async function currentDocument() {
  const document = await ctx.database.documents.findOne({ _id: documentId });
  if (!document) throw new Error('document missing');
  return document;
}

/** Every stored file is a published version and no reservation remains. */
async function expectConsistentStorage() {
  const documents = await ctx.database.documents.find().toArray();
  expect(documents.flatMap((document) => document.pendingUploads)).toEqual([]);
  const keys = documents.flatMap((document) => document.versions.map((version) => version.storageKey)).sort();
  expect(await ctx.store.list()).toEqual(keys);
  expect(ctx.created.slots.available).toBe(4);
}

beforeAll(async () => {
  ctx = await createTestContext({ hooks, wrapStore });
  bob = await loginAgent(ctx.app, 'bob');
  charlie = await loginAgent(ctx.app, 'charlie');
});

beforeEach(async () => {
  for (const key of Object.keys(hooks)) delete hooks[key as keyof UploadHooks];
  storeControl.failNext = false;
  // Bob creates version one; Charlie receives an edit grant (fixture for the Phase 3 sharing API).
  const created = await upload(bob, '/api/v1/documents', 'shared.txt', 'version one');
  expect(created.status).toBe(201);
  documentId = created.body.data.document.id;
  v1Id = created.body.data.version.id;
  await ctx.database.documents.updateOne(
    { _id: documentId },
    { $push: { userGrants: { targetId: await userId(ctx.database, 'charlie'), level: 'edit', grantedBy: 'fixture', grantedAt: new Date() } } },
  );
});

afterEach(async () => {
  for (const key of Object.keys(hooks)) delete hooks[key as keyof UploadHooks];
  await ctx.database.users.updateOne({ username: 'charlie' }, { $set: { role: 'editor' } });
});

afterAll(async () => {
  await ctx?.close();
});

describe('simultaneous version uploads (plan §17.3)', () => {
  it('two overlapping uploads observe one revision, exactly one conflicts and retries, both become versions 2 and 3', async () => {
    const ready = deferred();
    let readyCount = 0;
    hooks.afterReady = async () => {
      readyCount += 1;
      if (readyCount === 2) ready.resolve();
      await ready.promise; // barrier 1: all reservation, writer and readiness updates done
    };
    const observed: number[] = [];
    const attempts: number[] = [];
    const bothComputed = deferred();
    const releaseWrites = deferred();
    hooks.beforePublishWrite = async ({ attempt, observedRevision }) => {
      attempts.push(attempt);
      if (attempt > 0) return; // retries are not synchronized
      observed.push(observedRevision);
      if (observed.length === 2) bothComputed.resolve();
      await releaseWrites.promise; // barrier 2: immediately before the conditional writes
    };

    const bobBytes = 'bob concurrent bytes';
    const charlieBytes = 'charlie concurrent bytes';
    const bobUpload = upload(bob, `/api/v1/documents/${documentId}/versions`, 'bob.txt', bobBytes).then((r) => r);
    const charlieUpload = upload(charlie, `/api/v1/documents/${documentId}/versions`, 'charlie.txt', charlieBytes).then((r) => r);

    await bothComputed.promise;
    expect(observed[0]).toBe(observed[1]);
    releaseWrites.resolve();
    const [bobResponse, charlieResponse] = await Promise.all([bobUpload, charlieUpload]);

    expect(bobResponse.status).toBe(201);
    expect(charlieResponse.status).toBe(201);
    expect(attempts.filter((attempt) => attempt > 0)).toEqual([1]); // exactly one initial conflict
    const numbers = [bobResponse.body.data.version.number, charlieResponse.body.data.version.number].sort();
    expect(numbers).toEqual([2, 3]);

    const document = await currentDocument();
    expect(document.versions.map((version) => version.number)).toEqual([1, 2, 3]);
    expect(new Set(document.versions.map((version) => version.id)).size).toBe(3);
    expect(new Set(document.versions.map((version) => version.storageKey)).size).toBe(3);
    expect(document.latestVersionNumber).toBe(3);

    const expected = new Map([
      [v1Id, sha256('version one')],
      [bobResponse.body.data.version.id, sha256(bobBytes)],
      [charlieResponse.body.data.version.id, sha256(charlieBytes)],
    ]);
    for (const [versionId, hash] of expected) {
      const file = await download(bob, `/api/v1/documents/${documentId}/versions/${versionId}/download`);
      expect(sha256(file.body)).toBe(hash);
    }
    await expectConsistentStorage();
  });

  it('four contending uploads all publish with contiguous numbers', async () => {
    const gate = deferred();
    hooks.afterReady = () => gate.promise;
    const uploads = [bob, charlie, bob, charlie].map((agent, index) =>
      upload(agent, `/api/v1/documents/${documentId}/versions`, `n${index}.txt`, `content ${index}`).then((r) => r),
    );
    await waitFor(() => ctx.created.slots.available === 0);
    const rejected = await upload(bob, `/api/v1/documents/${documentId}/versions`, 'fifth.txt', 'fifth');
    expect(rejected.status).toBe(429);
    expect(rejected.body.error.code).toBe('UPLOAD_CAPACITY');
    gate.resolve();
    const responses = await Promise.all(uploads);
    expect(responses.map((response) => response.status)).toEqual([201, 201, 201, 201]);
    expect((await currentDocument()).versions.map((version) => version.number)).toEqual([1, 2, 3, 4, 5]);
    await expectConsistentStorage();
  });
});

describe('cancellation, writer ownership and cleanup', () => {
  it('cancellation before writer registration wins: no file can be created', async () => {
    const writesBefore = storeControl.writes;
    hooks.beforeRegister = ({ documentId: id }) => ctx.created.documents.cancelUnpublished(id);
    const response = await upload(bob, `/api/v1/documents/${documentId}/versions`, 'late.txt', 'never written');
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('UPLOAD_CANCELLED');
    expect(storeControl.writes).toBe(writesBefore);
    expect((await currentDocument()).versions).toHaveLength(1);
    await expectConsistentStorage();
  });

  it('cancellation of a registered writer preserves its ownership; cleanup waits for the writer to settle', async () => {
    let snapshot: PendingUploadRecord | undefined;
    let foreignCleanup: string | undefined;
    hooks.beforeFileCreate = async ({ documentId: id, uploadId }) => {
      await ctx.created.documents.cancelUnpublished(id);
      snapshot = (await ctx.database.documents.findOne({ _id: id }))?.pendingUploads.find((entry) => entry.id === uploadId);
      // Another cleaner must not unlink while the registered writer can still create bytes.
      foreignCleanup = await ctx.created.documents.cancelAndCleanup(id, uploadId, snapshot!.storageKey);
    };
    const writesBefore = storeControl.writes;
    const response = await upload(bob, `/api/v1/documents/${documentId}/versions`, 'cancelled.txt', 'written then removed');
    expect(response.status).toBe(409);
    expect(snapshot?.state).toBe('cancelRequested');
    expect(snapshot?.writerId).toMatch(/:/);
    expect(foreignCleanup).toBe('deferred');
    expect(storeControl.writes).toBe(writesBefore + 1); // the registered writer did create its file…
    await expectConsistentStorage(); // …and its own settled cleanup removed it
  });

  it('a late publication after cancellation is refused and cleaned up', async () => {
    hooks.beforePublishWrite = async ({ documentId: id, attempt }) => {
      if (attempt === 0) await ctx.created.documents.cancelUnpublished(id);
    };
    const response = await upload(charlie, `/api/v1/documents/${documentId}/versions`, 'late-publish.txt', 'late');
    expect(response.status).toBe(409);
    expect((await currentDocument()).versions).toHaveLength(1);
    await expectConsistentStorage();
  });

  it('a failed write removes the partial file and the reservation', async () => {
    storeControl.failNext = true;
    const response = await upload(bob, `/api/v1/documents/${documentId}/versions`, 'disk-full.txt', 'will fail');
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('STORAGE_UNAVAILABLE');
    expect(response.body.error.requestId).toBeTruthy();
    await expectConsistentStorage();
  });

  it('a failed first creation leaves no invisible parent behind', async () => {
    storeControl.failNext = true;
    const before = await ctx.database.documents.countDocuments();
    const response = await upload(bob, '/api/v1/documents', 'never.txt', 'never');
    expect(response.status).toBe(503);
    expect(await ctx.database.documents.countDocuments()).toBe(before);
    await expectConsistentStorage();
  });

  it('a client disconnect cancels unpublished work and releases the slot exactly once', async () => {
    const server = ctx.app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const settled = deferred<string>();
    const login = await csrf(request(ctx.app).post('/api/v1/auth/login')).send({ username: 'bob', password: passwordFor('bob') });
    const cookie = sessionCookie(login).split(';')[0]!;
    let clientRequest: http.ClientRequest | undefined;
    hooks.afterReady = async ({ signal }) => {
      clientRequest?.destroy();
      await waitFor(() => signal.aborted);
    };
    hooks.onSettled = ({ outcome }) => settled.resolve(outcome);
    try {
      const body = Buffer.from('disconnected upload');
      clientRequest = http.request({
        host: '127.0.0.1',
        port: (server.address() as AddressInfo).port,
        method: 'POST',
        path: `/api/v1/documents/${documentId}/versions`,
        headers: {
          Origin: TEST_ORIGIN,
          'X-CSRF-Protection': '1',
          'Content-Type': 'application/octet-stream',
          'X-File-Name': 'gone.txt',
          'Content-Length': body.length,
          Cookie: cookie,
        },
      });
      clientRequest.on('error', () => undefined);
      clientRequest.end(body);
      expect(await settled.promise).toBe('UPLOAD_CANCELLED');
      expect((await currentDocument()).versions).toHaveLength(1);
      await expectConsistentStorage();
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe('reauthorization before publication', () => {
  it('a role downgrade during the upload blocks publication (403) and cleans up', async () => {
    hooks.afterReady = async () => {
      await ctx.database.users.updateOne({ username: 'charlie' }, { $set: { role: 'viewer' } });
    };
    const response = await upload(charlie, `/api/v1/documents/${documentId}/versions`, 'demoted.txt', 'demoted');
    expect(response.status).toBe(403);
    await expectConsistentStorage();
  });

  it('losing the grant during the upload hides the document (404) and cleans up', async () => {
    hooks.afterReady = async () => {
      await ctx.database.documents.updateOne({ _id: documentId }, { $set: { userGrants: [] } });
    };
    const response = await upload(charlie, `/api/v1/documents/${documentId}/versions`, 'revoked.txt', 'revoked');
    expect(response.status).toBe(404);
    await expectConsistentStorage();
  });

  it('a revoked session during the upload blocks publication (401) and cleans up', async () => {
    hooks.afterReady = async () => {
      await ctx.database.sessions.deleteMany({ userId: await userId(ctx.database, 'charlie') });
    };
    const response = await upload(charlie, `/api/v1/documents/${documentId}/versions`, 'logged-out.txt', 'x');
    expect(response.status).toBe(401);
    await expectConsistentStorage();
    charlie = await loginAgent(ctx.app, 'charlie');
  });

  it('a lifecycle generation change during the upload is never adopted (409)', async () => {
    hooks.afterReady = async () => {
      await ctx.database.documents.updateOne({ _id: documentId }, { $inc: { lifecycleGeneration: 1, revision: 1 } });
    };
    const response = await upload(bob, `/api/v1/documents/${documentId}/versions`, 'stale.txt', 'stale');
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('DOCUMENT_STATE_CHANGED');
    await expectConsistentStorage();
  });
});

describe('ambiguous database outcomes', () => {
  it('a lost acknowledgement after commit returns the already-published version', async () => {
    let thrown = false;
    hooks.afterPublishWrite = async ({ committed }) => {
      if (committed && !thrown) {
        thrown = true;
        throw new MongoNetworkError('simulated lost acknowledgement');
      }
    };
    const response = await upload(bob, `/api/v1/documents/${documentId}/versions`, 'acked.txt', 'committed bytes');
    expect(response.status).toBe(201);
    expect(response.body.data.version.number).toBe(2);
    const file = await download(bob, `/api/v1/documents/${documentId}/versions/${response.body.data.version.id}/download`);
    expect(file.body.toString()).toBe('committed bytes');
    expect((await currentDocument()).versions).toHaveLength(2);
    await expectConsistentStorage();
  });

  it('a timeout before commit cancels conditionally, removes the bytes and reports 503', async () => {
    let thrown = false;
    hooks.beforePublishWrite = async () => {
      if (!thrown) {
        thrown = true;
        throw new MongoNetworkError('simulated timeout before commit');
      }
    };
    const response = await upload(bob, `/api/v1/documents/${documentId}/versions`, 'timeout.txt', 'unconfirmed');
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('UPLOAD_NOT_CONFIRMED');
    expect((await currentDocument()).versions).toHaveLength(1);
    await expectConsistentStorage();
  });
});

describe('upload slots', () => {
  it('release is idempotent and a slot is never returned twice', () => {
    const slots = new UploadSlots(2);
    const first = slots.tryAcquire()!;
    const second = slots.tryAcquire()!;
    expect(slots.tryAcquire()).toBeNull();
    first();
    first();
    expect(slots.available).toBe(1);
    second();
    expect(slots.available).toBe(2);
  });
});
