import type { ReadStream } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath, unlink } from 'node:fs/promises';
import path from 'node:path';
import { isUuid } from './policy.js';

/**
 * Private local file storage (plan §§4.3, 9.2). Files are named only by server-generated
 * UUID storage keys inside one resolved root; client names and paths never reach the
 * filesystem. Implemented as closures so tests can wrap individual operations.
 */
export interface FileStore {
  readonly root: string;
  /** Exclusive create, write, flush and close. Leaves any partial file for durable cleanup. */
  write(key: string, data: Buffer): Promise<void>;
  open(key: string): Promise<{ stream: ReadStream; size: number }>;
  remove(key: string): Promise<'removed' | 'absent'>;
  list(): Promise<string[]>;
}

export class StorageKeyError extends Error {}

function isInside(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * Refuses a storage root that overlaps any served or source location, after resolving
 * symlinks and junctions, so private bytes can never be reachable through static serving.
 */
export async function assertIsolatedRoot(storageRoot: string, servedRoots: string[]): Promise<void> {
  for (const served of servedRoots) {
    let resolved: string;
    try {
      resolved = await realpath(served);
    } catch {
      resolved = path.resolve(served);
    }
    if (isInside(storageRoot, resolved) || isInside(resolved, storageRoot)) {
      throw new Error('UPLOAD_ROOT must not overlap a served or source directory.');
    }
  }
}

export async function createFileStore(rootInput: string, servedRoots: string[] = []): Promise<FileStore> {
  await mkdir(rootInput, { recursive: true });
  const root = await realpath(rootInput);
  const stats = await lstat(root);
  if (!stats.isDirectory()) throw new Error('UPLOAD_ROOT must be a directory.');
  await assertIsolatedRoot(root, servedRoots);

  const keyPath = (key: string): string => {
    if (!isUuid(key)) throw new StorageKeyError('Invalid storage key.');
    return path.join(root, key);
  };

  return {
    root,
    async write(key, data) {
      const handle = await open(keyPath(key), 'wx', 0o600);
      try {
        await handle.writeFile(data);
        await handle.sync();
      } finally {
        await handle.close();
      }
    },
    async open(key) {
      const handle = await open(keyPath(key), 'r');
      try {
        const { size } = await handle.stat();
        return { stream: handle.createReadStream(), size };
      } catch (error) {
        await handle.close();
        throw error;
      }
    },
    async remove(key) {
      try {
        await unlink(keyPath(key));
        return 'removed';
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'absent';
        throw error;
      }
    },
    async list() {
      return (await readdir(root)).sort();
    },
  };
}
