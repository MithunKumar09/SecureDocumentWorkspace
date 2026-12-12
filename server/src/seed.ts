import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import type { UserRole } from '../../shared/contracts.js';
import { consoleLogger, loadConfig, systemClock, type Clock } from './config.js';
import { connectDatabase, ensureIndexes, type Database } from './db.js';
import { hashPassword } from './security.js';

// Intentionally public assessment fixtures (plan §8.4). Listed in the README.
export const DEMO_USERS: ReadonlyArray<{ username: string; displayName: string; role: UserRole; password: string }> = [
  { username: 'alice', displayName: 'Alice', role: 'admin', password: 'AliceDemo!42' },
  { username: 'bob', displayName: 'Bob', role: 'editor', password: 'BobDemo!42' },
  { username: 'charlie', displayName: 'Charlie', role: 'editor', password: 'CharlieDemo!42' },
  { username: 'david', displayName: 'David', role: 'viewer', password: 'DavidDemo!42' },
];

/**
 * Inserts missing demo users only. Existing users, including changed roles or
 * passwords, are never overwritten, so the seed is idempotent and safe on restart.
 */
export async function seedUsers(database: Database, clock: Clock = systemClock): Promise<{ inserted: number }> {
  let inserted = 0;
  for (const demo of DEMO_USERS) {
    const now = clock.now();
    const result = await database.users.updateOne(
      { username: demo.username },
      {
        $setOnInsert: {
          _id: randomUUID(),
          username: demo.username,
          displayName: demo.displayName,
          passwordHash: await hashPassword(demo.password),
          role: demo.role,
          createdAt: now,
          updatedAt: now,
        },
      },
      { upsert: true },
    );
    inserted += result.upsertedCount;
  }
  return { inserted };
}

async function main(): Promise<void> {
  loadDotenv({ quiet: true });
  const config = loadConfig();
  const database = await connectDatabase(config.mongoUri);
  try {
    await ensureIndexes(database);
    const { inserted } = await seedUsers(database);
    consoleLogger.info({ event: 'seed_completed', database: database.db.databaseName, usersInserted: inserted });
  } finally {
    await database.client.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    consoleLogger.error({ event: 'seed_failed', errorName: error instanceof Error ? error.name : 'unknown', message: error instanceof Error ? error.message : String(error) });
    process.exitCode = 1;
  });
}
