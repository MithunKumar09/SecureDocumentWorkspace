import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { MongoClient } from 'mongodb';
import request from 'supertest';
import type { Express } from 'express';
import { createApp, type AppOptions, type CreatedApp } from '../server/src/app.js';
import type { AppConfig, Clock } from '../server/src/config.js';
import { connectDatabase, ensureIndexes, type Database } from '../server/src/db.js';
import { DEMO_USERS, seedUsers } from '../server/src/seed.js';
import { createFileStore, type FileStore } from '../server/src/storage.js';

loadDotenv({ quiet: true });

export const TEST_ORIGIN = 'http://localhost:5173';
const TEST_URI = process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27017/secure_document_workspace_test';
const APP_URI = process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017/secure_document_workspace';

export class TestClock implements Clock {
  private current: number;
  constructor(start = Date.UTC(2026, 11, 12, 8, 0, 0)) {
    this.current = start;
  }
  now(): Date {
    return new Date(this.current);
  }
  advance(ms: number): void {
    this.current += ms;
  }
}

/**
 * Connects to the dedicated test database and refuses to continue unless it is
 * clearly isolated from application data (plan §17.1).
 */
export async function connectTestDatabase(): Promise<Database> {
  const appDatabaseName = new MongoClient(APP_URI).db().databaseName;
  const database = await connectDatabase(TEST_URI);
  const name = database.db.databaseName;
  if (!name.endsWith('_test') || name === appDatabaseName) {
    await database.client.close();
    throw new Error(`Refusing destructive initialization of non-test database "${name}".`);
  }
  return database;
}

export interface TestContext {
  database: Database;
  clock: TestClock;
  config: AppConfig;
  created: CreatedApp;
  app: Express;
  uploadRoot: string;
  store: FileStore;
  close(): Promise<void>;
}

type ContextOverrides = Partial<Omit<AppOptions, 'config' | 'database' | 'store'>> & {
  cookieSecure?: boolean;
  /** false: attach a second app to the current test data instead of resetting it. */
  resetDatabase?: boolean;
  /** Storage failure seam: wrap the real temporary store. */
  wrapStore?: (store: FileStore) => FileStore;
};

export async function createTestContext(overrides: ContextOverrides = {}): Promise<TestContext> {
  const database = await connectTestDatabase();
  if (overrides.resetDatabase !== false) {
    await database.db.dropDatabase();
    await ensureIndexes(database);
    await seedUsers(database);
  }
  const uploadRoot = await mkdtemp(path.join(os.tmpdir(), 'sdw-test-'));
  const config: AppConfig = {
    port: 0,
    appOrigin: TEST_ORIGIN,
    mongoUri: TEST_URI,
    uploadRoot,
    cookieSecure: overrides.cookieSecure ?? false,
  };
  const clock = (overrides.clock as TestClock | undefined) ?? new TestClock();
  const { cookieSecure: _secure, resetDatabase: _reset, wrapStore, ...appOverrides } = overrides;
  const realStore = await createFileStore(uploadRoot);
  const store = wrapStore ? wrapStore(realStore) : realStore;
  const created = createApp({
    config,
    database,
    store,
    clock,
    loginRateLimit: { windowMs: 60_000, limit: 10_000 },
    uploadRateLimit: { windowMs: 60_000, limit: 10_000 },
    ...appOverrides,
  });
  return {
    database,
    clock,
    config,
    created,
    app: created.app,
    uploadRoot: realStore.root,
    store: realStore,
    async close() {
      await database.client.close();
      await rm(uploadRoot, { recursive: true, force: true });
    },
  };
}

export function passwordFor(username: string): string {
  const demo = DEMO_USERS.find((user) => user.username === username);
  if (!demo) throw new Error(`Unknown demo user ${username}`);
  return demo.password;
}

/** Adds the exact Origin and CSRF header every mutation requires. */
export function csrf<T extends request.Test>(test: T): T {
  return test.set('Origin', TEST_ORIGIN).set('X-CSRF-Protection', '1');
}

export async function loginAgent(app: Express, username: string): Promise<ReturnType<typeof request.agent>> {
  const agent = request.agent(app);
  const response = await csrf(agent.post('/api/v1/auth/login')).send({ username, password: passwordFor(username) });
  if (response.status !== 200) throw new Error(`Login failed for ${username}: ${response.status}`);
  return agent;
}

export async function userId(database: Database, username: string): Promise<string> {
  const user = await database.users.findOne({ username });
  if (!user) throw new Error(`Missing user ${username}`);
  return user._id;
}

type Agent = ReturnType<typeof request.agent>;

/** Binary upload contract (plan §9.1). */
export function upload(agent: Agent, url: string, fileName: string, data: Buffer | string): request.Test {
  return csrf(agent.post(url))
    .set('Content-Type', 'application/octet-stream')
    .set('X-File-Name', encodeURIComponent(fileName))
    .send(Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8'));
}

export async function download(agent: Agent, url: string): Promise<request.Response & { body: Buffer }> {
  return (await agent
    .get(url)
    .buffer(true)
    .parse((res, callback) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => callback(null, Buffer.concat(chunks)));
    })) as request.Response & { body: Buffer };
}

export function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

export function pdfBytes(marker: string): Buffer {
  return Buffer.from(`%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n% ${marker}\ntrailer << /Root 1 0 R >>\n%%EOF\n`, 'latin1');
}

export function sessionCookie(response: request.Response): string {
  const header = response.headers['set-cookie'] as unknown as string[] | undefined;
  const cookie = header?.find((value) => value.startsWith('sdw_session='));
  if (!cookie) throw new Error('No session cookie set');
  return cookie;
}
