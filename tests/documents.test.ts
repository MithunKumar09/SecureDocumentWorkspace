import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { MAX_FILE_BYTES } from '../shared/contracts.js';
import { createTestContext, csrf, download, loginAgent, pdfBytes, sha256, upload, type TestContext } from './helpers.js';

type Agent = ReturnType<typeof request.agent>;

let ctx: TestContext;
let bob: Agent;
let alice: Agent;

beforeAll(async () => {
  ctx = await createTestContext();
  bob = await loginAgent(ctx.app, 'bob');
  alice = await loginAgent(ctx.app, 'alice');
});

afterAll(async () => {
  await ctx?.close();
});

async function expectNothingStored() {
  expect(await ctx.store.list()).toEqual([]);
  expect(await ctx.database.documents.countDocuments()).toBe(0);
}

describe('upload validation (plan §9.2)', () => {
  it('rejects an empty file', async () => {
    const response = await upload(bob, '/api/v1/documents', 'empty.txt', Buffer.alloc(0));
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('EMPTY_FILE');
    await expectNothingStored();
  });

  it('accepts exactly 5,000,000 bytes and rejects 5,000,001 with 413', async () => {
    const over = await upload(bob, '/api/v1/documents', 'over.txt', Buffer.alloc(MAX_FILE_BYTES + 1, 0x61));
    expect(over.status).toBe(413);
    await expectNothingStored();
    const exact = await upload(bob, '/api/v1/documents', 'exact.txt', Buffer.alloc(MAX_FILE_BYTES, 0x61));
    expect(exact.status).toBe(201);
    expect(exact.body.data.document.size).toBe(MAX_FILE_BYTES);
  });

  it.each(['report.exe', 'archive.zip', 'image.png', 'noextension', 'script.pdf.js', '.pdf'])(
    'rejects unsupported file name %s with 415 and a clear message',
    async (name) => {
      const response = await upload(bob, '/api/v1/documents', name, 'hello');
      expect(response.status).toBe(415);
      expect(response.body.error.message).toBe('Only PDF, CSV and TXT files up to 5 MB are accepted.');
    },
  );

  it('accepts upper-case extensions case-insensitively', async () => {
    const response = await upload(bob, '/api/v1/documents', 'LOUD.TXT', 'loud');
    expect(response.status).toBe(201);
    expect(response.body.data.document.type).toBe('txt');
  });

  it('rejects malformed PDFs', async () => {
    expect((await upload(bob, '/api/v1/documents', 'fake.pdf', 'not a pdf %%EOF')).status).toBe(415);
    expect((await upload(bob, '/api/v1/documents', 'truncated.pdf', '%PDF-1.4\nno end marker')).status).toBe(415);
  });

  it('rejects invalid UTF-8 and binary text content', async () => {
    const invalid = await upload(bob, '/api/v1/documents', 'bad.csv', Buffer.from([0x61, 0x2c, 0xff, 0xfe, 0x0a]));
    expect(invalid.status).toBe(415);
    const binary = await upload(bob, '/api/v1/documents', 'bin.txt', Buffer.from('abc\u0000def'));
    expect(binary.status).toBe(415);
    const control = await upload(bob, '/api/v1/documents', 'ctrl.txt', Buffer.from('abc\u0007def'));
    expect(control.status).toBe(415);
  });

  it('accepts ordinary and single-column CSV and UTF-8 text with BOM', async () => {
    expect((await upload(bob, '/api/v1/documents', 'multi.csv', 'name,age\r\n"Ann, B",3\r\n')).status).toBe(201);
    expect((await upload(bob, '/api/v1/documents', 'single.csv', 'values\n1\n2\n')).status).toBe(201);
    expect((await upload(bob, '/api/v1/documents', 'bom.txt', Buffer.from('﻿héllo wörld\ttab', 'utf8'))).status).toBe(201);
  });

  it.each([
    ['../escape.txt', 400],
    ['..\\escape.txt', 400],
    ['dir/file.txt', 400],
    ['CON.txt', 400],
    ['lpt1.csv', 400],
    ['name:stream.txt', 400],
    ['say "hi".txt', 400],
    ['bad\u0001name.txt', 400],
    ['spoof‮txt.pdf', 400],
    ['trailing.txt.', 400],
    [' leading.txt', 400],
  ])('rejects unsafe file name %j', async (name, status) => {
    const response = await upload(bob, '/api/v1/documents', name, 'content');
    expect(response.status).toBe(status);
    expect(response.body.error.code).toBe('INVALID_FILE_NAME');
  });

  it('rejects a missing or badly encoded X-File-Name header', async () => {
    const missing = await csrf(bob.post('/api/v1/documents')).set('Content-Type', 'application/octet-stream').send(Buffer.from('x'));
    expect(missing.status).toBe(400);
    const badEncoding = await csrf(bob.post('/api/v1/documents'))
      .set('Content-Type', 'application/octet-stream')
      .set('X-File-Name', '%E0%A4%A.txt')
      .send(Buffer.from('x'));
    expect(badEncoding.status).toBe(400);
  });

  it('stores Unicode display names decoded exactly once', async () => {
    const response = await upload(bob, '/api/v1/documents', 'résumé 100%25.txt', 'cv');
    expect(response.status).toBe(201);
    expect(response.body.data.document.filename).toBe('résumé 100%25.txt');
  });

  it('rejects wrong content types and compressed bodies', async () => {
    const json = await csrf(bob.post('/api/v1/documents')).set('Content-Type', 'text/plain').set('X-File-Name', 'a.txt').send('hello');
    expect(json.status).toBe(415);
    const gzip = await csrf(bob.post('/api/v1/documents'))
      .set('Content-Type', 'application/octet-stream')
      .set('Content-Encoding', 'gzip')
      .set('X-File-Name', 'a.txt')
      .send(gzipSync(Buffer.from('hello')));
    expect(gzip.status).toBe(415);
  });

  it('rejects uploads without CSRF protection before reading them', async () => {
    const response = await bob.post('/api/v1/documents').set('Content-Type', 'application/octet-stream').set('X-File-Name', 'a.txt').send(Buffer.from('x'));
    expect(response.status).toBe(403);
  });

  it('leaves no files or reservations for any rejected upload', async () => {
    const documents = await ctx.database.documents.find().toArray();
    expect(documents.every((document) => document.state === 'active' && document.pendingUploads.length === 0)).toBe(true);
    const versionKeys = documents.flatMap((document) => document.versions.map((version) => version.storageKey)).sort();
    expect(await ctx.store.list()).toEqual(versionKeys);
  });
});

