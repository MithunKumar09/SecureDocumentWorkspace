import { existsSync } from 'node:fs';
import type { Server } from 'node:http';
import path from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { createApp } from './app.js';
import { consoleLogger, loadConfig } from './config.js';
import { connectDatabase, ensureIndexes } from './db.js';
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

  const serveClient = existsSync(path.join(clientDist, 'index.html'));
  const { app } = createApp({
    config,
    database,
    store,
    logger: consoleLogger,
    ...(serveClient ? { clientDist } : {}),
  });
  const server: Server = app.listen(config.port, '127.0.0.1', () => {
    consoleLogger.info({ event: 'server_listening', port: config.port, database: database.db.databaseName, servesClient: serveClient });
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    consoleLogger.info({ event: 'server_shutdown', signal });
    // server.close waits for in-flight requests (including upload operations) to finish.
    server.close(() => {
      database.client.close().finally(() => process.exit(0));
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
