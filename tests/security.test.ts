import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createServer, type ViteDevServer } from 'vite';
import { createFileStore } from '../server/src/storage.js';
import { createTestContext, download, loginAgent, upload, type TestContext } from './helpers.js';

// Static isolation (plan §§4.3, 17.2 Security): private bytes, env files, server sources
// and Git metadata must never be returned by Express or by the Vite dev server.

const projectRoot = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const posixRoot = projectRoot.split(path.sep).join('/');
const FORBIDDEN_MARKERS = ['MONGODB_URI', 'parseAppOrigin', 'ref: refs/', 'loadDotenv'];

function expectNoLeak(body: string, sentinel: string, label: string) {
  expect(body.includes(sentinel), `${label} leaked the private sentinel`).toBe(false);
  for (const marker of FORBIDDEN_MARKERS) expect(body.includes(marker), `${label} leaked ${marker}`).toBe(false);
}

describe('Express compiled-client serving', () => {
  let ctx: TestContext;
  let clientDist: string;
  let sentinel: string;
  let storageKey: string;
  let documentId: string;
  let versionId: string;

  beforeAll(async () => {
    clientDist = await mkdtemp(path.join(os.tmpdir(), 'sdw-client-'));
    await mkdir(path.join(clientDist, 'assets'));
    await writeFile(path.join(clientDist, 'index.html'), '<!doctype html><title>SDW client</title><div id="root"></div>');
    await writeFile(path.join(clientDist, 'assets', 'app.js'), 'console.log("app")');
    await writeFile(path.join(clientDist, '.hidden'), 'dotfile');
    ctx = await createTestContext({ clientDist });
    const bob = await loginAgent(ctx.app, 'bob');
    sentinel = `SENTINEL-${randomUUID()}`;
    const created = await upload(bob, '/api/v1/documents', 'secret.txt', sentinel);
    expect(created.status).toBe(201);
    documentId = created.body.data.document.id;
    versionId = created.body.data.version.id;
    storageKey = (await ctx.database.documents.findOne({ _id: documentId }))!.versions[0]!.storageKey;
  });

  afterAll(async () => {
    await ctx?.close();
    await rm(clientDist, { recursive: true, force: true });
  });

  it('serves the SPA only on UI routes and keeps API errors as JSON', async () => {
    const home = await request(ctx.app).get('/');
    expect(home.status).toBe(200);
    expect(home.text).toContain('SDW client');
    expect(home.headers['content-security-policy']).toContain("object-src 'none'");
    expect((await request(ctx.app).get('/documents/anything')).text).toContain('SDW client');
    expect((await request(ctx.app).get('/assets/app.js')).status).toBe(200);
    const api = await request(ctx.app).get('/api/v1/documents');
    expect(api.status).toBe(401);
    expect(api.headers['content-type']).toMatch(/application\/json/);
    expect((await request(ctx.app).get('/not-a-ui-route')).status).toBe(404);
    expect((await request(ctx.app).get('/.hidden')).status).not.toBe(200);
  });

  it('never returns private bytes, env files, sources or Git metadata through static paths', async () => {
    const encodedRoot = encodeURIComponent(ctx.uploadRoot);
    const probes = [
      `/${storageKey}`,
      `/var/private/${storageKey}`,
      `/${encodedRoot}/${storageKey}`,
      `/%2e%2e/%2e%2e/%2e%2e/${storageKey}`,
      `/assets/..%2f..%2f${storageKey}`,
      `/assets/%2e%2e%2f%2e%2e%2f.env`,
      '/..%2f..%2f.env',
      '/.env',
      '/%2eenv',
      '/%5c..%5c..%5c.env',
      '/server/src/config.ts',
      '/tests/helpers.ts',
      '/.git/HEAD',
      '/package.json',
      '/api/v1/../../.env',
      '/index.html/..%2f..%2fpackage.json',
      `/@fs/${posixRoot}/.env`,
      `/${posixRoot}/.env`,
    ];
    for (const probe of probes) {
      const response = await request(ctx.app).get(probe);
      expect(response.status, probe).not.toBe(500);
      expectNoLeak(response.text ?? '', sentinel, probe);
    }
  });

  it('delivers the private bytes only through the authorized download route', async () => {
    const url = `/api/v1/documents/${documentId}/versions/${versionId}/download`;
    expect((await request(ctx.app).get(url)).status).toBe(401);
    const charlie = await loginAgent(ctx.app, 'charlie');
    expect((await download(charlie, url)).status).toBe(404);
    const bob = await loginAgent(ctx.app, 'bob');
    expect((await download(bob, url)).body.toString()).toBe(sentinel);
  });

  it('refuses a storage root that overlaps a served directory', async () => {
    await expect(createFileStore(path.join(clientDist, 'private'), [clientDist])).rejects.toThrow(/overlap/);
    const parent = await mkdtemp(path.join(os.tmpdir(), 'sdw-parent-'));
    try {
      await mkdir(path.join(parent, 'dist'));
      await expect(createFileStore(parent, [path.join(parent, 'dist')])).rejects.toThrow(/overlap/);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });
});

describe('Vite development server', () => {
  let server: ViteDevServer;
  let base: string;
  const sentinel = `VITE-SENTINEL-${randomUUID()}`;
  const sentinelName = `sdw-sentinel-${randomUUID()}.txt`;
  const privateDir = path.join(projectRoot, 'var', 'private');

  beforeAll(async () => {
    await mkdir(privateDir, { recursive: true });
    await writeFile(path.join(privateDir, sentinelName), sentinel);
    server = await createServer({
      configFile: path.join(projectRoot, 'vite.config.ts'),
      logLevel: 'silent',
      server: { port: 0, strictPort: false, hmr: false },
      optimizeDeps: { noDiscovery: true, include: [] },
    });
    await server.listen();
    base = `http://localhost:${(server.httpServer!.address() as AddressInfo).port}`;
  }, 60_000);

  afterAll(async () => {
    await server?.close();
    await rm(path.join(privateDir, sentinelName), { force: true });
  });

  async function get(probe: string): Promise<{ status: number; text: string }> {
    const response = await fetch(`${base}${probe}`);
    return { status: response.status, text: await response.text() };
  }

  it('serves client sources and shared contracts (positive control)', async () => {
    const main = await get('/src/main.tsx');
    expect(main.status).toBe(200);
    expect(main.text).toContain('createRoot');
    const shared = await get(`/@fs/${encodeURI(posixRoot)}/shared/contracts.ts`);
    expect(shared.status).toBe(200);
  });

  it('denies private storage, env files, server sources, tests and Git metadata', async () => {
    const root = encodeURI(posixRoot);
    const target = `var/private/${sentinelName}`;
    const probes = [
      `/@fs/${root}/${target}`,
      `/@fs/${root}/${target}?import`,
      `/@fs/${root}/${target}?raw`,
      `/@fs/${root}/${target}?raw??`,
      `/@fs/${root}/${target}?import&raw??`,
      `/@fs/${root}/${target}?url`,
      `/../${target}`,
      `/%2e%2e/${target}`,
      `/..%2f${target.replaceAll('/', '%2f')}`,
      `/${target}`,
      `/@fs/${root}/.env`,
      `/@fs/${root}/.env?raw`,
      '/.env',
      '/../.env',
      `/@fs/${root}/server/src/config.ts`,
      `/@fs/${root}/server/src/server.ts?raw`,
      `/@fs/${root}/tests/helpers.ts`,
      `/@fs/${root}/.git/HEAD`,
      `/@fs/${root}/package.json`,
    ];
    for (const probe of probes) {
      const response = await get(probe);
      expectNoLeak(response.text, sentinel, probe);
    }
    expect((await get(`/@fs/${root}/${target}`)).status).toBe(403);
    expect((await get(`/@fs/${root}/.env`)).status).toBe(403);
  });
});
