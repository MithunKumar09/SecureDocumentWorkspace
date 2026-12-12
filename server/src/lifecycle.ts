import { createHash } from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

/**
 * Exclusive OS-backed process ownership (plan §9.4). Each lock is a listening local socket
 * (a named pipe on Windows): the kernel refuses a second listener and releases it when the
 * process dies, so no stale lockfile, PID or timestamp is ever trusted.
 *
 * Two locks are held: one for the database and one for the storage root. A process sharing
 * either one with a live owner is refused, so a different UPLOAD_ROOT on the same database
 * (or the same root on another database) can never run recovery against live writers.
 * Acquire before recovery, workers or listening; release last.
 */
export interface ProcessOwnership {
  readonly held: boolean;
  release(): Promise<void>;
}

export type OwnershipScope = 'database' | 'storage';

export function ownershipAddress(scope: OwnershipScope, value: string): string {
  const key = scope === 'storage' ? path.resolve(value).toLowerCase() : value;
  const id = createHash('sha256').update(`${scope}|${key}`).digest('hex').slice(0, 32);
  if (process.platform === 'win32') return `\\\\.\\pipe\\sdw-owner-${id}`;
  if (process.platform === 'linux') return `\0sdw-owner-${id}`; // abstract namespace: no file to go stale
  return path.join(os.tmpdir(), `sdw-owner-${id}.sock`);
}

export class OwnershipError extends Error {
  override name = 'OwnershipError';
}

async function listenExclusive(address: string): Promise<net.Server> {
  const server = net.createServer((socket) => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ path: address, exclusive: true }, () => {
      server.off('error', reject);
      resolve();
    });
  });
  server.unref();
  return server;
}

function closeServer(server: net.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

export async function acquireOwnership(storageRoot: string, databaseName: string): Promise<ProcessOwnership> {
  const held: net.Server[] = [];
  const scopes: [OwnershipScope, string][] = [
    ['database', databaseName],
    ['storage', storageRoot],
  ];
  for (const [scope, value] of scopes) {
    try {
      held.push(await listenExclusive(ownershipAddress(scope, value)));
    } catch (error) {
      // Never keep a partial claim: release what was acquired before failing.
      await Promise.all(held.map(closeServer));
      const code = (error as NodeJS.ErrnoException).code ?? 'unknown';
      throw new OwnershipError(`Another process already owns this ${scope === 'database' ? 'database' : 'storage root'} (${code}).`);
    }
  }
  let active = true;
  return {
    get held() {
      return active;
    },
    async release() {
      if (!active) return;
      active = false;
      await Promise.all(held.map(closeServer));
    },
  };
}
