import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { BSON, type Filter, type UpdateFilter } from 'mongodb';
import type {
  DocumentDetail,
  DocumentListItem,
  DocumentSummary,
  DocumentType,
  UploadResult,
  UserReference,
  VersionSummary,
} from '../../../shared/contracts.js';
import type { Clock, Logger } from '../config.js';
import type { Database } from '../db.js';
import {
  AppError,
  conflict,
  documentNotFound,
  forbidden,
  isDatabaseUnavailable,
  storageUnavailable,
  unauthenticated,
  versionNotFound,
} from '../errors.js';
import type { DocumentRecord, DocumentState, PendingUploadRecord, VersionRecord } from '../models.js';
import {
  canDocument,
  canGlobal,
  documentCapabilities,
  isUuid,
  loadAuthorizedDocument,
  resolveIdentity,
  visibilityFilter,
  type Identity,
} from '../policy.js';
import type { FileStore } from '../storage.js';
import { mimeTypeFor, parseFileName, validateContent, type UploadSlots } from '../uploads.js';

// ---------------------------------------------------------------- test seams

export interface UploadHookContext {
  documentId: string;
  uploadId: string;
  signal: AbortSignal;
}

/**
 * Deterministic barriers for concurrency and failure tests (plan §17.1). Production code
 * passes no hooks. Hooks cannot grant authority; they only pause or inject failures.
 */
export interface UploadHooks {
  beforeRegister?(ctx: UploadHookContext): Promise<void>;
  beforeFileCreate?(ctx: UploadHookContext): Promise<void>;
  afterReady?(ctx: UploadHookContext): Promise<void>;
  /** Runs inside the ambiguous-write boundary immediately before each publication write. */
  beforePublishWrite?(ctx: UploadHookContext & { attempt: number; observedRevision: number }): Promise<void>;
  /** Runs inside the ambiguous-write boundary after a publication write returned. */
  afterPublishWrite?(ctx: UploadHookContext & { attempt: number; committed: boolean }): Promise<void>;
  onSettled?(ctx: { documentId: string | null; uploadId: string | null; outcome: string }): void;
}

export interface DocumentServiceDeps {
  database: Database;
  store: FileStore;
  clock: Clock;
  logger: Logger;
  slots: UploadSlots;
  hooks: UploadHooks;
  /** Identifies this process instance inside writer IDs. */
  instanceId: string;
}

export interface UploadInput {
  identity: Identity;
  target: { kind: 'create' } | { kind: 'append'; documentId: string };
  fileNameHeader: string | undefined;
  contentType: string | undefined;
  readBody: () => Promise<Buffer>;
  signal: AbortSignal;
}

export interface ListQuery {
  scope?: 'documents' | 'trash' | undefined;
  q?: string | undefined;
  type?: DocumentType | undefined;
  page: number;
  limit: number;
}

const PUBLISH_RETRIES = 8;
const TRANSITION_ATTEMPTS = 25;
/** Reject metadata growth well before the 16 MiB BSON limit (plan §7.3). */
const METADATA_LIMIT_BYTES = 12 * 1024 * 1024;
const LIVE_RESERVATION_STATES = ['reserved', 'writing', 'ready'] as const;

