import { createHash } from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

/**
 * Exclusive OS-backed process ownership for one storage root + database (plan §9.4).
 * The lock is a listening local socket (a named pipe on Windows): the kernel refuses a
 * second listener and releases it when the process dies, so no stale lockfile, PID or
 * timestamp is ever trusted. Acquire before recovery, workers or listening; release last.
 */
export interface ProcessOwnership {
  readonly held: boolean;
  release(): Promise<void>;
}

export function ownershipAddress(storageRoot: string, databaseName: string): string {
  const id = createHash('sha256').update(`${path.resolve(storageRoot).toLowerCase()}|${databaseName}`).digest('hex').slice(0, 32);
  if (process.platform === 'win32') return `\\\\.\\pipe\\sdw-owner-${id}`;
  if (process.platform === 'linux') return `\0sdw-owner-${id}`; // abstract namespace: no file to go stale
  return path.join(os.tmpdir(), `sdw-owner-${id}.sock`);
}

export class OwnershipError extends Error {}

export async function acquireOwnership(storageRoot: string, databaseName: string): Promise<ProcessOwnership> {
  const address = ownershipAddress(storageRoot, databaseName);
  const server = net.createServer((socket) => socket.destroy());
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen({ path: address, exclusive: true }, () => {
        server.off('error', reject);
        resolve();
      });
    });
  } catch (error) {
    throw new OwnershipError(`Another process already owns this storage and database (${(error as NodeJS.ErrnoException).code ?? 'unknown'}).`);
  }
  server.unref();
  let held = true;
  return {
    get held() {
      return held;
    },
    async release() {
      if (!held) return;
      held = false;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
