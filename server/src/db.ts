import { MongoClient, type Collection, type Db } from 'mongodb';
import type { DocumentRecord, GroupRecord, SessionRecord, UserRecord } from './models.js';

export interface Database {
  client: MongoClient;
  db: Db;
  users: Collection<UserRecord>;
  sessions: Collection<SessionRecord>;
  groups: Collection<GroupRecord>;
  documents: Collection<DocumentRecord>;
}

export async function connectDatabase(uri: string): Promise<Database> {
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 5_000,
    connectTimeoutMS: 5_000,
    socketTimeoutMS: 30_000,
  });
  await client.connect();
  try {
    const db = client.db();
    // A TCP listener alone is insufficient: require a real ping (plan §14.2).
    await db.command({ ping: 1 });
    return {
      client,
      db,
      users: db.collection<UserRecord>('users'),
      sessions: db.collection<SessionRecord>('sessions'),
      groups: db.collection<GroupRecord>('groups'),
      documents: db.collection<DocumentRecord>('documents'),
    };
  } catch (error) {
    await client.close().catch(() => undefined);
    throw error;
  }
}

/** Idempotent index initialization (plan §§7.1-7.2). */
export async function ensureIndexes(database: Database): Promise<void> {
  await database.users.createIndexes([{ key: { username: 1 }, name: 'username_unique', unique: true }]);
  await database.sessions.createIndexes([
    { key: { userId: 1 }, name: 'userId' },
    // TTL is cleanup only; expiry is always checked explicitly on every request.
    { key: { expiresAt: 1 }, name: 'expiresAt_ttl', expireAfterSeconds: 0 },
  ]);
  await database.groups.createIndexes([
    { key: { nameNormalized: 1 }, name: 'nameNormalized_unique', unique: true },
    { key: { memberIds: 1 }, name: 'memberIds' },
  ]);
  await database.documents.createIndexes([
    { key: { state: 1, ownerId: 1, updatedAt: -1, _id: -1 }, name: 'state_owner_updated' },
    { key: { state: 1, 'userGrants.targetId': 1, updatedAt: -1, _id: -1 }, name: 'state_userGrant_updated' },
    { key: { state: 1, 'groupGrants.targetId': 1, updatedAt: -1, _id: -1 }, name: 'state_groupGrant_updated' },
    { key: { state: 1, type: 1, updatedAt: -1, _id: -1 }, name: 'state_type_updated' },
    { key: { state: 1, updatedAt: -1, _id: -1 }, name: 'state_updated' },
    { key: { state: 1, purgeAt: 1 }, name: 'state_purgeAt' },
    { key: { 'links.tokenHash': 1 }, name: 'links_tokenHash' },
  ]);
}

export async function pingDatabase(database: Database): Promise<boolean> {
  try {
    await database.db.command({ ping: 1 });
    return true;
  } catch {
    return false;
  }
}