describe('metadata, immutable history and downloads', () => {
  it('records filename, owner, type, size and timestamps, then keeps every version', async () => {
    const v1Content = 'first version';
    const created = await upload(bob, '/api/v1/documents', 'Quarterly Report.txt', v1Content);
    expect(created.status).toBe(201);
    const document = created.body.data.document;
    expect(document).toMatchObject({
      filename: 'Quarterly Report.txt',
      type: 'txt',
      size: v1Content.length,
      owner: { displayName: 'Bob' },
      latestVersion: { number: 1 },
      versionCount: 1,
      state: 'active',
    });
    expect(document.createdAt).toBe(ctx.clock.now().toISOString());
    expect(created.body.data.version).toMatchObject({ number: 1, size: v1Content.length, sha256: sha256(v1Content), uploadedBy: { displayName: 'Bob' } });

    ctx.clock.advance(60_000);
    const v2Content = 'second version, uploaded by the admin';
    const v2 = await upload(alice, `/api/v1/documents/${document.id}/versions`, 'renamed-source.txt', v2Content);
    expect(v2.status).toBe(201);
    expect(v2.body.data.document.filename).toBe('Quarterly Report.txt');
    expect(v2.body.data.document.size).toBe(v2Content.length);
    expect(v2.body.data.document.updatedAt).toBe(ctx.clock.now().toISOString());
    expect(v2.body.data.document.createdAt).toBe(document.createdAt);
    expect(v2.body.data.version).toMatchObject({ number: 2, originalFilename: 'renamed-source.txt', uploadedBy: { displayName: 'Alice' } });

    const history = await bob.get(`/api/v1/documents/${document.id}/versions`);
    expect(history.status).toBe(200);
    expect(history.body.data.map((version: { number: number }) => version.number)).toEqual([2, 1]);
    expect(history.body.data[1]).toMatchObject({ uploadedBy: { displayName: 'Bob' }, size: v1Content.length });

    const latest = await download(bob, `/api/v1/documents/${document.id}/versions/${v2.body.data.version.id}/download`);
    expect(latest.status).toBe(200);
    expect(sha256(latest.body)).toBe(sha256(v2Content));
    const earlier = await download(bob, `/api/v1/documents/${document.id}/versions/${created.body.data.version.id}/download`);
    expect(earlier.body.toString('utf8')).toBe(v1Content);
    expect(earlier.headers['content-disposition']).toMatch(/^attachment; filename="Quarterly Report.txt"/);
    expect(earlier.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(earlier.headers['x-content-type-options']).toBe('nosniff');
    expect(earlier.headers['cache-control']).toBe('no-store');
  });

  it('serves PDFs as attachments with a sandboxing CSP and a safe Unicode file name', async () => {
    const bytes = pdfBytes('download');
    const created = await upload(bob, '/api/v1/documents', 'naïve résumé.pdf', bytes);
    expect(created.status).toBe(201);
    const response = await download(bob, `/api/v1/documents/${created.body.data.document.id}/versions/${created.body.data.version.id}/download`);
    expect(response.headers['content-type']).toBe('application/pdf');
    expect(response.headers['content-security-policy']).toContain('sandbox');
    expect(response.headers['content-disposition']).toMatch(/filename\*=UTF-8''na%C3%AFve%20r%C3%A9sum%C3%A9\.pdf/);
    expect(Buffer.compare(response.body, bytes)).toBe(0);
  });

  it('requires later versions to keep the original type', async () => {
    const created = await upload(bob, '/api/v1/documents', 'typed.csv', 'a\n1\n');
    const mismatch = await upload(bob, `/api/v1/documents/${created.body.data.document.id}/versions`, 'typed.txt', 'text');
    expect(mismatch.status).toBe(415);
    expect(mismatch.body.error.code).toBe('VERSION_TYPE_MISMATCH');
  });

  it('reports missing published bytes as a storage error instead of empty content', async () => {
    const created = await upload(bob, '/api/v1/documents', 'vanishing.txt', 'soon gone');
    const stored = await ctx.database.documents.findOne({ _id: created.body.data.document.id });
    await ctx.store.remove(stored!.versions[0]!.storageKey);
    const response = await download(bob, `/api/v1/documents/${stored!._id}/versions/${stored!.versions[0]!.id}/download`);
    expect(response.status).toBe(503);
    expect(JSON.parse(response.body.toString()).error.code).toBe('STORAGE_UNAVAILABLE');
  });

  it('stores files only under server-generated UUID keys inside the private root', async () => {
    const files = await ctx.store.list();
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) expect(file).toMatch(/^[0-9a-f-]{36}$/);
    const documents = await ctx.database.documents.find().toArray();
    for (const document of documents) {
      for (const version of document.versions) expect(version.storageKey).not.toBe(version.originalFilename);
    }
  });
});