export function normalizeForSearch(value: string): string {
  return value.normalize('NFKC').toLowerCase();
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findEntry(document: DocumentRecord | null, uploadId: string): PendingUploadRecord | undefined {
  return document?.pendingUploads.find((entry) => entry.id === uploadId);
}

function hasVersion(document: DocumentRecord | null, uploadId: string): boolean {
  return !!document?.versions.some((version) => version.id === uploadId);
}

interface TransitionPlan {
  filter: Filter<DocumentRecord>;
  update: UpdateFilter<DocumentRecord>;
  arrayFilters?: Record<string, unknown>[];
}

interface TransitionSpec {
  /** True when the intended effect is already durable (covers lost acknowledgements). */
  applied(document: DocumentRecord): boolean;
  /** The conditional write for the observed document, or null when preconditions fail. */
  build(document: DocumentRecord): TransitionPlan | null;
}

type TransitionOutcome = { status: 'applied' } | { status: 'rejected'; document: DocumentRecord | null };

export function createDocumentService(deps: DocumentServiceDeps) {
  const { database, store, clock, logger, slots, hooks, instanceId } = deps;
  const documents = database.documents;

  /**
   * One conditional write per transition against the expected revision (plan §§7.3, 9.3).
   * A missed condition always rereads; an unknown outcome is decided by the next read.
   */
  async function transition(documentId: string, spec: TransitionSpec): Promise<TransitionOutcome> {
    for (let attempt = 0; attempt < TRANSITION_ATTEMPTS; attempt += 1) {
      const document = await documents.findOne({ _id: documentId });
      if (document && spec.applied(document)) return { status: 'applied' };
      const plan = document ? spec.build(document) : null;
      if (!document || !plan) return { status: 'rejected', document };
      try {
        const result = await documents.updateOne(
          { ...plan.filter, _id: documentId, revision: document.revision },
          { ...plan.update, $inc: { revision: 1 } },
          plan.arrayFilters ? { arrayFilters: plan.arrayFilters } : {},
        );
        if (result.modifiedCount === 1) return { status: 'applied' };
      } catch (error) {
        if (!isDatabaseUnavailable(error) || attempt === TRANSITION_ATTEMPTS - 1) throw error;
      }
      await sleep(1 + Math.random() * 4 * (attempt + 1));
    }
    throw conflict('DOCUMENT_BUSY', 'The document is busy. Please retry.');
  }

  // -------------------------------------------------------------- cancellation

  /**
   * Marks every unpublished reservation cancelRequested in one conditional write while
   * preserving live writer IDs. Immediately bars publication and new writer registration.
   * Used by lifecycle operations (soft delete and purge in later phases) and tests.
   */
  async function cancelUnpublished(documentId: string): Promise<void> {
    await transition(documentId, {
      applied: (document) => !document.pendingUploads.some((entry) => (LIVE_RESERVATION_STATES as readonly string[]).includes(entry.state)),
      build: () => ({
        filter: { pendingUploads: { $elemMatch: { state: { $in: [...LIVE_RESERVATION_STATES] } } } },
        update: { $set: { 'pendingUploads.$[live].state': 'cancelRequested' } },
        arrayFilters: [{ 'live.state': { $in: [...LIVE_RESERVATION_STATES] } }],
      }),
    });
  }

  /**
   * Durable cancellation and cleanup of one reservation (plan §9.3 step 7). Unlink is
   * authorized only by the conditional cancelRequested(no writer) -> cleanupPending claim,
   * so no file is removed while a registered writer could still create it.
   */
  async function cancelAndCleanup(
    documentId: string,
    uploadId: string,
    storageKey: string,
    options: { writerId?: string; skipUnlink?: boolean } = {},
  ): Promise<'published' | 'removed' | 'deferred' | 'retained'> {
    await transition(documentId, {
      applied: (document) => {
        const entry = findEntry(document, uploadId);
        return !entry || entry.state === 'cancelRequested' || entry.state === 'cleanupPending';
      },
      build: (document) => {
        const entry = findEntry(document, uploadId);
        if (!entry || !(LIVE_RESERVATION_STATES as readonly string[]).includes(entry.state)) return null;
        return {
          filter: { pendingUploads: { $elemMatch: { id: uploadId, state: { $in: [...LIVE_RESERVATION_STATES] } } } },
          update: { $set: { 'pendingUploads.$[entry].state': 'cancelRequested' } },
          arrayFilters: [{ 'entry.id': uploadId }],
        };
      },
    });

    let current = await documents.findOne({ _id: documentId });
    let entry = findEntry(current, uploadId);
    if (!entry) return hasVersion(current, uploadId) ? 'published' : 'removed';

    // The writer acknowledges its own termination only after all file operations settled.
    if (options.writerId && entry.writerId === options.writerId) {
      await transition(documentId, {
        applied: (document) => findEntry(document, uploadId)?.writerId !== options.writerId,
        build: (document) => {
          const live = findEntry(document, uploadId);
          if (live?.state !== 'cancelRequested' || live.writerId !== options.writerId) return null;
          return {
            filter: { pendingUploads: { $elemMatch: { id: uploadId, state: 'cancelRequested', writerId: options.writerId } } },
            update: { $set: { 'pendingUploads.$[entry].writerId': null } },
            arrayFilters: [{ 'entry.id': uploadId }],
          };
        },
      });
    }

    const cleanupId = `${instanceId}:${randomUUID()}`;
    const claim = await transition(documentId, {
      applied: (document) => {
        const live = findEntry(document, uploadId);
        return live?.state === 'cleanupPending' && live.writerId === cleanupId;
      },
      build: (document) => {
        const live = findEntry(document, uploadId);
        if (live?.state !== 'cancelRequested' || live.writerId !== null) return null;
        return {
          filter: { pendingUploads: { $elemMatch: { id: uploadId, state: 'cancelRequested', writerId: null } } },
          update: { $set: { 'pendingUploads.$[entry].state': 'cleanupPending', 'pendingUploads.$[entry].writerId': cleanupId } },
          arrayFilters: [{ 'entry.id': uploadId }],
        };
      },
    });
    if (claim.status === 'rejected') return 'deferred';

    if (!options.skipUnlink) {
      try {
        await store.remove(storageKey);
      } catch (error) {
        logger.error({ event: 'upload_cleanup_unlink_failed', documentId, uploadId, errorName: (error as Error).name });
        return 'retained';
      }
    }

    await transition(documentId, {
      applied: (document) => !findEntry(document, uploadId),
      build: (document) => {
        const live = findEntry(document, uploadId);
        if (live?.state !== 'cleanupPending' || live.writerId !== cleanupId) return null;
        return {
          filter: { pendingUploads: { $elemMatch: { id: uploadId, state: 'cleanupPending', writerId: cleanupId } } },
          update: { $pull: { pendingUploads: { id: uploadId, state: 'cleanupPending', writerId: cleanupId } } },
        };
      },
    });

    // An abandoned creation leaves an invisible initializing parent; remove it only once
    // no version, reservation or writer remains.
    current = await documents.findOne({ _id: documentId });
    entry = findEntry(current, uploadId);
    if (current?.state === 'initializing' && current.versions.length === 0 && current.pendingUploads.length === 0) {
      await documents.deleteOne({
        _id: documentId,
        state: 'initializing',
        revision: current.revision,
        'versions.0': { $exists: false },
        'pendingUploads.0': { $exists: false },
      });
    }
    return 'removed';
  }

  // ---------------------------------------------------------------- DTOs

  async function userReferences(ids: string[]): Promise<Map<string, UserReference>> {
    const unique = [...new Set(ids)];
    const users = await database.users.find({ _id: { $in: unique } }, { projection: { displayName: 1 } }).toArray();
    return new Map(users.map((user) => [user._id, { id: user._id, displayName: user.displayName }]));
  }

  function toVersionSummary(version: VersionRecord): VersionSummary {
    return {
      id: version.id,
      number: version.number,
      originalFilename: version.originalFilename,
      size: version.size,
      sha256: version.sha256,
      uploadedBy: { id: version.uploadedById, displayName: version.uploadedByName },
      createdAt: version.createdAt.toISOString(),
    };
  }

  type SummarySource = Pick<
    DocumentRecord,
    '_id' | 'ownerId' | 'filename' | 'type' | 'latestSize' | 'latestVersionNumber' | 'createdAt' | 'updatedAt' | 'state' | 'userGrants' | 'groupGrants' | 'purgeAt' | 'deletedAt' | 'deletedByName'
  > & { latestVersion: VersionRecord | undefined };

  function toSummary(identity: Identity, source: SummarySource, owner: UserReference | undefined): DocumentSummary {
    const trashed = source.state === 'trashed';
    return {
      id: source._id,
      state: trashed ? 'trashed' : 'active',
      deletedAt: trashed && source.deletedAt ? source.deletedAt.toISOString() : null,
      deletedBy: trashed ? { displayName: source.deletedByName ?? 'Unknown user' } : null,
      purgeAt: trashed && source.purgeAt ? source.purgeAt.toISOString() : null,
      filename: source.filename,
      type: source.type,
      size: source.latestSize,
      owner: owner ?? { id: source.ownerId, displayName: 'Unknown user' },
      createdAt: source.createdAt.toISOString(),
      updatedAt: source.updatedAt.toISOString(),
      latestVersion: { id: source.latestVersion?.id ?? '', number: source.latestVersionNumber },
      capabilities: documentCapabilities(identity, source, clock.now()),
    };
  }

  async function toDetail(identity: Identity, document: DocumentRecord): Promise<DocumentDetail> {
    const owners = await userReferences([document.ownerId]);
    return {
      ...toSummary(identity, { ...document, latestVersion: document.versions.at(-1) }, owners.get(document.ownerId)),
      versionCount: document.versions.length,
    };
  }

  // ---------------------------------------------------------------- reads

  /** Authorized listing: one predicate drives the page and the count (plan §7.4). */
  async function list(identity: Identity, query: ListQuery): Promise<{ items: DocumentListItem[]; total: number }> {
    const now = clock.now();
    let match: Filter<DocumentRecord>;
    if (query.scope === 'trash') {
      // Owner/admin trash: unexpired trashed records the caller owns (admins: all).
      match = { ...visibilityFilter(identity, ['trashed']), purgeAt: { $gt: now } };
      if (identity.user.role !== 'admin') match.ownerId = identity.user.id;
    } else if (query.type) {
      // Tombstones are excluded from type-filtered results to prevent type inference.
      match = { ...visibilityFilter(identity, ['active']) };
    } else {
      match = { ...visibilityFilter(identity, ['active', 'trashed']), $and: [{ $or: [{ state: 'active' }, { purgeAt: { $gt: now } }] }] };
    }
    const search = query.q ? normalizeForSearch(query.q.trim()) : '';
    if (search) match.filenameNormalized = { $regex: escapeRegex(search) };
    if (query.type) match.type = query.type;
    const [result] = await documents
      .aggregate<{ items: SummarySource[]; total: { count: number }[] }>([
        { $match: match },
        {
          $facet: {
            items: [
              { $sort: { updatedAt: -1, _id: -1 } },
              { $skip: (query.page - 1) * query.limit },
              { $limit: query.limit },
              {
                $project: {
                  ownerId: 1,
                  filename: 1,
                  type: 1,
                  latestSize: 1,
                  latestVersionNumber: 1,
                  createdAt: 1,
                  updatedAt: 1,
                  state: 1,
                  userGrants: 1,
                  groupGrants: 1,
                  purgeAt: 1,
                  deletedAt: 1,
                  deletedByName: 1,
                  latestVersion: { $arrayElemAt: ['$versions', -1] },
                },
              },
            ],
            total: [{ $count: 'count' }],
          },
        },
      ])
      .toArray();
    const items = result?.items ?? [];
    const owners = await userReferences(items.map((item) => item.ownerId));
    return {
      items: items.map((item): DocumentListItem => {
        if (item.state === 'trashed' && query.scope !== 'trash') {
          return {
            id: item._id,
            state: 'deleted',
            filename: item.filename,
            deletedAt: (item.deletedAt ?? now).toISOString(),
            deletedBy: { displayName: item.deletedByName ?? 'Unknown user' },
          };
        }
        return toSummary(identity, item, owners.get(item.ownerId));
      }),
      total: result?.total[0]?.count ?? 0,
    };
  }

  // Trashed content is readable only by owners and admins; canDocument enforces it.
  const READABLE: DocumentState[] = ['active', 'trashed'];

  async function get(identity: Identity, documentId: string): Promise<DocumentDetail> {
    const document = await loadAuthorizedDocument(database, identity, documentId, 'view', clock.now(), READABLE);
    return toDetail(identity, document);
  }

  async function versions(identity: Identity, documentId: string): Promise<VersionSummary[]> {
    const document = await loadAuthorizedDocument(database, identity, documentId, 'readVersions', clock.now(), READABLE);
    return [...document.versions].sort((a, b) => b.number - a.number).map(toVersionSummary);
  }

  /** Only published versions of an authorized parent are downloadable (plan §9.3 step 5). */
  async function openVersion(identity: Identity, documentId: string, versionId: string) {
    const document = await loadAuthorizedDocument(database, identity, documentId, 'download', clock.now(), READABLE);
    const version = isUuid(versionId) ? document.versions.find((candidate) => candidate.id === versionId) : undefined;
    if (!version) throw versionNotFound();
    try {
      const file = await store.open(version.storageKey);
      return { ...file, filename: version.originalFilename, mimeType: version.mimeType, sha256: version.sha256 };
    } catch (error) {
      logger.error({ event: 'published_bytes_unavailable', documentId, versionId, errorName: (error as Error).name });
      throw storageUnavailable();
    }
  }

  // ---------------------------------------------------------------- uploads

  async function upload(input: UploadInput): Promise<UploadResult> {
    const { identity } = input;

    // 1. Admit: resolve current rights and capture the lifecycle generation before bytes.
    let documentId: string;
    let generation: number;
    let parentState: DocumentState;
    let requiredType: DocumentType | null;
    if (input.target.kind === 'append') {
      const parent = await loadAuthorizedDocument(database, identity, input.target.documentId, 'appendVersion', clock.now());
      documentId = parent._id;
      generation = parent.lifecycleGeneration;
      parentState = 'active';
      requiredType = parent.type;
    } else {
      if (!canGlobal(identity, 'createDocument')) throw forbidden('Your role cannot upload documents.');
      documentId = randomUUID();
      generation = 0;
      parentState = 'initializing';
      requiredType = null;
    }

    const release = slots.tryAcquire();
    if (!release) {
      throw new AppError(429, 'UPLOAD_CAPACITY', 'Too many uploads are in progress. Please retry shortly.', { 'Retry-After': '2' });
    }
    let outcome = 'rejected';
    let uploadId: string | null = null;
    try {
      // 2. Bounded body, then validation. Nothing touches the filesystem before this passes.
      const body = await input.readBody();
      const contentType = (input.contentType ?? '').split(';')[0]!.trim().toLowerCase();
      if (contentType !== 'application/octet-stream') {
        throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Uploads must be sent as application/octet-stream.');
      }
      const file = parseFileName(input.fileNameHeader);
      if (requiredType && file.type !== requiredType) {
        throw new AppError(415, 'VERSION_TYPE_MISMATCH', `New versions must be ${requiredType.toUpperCase()} files like the original.`);
      }
      validateContent(file.type, body);
      const sha256 = createHash('sha256').update(body).digest('hex');

      uploadId = randomUUID();
      const operation = {
        identity,
        documentId,
        uploadId,
        storageKey: randomUUID(),
        writerId: `${instanceId}:${randomUUID()}`,
        generation,
        parentState,
        file,
        body,
        sha256,
        signal: input.signal,
      };
      const result = await runUpload(operation);
      outcome = 'published';
      return result;
    } catch (error) {
      outcome = error instanceof AppError ? error.code : 'error';
      throw error;
    } finally {
      // Every awaited file and database step above has settled; release exactly once.
      release();
      hooks.onSettled?.({ documentId, uploadId, outcome });
    }
  }

  interface UploadOperation {
    identity: Identity;
    documentId: string;
    uploadId: string;
    storageKey: string;
    writerId: string;
    generation: number;
    parentState: DocumentState;
    file: { name: string; type: DocumentType };
    body: Buffer;
    sha256: string;
    signal: AbortSignal;
  }

  const cancelledError = () => conflict('UPLOAD_CANCELLED', 'The upload was cancelled before it could be saved.');

  async function runUpload(op: UploadOperation): Promise<UploadResult> {
    const { documentId, uploadId, storageKey, writerId, generation, parentState } = op;
    const hookCtx: UploadHookContext = { documentId, uploadId, signal: op.signal };
    const now = clock.now();
    const entry: PendingUploadRecord = {
      id: uploadId,
      storageKey,
      uploadedById: op.identity.user.id,
      createdAt: now,
      lifecycleGeneration: generation,
      state: 'reserved',
      writerId: null,
    };

    // 2. Reserve durably before any byte reaches the filesystem.
    if (parentState === 'initializing') {
      await insertInitializingParent(op, entry);
    } else {
      const reserved = await transition(documentId, {
        applied: (document) => !!findEntry(document, uploadId),
        build: (document) => {
          if (document.state !== 'active' || document.lifecycleGeneration !== generation) return null;
          if (BSON.calculateObjectSize(document) > METADATA_LIMIT_BYTES) return null;
          return { filter: { state: 'active', lifecycleGeneration: generation }, update: { $push: { pendingUploads: entry } } };
        },
      });
      if (reserved.status === 'rejected') {
        if (!reserved.document) throw documentNotFound();
        if (BSON.calculateObjectSize(reserved.document) > METADATA_LIMIT_BYTES) {
          throw conflict('DOCUMENT_METADATA_LIMIT', 'This document cannot accept more versions.');
        }
        throw conflict('DOCUMENT_STATE_CHANGED', 'The document changed while uploading. Please retry.');
      }
    }

    if (op.signal.aborted) {
      await cancelAndCleanup(documentId, uploadId, storageKey);
      throw cancelledError();
    }

    // 3. Register before creating: only a confirmed writer may create the file.
    await hooks.beforeRegister?.(hookCtx);
    const registered = await transition(documentId, {
      applied: (document) => {
        const live = findEntry(document, uploadId);
        return live?.state === 'writing' && live.writerId === writerId;
      },
      build: (document) => {
        const live = findEntry(document, uploadId);
        if (live?.state !== 'reserved' || live.writerId !== null || live.lifecycleGeneration !== generation) return null;
        if (document.state !== parentState || document.lifecycleGeneration !== generation) return null;
        return {
          filter: {
            state: parentState,
            lifecycleGeneration: generation,
            pendingUploads: { $elemMatch: { id: uploadId, state: 'reserved', writerId: null, lifecycleGeneration: generation } },
          },
          update: { $set: { 'pendingUploads.$[entry].state': 'writing', 'pendingUploads.$[entry].writerId': writerId } },
          arrayFilters: [{ 'entry.id': uploadId }],
        };
      },
    });
    if (registered.status === 'rejected') {
      // Cancellation won: no file was or can be created by this operation.
      await cancelAndCleanup(documentId, uploadId, storageKey);
      throw cancelledError();
    }

    // 4. Write and settle while holding writer ownership.
    await hooks.beforeFileCreate?.(hookCtx);
    let writeError: unknown = null;
    if (!op.signal.aborted) {
      try {
        await store.write(storageKey, op.body);
      } catch (error) {
        writeError = error;
      }
    }
    if (writeError || op.signal.aborted) {
      const exists = (writeError as NodeJS.ErrnoException | null)?.code === 'EEXIST';
      if (exists) logger.error({ event: 'storage_key_collision', documentId, uploadId });
      // Never unlink a pre-existing file this operation did not create.
      await cancelAndCleanup(documentId, uploadId, storageKey, { writerId, skipUnlink: exists });
      if (writeError) {
        logger.error({ event: 'upload_write_failed', documentId, uploadId, errorName: (writeError as Error).name });
        throw storageUnavailable();
      }
      throw cancelledError();
    }

    const ready = await transition(documentId, {
      applied: (document) => findEntry(document, uploadId)?.state === 'ready' || hasVersion(document, uploadId),
      build: (document) => {
        const live = findEntry(document, uploadId);
        if (live?.state !== 'writing' || live.writerId !== writerId || live.lifecycleGeneration !== generation) return null;
        if (document.state !== parentState || document.lifecycleGeneration !== generation) return null;
        return {
          filter: {
            state: parentState,
            lifecycleGeneration: generation,
            pendingUploads: { $elemMatch: { id: uploadId, state: 'writing', writerId, lifecycleGeneration: generation } },
          },
          update: { $set: { 'pendingUploads.$[entry].state': 'ready', 'pendingUploads.$[entry].writerId': null } },
          arrayFilters: [{ 'entry.id': uploadId }],
        };
      },
    });
    if (ready.status === 'rejected') {
      // Cancellation won while writing: acknowledge termination, then durable cleanup.
      await cancelAndCleanup(documentId, uploadId, storageKey, { writerId });
      throw cancelledError();
    }
    await hooks.afterReady?.(hookCtx);

    // 5-6. Reauthorize and publish with bounded contention retries.
    return publish(op, hookCtx);
  }

  async function insertInitializingParent(op: UploadOperation, entry: PendingUploadRecord): Promise<void> {
    const now = clock.now();
    const parent: DocumentRecord = {
      _id: op.documentId,
      ownerId: op.identity.user.id,
      filename: op.file.name,
      filenameNormalized: normalizeForSearch(op.file.name),
      type: op.file.type,
      latestSize: 0,
      latestVersionNumber: 0,
      createdAt: now,
      updatedAt: now,
      state: 'initializing',
      revision: 0,
      lifecycleGeneration: 0,
      versions: [],
      pendingUploads: [entry],
      userGrants: [],
      groupGrants: [],
      links: [],
      linkGeneration: 0,
      deletedAt: null,
      deletedById: null,
      deletedByName: null,
      purgeAt: null,
    };
    try {
      await documents.insertOne(parent);
    } catch (error) {
      if (!isDatabaseUnavailable(error)) throw error;
      // Unknown outcome: the fresh ID makes the record identifiable; never upsert.
      const existing = await documents.findOne({ _id: op.documentId });
      if (!findEntry(existing, op.uploadId)) throw error;
    }
  }

  async function publish(op: UploadOperation, hookCtx: UploadHookContext): Promise<UploadResult> {
    const { documentId, uploadId, storageKey, generation, parentState } = op;
    for (let attempt = 0; attempt <= PUBLISH_RETRIES; attempt += 1) {
      if (attempt > 0) await sleep(2 + Math.random() * 10);
      if (op.signal.aborted) {
        const result = await cancelAndCleanup(documentId, uploadId, storageKey);
        if (result === 'published') return publishedResult(op);
        throw cancelledError();
      }

      const now = clock.now();
      const identity = await resolveIdentity(database, op.identity.sessionId, now);
      const document = await documents.findOne({ _id: documentId });
      if (hasVersion(document, uploadId)) return publishedResult(op, identity ?? op.identity);
      const entry = findEntry(document, uploadId);
      if (!document || entry?.state !== 'ready' || entry.writerId !== null) {
        await cancelAndCleanup(documentId, uploadId, storageKey);
        throw cancelledError();
      }

      // Reauthorize against the live session, role, groups and parent.
      let denial: AppError | null = null;
      if (!identity) denial = unauthenticated();
      else if (parentState === 'initializing') {
        if (!canGlobal(identity, 'createDocument') || document.ownerId !== identity.user.id) {
          denial = forbidden('Your role cannot upload documents.');
        }
      } else if (!canDocument(identity, document, 'view', now)) denial = documentNotFound();
      else if (!canDocument(identity, document, 'appendVersion', now)) denial = forbidden();
      if (!denial && (document.state !== parentState || document.lifecycleGeneration !== generation || entry.lifecycleGeneration !== generation)) {
        denial = conflict('DOCUMENT_STATE_CHANGED', 'The document changed while uploading. Please retry.');
      }
      if (denial || !identity) {
        const result = await cancelAndCleanup(documentId, uploadId, storageKey);
        if (result === 'published') return publishedResult(op);
        throw denial ?? unauthenticated();
      }

      const number = document.latestVersionNumber + 1;
      const version: VersionRecord = {
        id: uploadId,
        number,
        storageKey,
        originalFilename: op.file.name,
        size: op.body.length,
        mimeType: mimeTypeFor(op.file.type),
        sha256: op.sha256,
        uploadedById: identity.user.id,
        uploadedByName: identity.user.displayName,
        createdAt: now,
      };
      const set: Partial<DocumentRecord> = { latestVersionNumber: number, latestSize: op.body.length, updatedAt: now };
      if (parentState === 'initializing') set.state = 'active';

      let committed = false;
      try {
        await hooks.beforePublishWrite?.({ ...hookCtx, attempt, observedRevision: document.revision });
        const result = await documents.updateOne(
          {
            _id: documentId,
            revision: document.revision,
            state: parentState,
            lifecycleGeneration: generation,
            'versions.id': { $ne: uploadId },
            pendingUploads: { $elemMatch: { id: uploadId, state: 'ready', writerId: null, lifecycleGeneration: generation } },
          },
          {
            $push: { versions: version },
            $pull: { pendingUploads: { id: uploadId } },
            $set: set,
            $inc: { revision: 1 },
          },
        );
        committed = result.modifiedCount === 1;
        await hooks.afterPublishWrite?.({ ...hookCtx, attempt, committed });
      } catch (error) {
        if (!isDatabaseUnavailable(error)) throw error;
        return reconcileAmbiguousPublication(op, error);
      }
      if (committed) return publishedResult(op, identity);
      // Ordinary revision conflict: reload, reauthorize and retry with the same ID and bytes.
    }
    const result = await cancelAndCleanup(documentId, uploadId, storageKey);
    if (result === 'published') return publishedResult(op);
    throw conflict('UPLOAD_CONFLICT', 'The document was busy and the upload was not saved. Please retry.');
  }

  /**
   * The publication outcome is unknown. A read that shows no version is not enough:
   * cancellation must win conditionally before any unlink (plan §9.3 failure table).
   */
  async function reconcileAmbiguousPublication(op: UploadOperation, cause: unknown): Promise<UploadResult> {
    try {
      const result = await cancelAndCleanup(op.documentId, op.uploadId, op.storageKey);
      if (result === 'published') return publishedResult(op);
    } catch (error) {
      if (!isDatabaseUnavailable(error)) throw error;
      // Database still unreachable: durable reservation and bytes remain for recovery.
    }
    logger.error({ event: 'upload_publication_unconfirmed', documentId: op.documentId, uploadId: op.uploadId, errorName: (cause as Error).name });
    throw new AppError(503, 'UPLOAD_NOT_CONFIRMED', 'The upload could not be confirmed. Please check the document and retry.');
  }

  async function publishedResult(op: UploadOperation, identity: Identity = op.identity): Promise<UploadResult> {
    const document = await documents.findOne({ _id: op.documentId });
    const version = document?.versions.find((candidate) => candidate.id === op.uploadId);
    if (!document || !version) throw conflict('UPLOAD_CANCELLED', 'The upload was not saved.');
    return { document: await toDetail(identity, document), version: toVersionSummary(version) };
  }

  // ---------------------------------------------------------------- trash lifecycle (plan §10)

  const TRASH_MS = 7 * 24 * 60 * 60 * 1000;
  const LIVE_FILTER = [{ 'live.state': { $in: [...LIVE_RESERVATION_STATES] } }];
  const stateChanged = () => conflict('DOCUMENT_STATE_CHANGED', 'The document changed. Please refresh and retry.');

  /** Cleans every cancelled reservation whose writer has settled. True when none remain. */
  async function cleanupCancelled(documentId: string): Promise<boolean> {
    const document = await documents.findOne({ _id: documentId });
    for (const entry of document?.pendingUploads ?? []) {
      if (entry.state === 'cancelRequested' && entry.writerId === null) {
        await cancelAndCleanup(documentId, entry.id, entry.storageKey);
      }
    }
    const after = await documents.findOne({ _id: documentId });
    return !after || after.pendingUploads.length === 0;
  }

  /**
   * Soft delete: one conditional active-state write (revision-guarded) that records the
   * actor, sets purgeAt, increments revision, lifecycle and link generations and cancels
   * unpublished reservations while preserving live writer IDs (plan §10.2).
   */
  async function softDelete(identity: Identity, documentId: string): Promise<void> {
    for (let attempt = 0; attempt < TRANSITION_ATTEMPTS; attempt += 1) {
      const now = clock.now();
      const document = await loadAuthorizedDocument(database, identity, documentId, 'softDelete', now);
      const result = await documents.updateOne(
        { _id: document._id, state: 'active', revision: document.revision },
        {
          $set: {
            state: 'trashed',
            deletedAt: now,
            deletedById: identity.user.id,
            deletedByName: identity.user.displayName,
            purgeAt: new Date(now.getTime() + TRASH_MS),
            'pendingUploads.$[live].state': 'cancelRequested',
          },
          $inc: { revision: 1, lifecycleGeneration: 1, linkGeneration: 1 },
        },
        { arrayFilters: LIVE_FILTER },
      );
      if (result.modifiedCount === 1) {
        await cleanupCancelled(document._id);
        return;
      }
      await sleep(1 + Math.random() * 4);
    }
    throw stateChanged();
  }

  /** Exact restore before purgeAt; never resets generations or revives links (plan §10.4). */
  async function restore(identity: Identity, documentId: string): Promise<DocumentDetail> {
    for (let attempt = 0; attempt < TRANSITION_ATTEMPTS; attempt += 1) {
      const now = clock.now();
      const document = await loadAuthorizedDocument(database, identity, documentId, 'restore', now, ['trashed']);
      const result = await documents.updateOne(
        { _id: document._id, state: 'trashed', revision: document.revision, purgeAt: { $gt: now } },
        { $set: { state: 'active', deletedAt: null, deletedById: null, deletedByName: null, purgeAt: null }, $inc: { revision: 1 } },
      );
      if (result.modifiedCount === 1) return get(identity, document._id);
      await sleep(1 + Math.random() * 4);
    }
    throw stateChanged();
  }

  /**
   * Finishes a claimed purge: waits for writers and cleanup, removes published files
   * idempotently, then deletes metadata conditionally. 'pending' keeps work for retry.
   */
  async function finishPurge(documentId: string): Promise<'removed' | 'pending'> {
    await cleanupCancelled(documentId);
    const document = await documents.findOne({ _id: documentId, state: 'purging' });
    if (!document) return 'removed';
    if (document.pendingUploads.length > 0) return 'pending';
    for (const version of document.versions) {
      try {
        await store.remove(version.storageKey);
      } catch (error) {
        logger.error({ event: 'purge_unlink_failed', documentId, versionId: version.id, errorName: (error as Error).name });
        return 'pending';
      }
    }
    const removed = await documents.deleteOne({ _id: documentId, state: 'purging', revision: document.revision, 'pendingUploads.0': { $exists: false } });
    if (removed.deletedCount === 1) return 'removed';
    return (await documents.findOne({ _id: documentId })) ? 'pending' : 'removed';
  }

  /** Authorized permanent delete: conditional trashed -> purging claim against restore. */
  async function permanentDelete(identity: Identity, documentId: string): Promise<'removed' | 'pending'> {
    for (let attempt = 0; attempt < TRANSITION_ATTEMPTS; attempt += 1) {
      const now = clock.now();
      const document = await loadAuthorizedDocument(database, identity, documentId, 'purge', now, ['trashed']);
      const result = await documents.updateOne(
        { _id: document._id, state: 'trashed', revision: document.revision, purgeAt: { $gt: now } },
        { $set: { state: 'purging', 'pendingUploads.$[live].state': 'cancelRequested' }, $inc: { revision: 1 } },
        { arrayFilters: LIVE_FILTER },
      );
      if (result.modifiedCount === 1) return finishPurge(document._id);
      await sleep(1 + Math.random() * 4);
    }
    throw stateChanged();
  }

  let purgeRun: Promise<void> | null = null;

  /** Single-flight purge cycle: claims expired trash and resumes interrupted purges. */
  function runPurgeCycle(): Promise<void> {
    purgeRun ??= (async () => {
      const now = clock.now();
      const expired = await documents.find({ state: 'trashed', purgeAt: { $lte: now } }, { projection: { _id: 1 } }).limit(100).toArray();
      for (const { _id } of expired) {
        await documents.updateOne(
          { _id, state: 'trashed', purgeAt: { $lte: now } },
          { $set: { state: 'purging', 'pendingUploads.$[live].state': 'cancelRequested' }, $inc: { revision: 1 } },
          { arrayFilters: LIVE_FILTER },
        );
      }
      const purging = await documents.find({ state: 'purging' }, { projection: { _id: 1 } }).limit(100).toArray();
      for (const { _id } of purging) {
        try {
          await finishPurge(_id);
        } catch (error) {
          logger.error({ event: 'purge_failed', documentId: _id, errorName: (error as Error).name });
        }
      }
    })().finally(() => {
      purgeRun = null;
    });
    return purgeRun;
  }

  /**
   * Startup recovery. Callers must hold exclusive process ownership first (plan §9.4):
   * only then can predecessor writers and cleanup claimants be treated as stopped.
   */
  async function recover(): Promise<{ documents: number }> {
    const affected = await documents.find({ 'pendingUploads.0': { $exists: true } }, { projection: { _id: 1 } }).toArray();
    for (const { _id } of affected) {
      for (let attempt = 0; attempt < TRANSITION_ATTEMPTS; attempt += 1) {
        const document = await documents.findOne({ _id });
        if (!document || document.pendingUploads.length === 0) break;
        const result = await documents.updateOne(
          { _id, revision: document.revision },
          { $set: { 'pendingUploads.$[].state': 'cancelRequested', 'pendingUploads.$[].writerId': null }, $inc: { revision: 1 } },
        );
        if (result.modifiedCount === 1) break;
      }
      await cleanupCancelled(_id);
    }
    await runPurgeCycle();
    return { documents: affected.length };
  }

  return {
    list,
    get,
    versions,
    openVersion,
    upload,
    cancelUnpublished,
    cancelAndCleanup,
    softDelete,
    restore,
    permanentDelete,
    runPurgeCycle,
    recover,
  };
}

export type DocumentService = ReturnType<typeof createDocumentService>;
