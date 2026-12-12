import { existsSync } from 'node:fs';
import type { Server } from 'node:http';
import path from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { createApp } from './app.js';
import { consoleLogger, loadConfig } from './config.js';
import { connectDatabase, ensureIndexes } from './db.js';
import { acquireOwnership } from './lifecycle.js';
import { createFileStore } from './storage.js';

async function main(): Promise<void> {
  loadDotenv({ quiet: true });
  const config = loadConfig();
  const projectRoot = process.cwd();
  const clientSource = path.join(projectRoot, 'client');
  const clientDist = path.join(projectRoot, 'dist', 'client');

  // Storage may never overlap served or source directories (plan §4.3).
  const store = await createFileStore(config.uploadRoot, [clientSource, clientDist, path.join(projectRoot, 'shared')]);
  const database = await connectDatabase(config.mongoUri);
  await ensureIndexes(database);

  // Exclusive ownership before recovery, workers or listening (plan §9.4). Held until exit.
  let ownership;
  try {
    ownership = await acquireOwnership(store.root, database.db.databaseName);
  } catch (error) {
    await database.client.close();
    throw error;
  }

  const serveClient = existsSync(path.join(clientDist, 'index.html'));
  const { app, documents } = createApp({
    config,
    database,
    store,
    logger: consoleLogger,
    ownership,
    ...(serveClient ? { clientDist } : {}),
  });
  const recovered = await documents.recover();
  consoleLogger.info({ event: 'startup_recovery_completed', documentsWithReservations: recovered.documents });

  // Seven-day automatic purge: every 60 s, single-flight, stopped during shutdown.
  const purgeTimer = setInterval(() => {
    documents.runPurgeCycle().catch((error: unknown) => consoleLogger.error({ event: 'purge_cycle_failed', errorName: (error as Error).name }));
  }, 60_000);

  const server: Server = app.listen(config.port, '127.0.0.1', () => {
    consoleLogger.info({ event: 'server_listening', port: config.port, database: database.db.databaseName, servesClient: serveClient });
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    consoleLogger.info({ event: 'server_shutdown', signal });
    clearInterval(purgeTimer);
    // server.close waits for in-flight requests (including upload operations) to finish;
    // the database closes after the last purge settles and ownership is released last.
    server.close(() => {
      documents
        .runPurgeCycle()
        .catch(() => undefined)
        .then(() => database.client.close())
        .finally(() => ownership.release().finally(() => process.exit(0)));
    });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error: unknown) => {
  consoleLogger.error({
    event: 'startup_failed',
    errorName: error instanceof Error ? error.name : 'unknown',
    message: error instanceof Error ? error.message : String(error),
  });
  process.exitCode = 1;
});
