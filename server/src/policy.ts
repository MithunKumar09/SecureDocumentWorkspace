import type { Filter } from 'mongodb';
import type { DocumentCapabilities, GlobalCapabilities, PublicUser } from '../../shared/contracts.js';
import type { Database } from './db.js';
import { documentNotFound, forbidden } from './errors.js';
import type { DocumentRecord, DocumentState, GrantLevel, GrantRecord, UserRecord } from './models.js';

// Central authorization policy (plan §6). Every business route resolves the live identity,
// loads documents only through `visibilityFilter`, and decides actions only through
// `canDocument` / `canGlobal`. The browser receives capabilities for presentation only.

export interface Identity {
  /** SHA-256 digest of the session token (the session record key). */
  sessionId: string;
  user: PublicUser;
  groupIds: string[];
}

export type DocumentAction =
  | 'view'
  | 'download'
  | 'readVersions'
  | 'appendVersion'
  | 'grantView'
  | 'grantEdit'
  | 'revokeGrant'
  | 'manageLinks'
  | 'softDelete'
  | 'seeDeletionNotice'
  | 'readTrashedContent'
  | 'restore'
  | 'purge';

export type GlobalAction = 'createDocument' | 'changeRoles' | 'manageGroups';

export type EffectiveLevel = 'none' | GrantLevel;

/** The subset of a document record the policy needs. */
export type PolicyDocument = Pick<DocumentRecord, 'ownerId' | 'state' | 'userGrants' | 'groupGrants' | 'purgeAt'>;

export function toPublicUser(user: UserRecord): PublicUser {
  return { id: user._id, username: user.username, displayName: user.displayName, role: user.role };
}

/**
 * Resolves the caller from the database on every request: session existence and expiry,
 * the user's current role and current group memberships. Returns null when any part is
 * missing or expired. Never relies on TTL timing or cached claims.
 */
export async function resolveIdentity(database: Database, sessionId: string, now: Date): Promise<Identity | null> {
  const session = await database.sessions.findOne({ _id: sessionId });
  if (!session) return null;
  if (session.expiresAt.getTime() <= now.getTime()) {
    await database.sessions.deleteOne({ _id: sessionId });
    return null;
  }
  const user = await database.users.findOne({ _id: session.userId });
  if (!user) return null;
  const groups = await database.groups.find({ memberIds: user._id }, { projection: { _id: 1 } }).toArray();
  return { sessionId, user: toPublicUser(user), groupIds: groups.map((group) => group._id) };
}

// ------------------------------------------------------------ grant calculation

const LEVEL_RANK: Record<EffectiveLevel, number> = { none: 0, view: 1, edit: 2 };

function maxLevel(a: EffectiveLevel, b: EffectiveLevel): EffectiveLevel {
  return LEVEL_RANK[b] > LEVEL_RANK[a] ? b : a;
}

/** effectiveGrant = max(direct grant, grants from all current groups), none < view < edit (plan §6.2). */
export function effectiveGrant(identity: Identity, document: Pick<DocumentRecord, 'userGrants' | 'groupGrants'>): EffectiveLevel {
  let level: EffectiveLevel = 'none';
  const groups = new Set(identity.groupIds);
  for (const grant of document.userGrants as GrantRecord[]) {
    if (grant.targetId === identity.user.id) level = maxLevel(level, grant.level);
  }
  for (const grant of document.groupGrants as GrantRecord[]) {
    if (groups.has(grant.targetId)) level = maxLevel(level, grant.level);
  }
  return level;
}

function isTrashExpired(document: PolicyDocument, now: Date): boolean {
  return document.purgeAt !== null && document.purgeAt.getTime() <= now.getTime();
}

/**
 * Single decision point for document actions (plan §6.3). Ownership grants visibility;
 * the current role caps mutations, so a demoted owner or a viewer with an edit grant is
 * read-only. Initializing and purging records are invisible to everyone.
 */
export function canDocument(identity: Identity, document: PolicyDocument, action: DocumentAction, now: Date): boolean {
  const role = identity.user.role;
  const isAdmin = role === 'admin';
  const isOwner = document.ownerId === identity.user.id;
  const isEditorOwner = role === 'editor' && isOwner;
  const grant = effectiveGrant(identity, document);
  const canSee = isAdmin || isOwner || grant !== 'none';

  if (document.state === 'active') {
    switch (action) {
      case 'view':
      case 'download':
      case 'readVersions':
        return canSee;
      case 'appendVersion':
        return role !== 'viewer' && (isAdmin || isOwner || grant === 'edit');
      case 'grantView':
      case 'revokeGrant':
      case 'manageLinks':
      case 'softDelete':
        return isAdmin || isEditorOwner;
      case 'grantEdit':
        return isAdmin;
      default:
        return false;
    }
  }

  if (document.state === 'trashed') {
    // At the seven-day deadline deny visibility, content and restore even before physical removal.
    if (isTrashExpired(document, now)) return false;
    switch (action) {
      case 'seeDeletionNotice':
        return canSee;
      case 'view':
      case 'download':
      case 'readVersions':
      case 'readTrashedContent':
        return isAdmin || isOwner;
      case 'restore':
      case 'purge':
        return isAdmin || isEditorOwner;
      default:
        return false;
    }
  }

  return false;
}

export function canGlobal(identity: Identity, action: GlobalAction): boolean {
  switch (action) {
    case 'createDocument':
      return identity.user.role === 'admin' || identity.user.role === 'editor';
    case 'changeRoles':
    case 'manageGroups':
      return identity.user.role === 'admin';
    default:
      return false;
  }
}

export function globalCapabilities(identity: Identity): GlobalCapabilities {
  return { createDocument: canGlobal(identity, 'createDocument'), administer: canGlobal(identity, 'changeRoles') };
}

export function documentCapabilities(identity: Identity, document: PolicyDocument, now: Date): DocumentCapabilities {
  const can = (action: DocumentAction) => canDocument(identity, document, action, now);
  return {
    download: can('download'),
    readVersions: can('readVersions'),
    appendVersion: can('appendVersion'),
    grantView: can('grantView'),
    grantEdit: can('grantEdit'),
    revokeGrant: can('revokeGrant'),
    manageLinks: can('manageLinks'),
    softDelete: can('softDelete'),
    restore: can('restore'),
    purge: can('purge'),
  };
}

// ------------------------------------------------------------ database predicates

/**
 * Shared visibility predicate used for lists, counts, search and direct lookups so the
 * same rule hides a document everywhere (plan §§4.2, 7.4). Admins see every record in the
 * requested states; everyone else needs ownership, a direct grant or a current-group grant.
 */
export function visibilityFilter(identity: Identity, states: DocumentState[]): Filter<DocumentRecord> {
  const stateFilter: Filter<DocumentRecord> = states.length === 1 ? { state: states[0]! } : { state: { $in: states } };
  if (identity.user.role === 'admin') return stateFilter;
  const access: Filter<DocumentRecord>[] = [{ ownerId: identity.user.id }, { 'userGrants.targetId': identity.user.id }];
  if (identity.groupIds.length > 0) access.push({ 'groupGrants.targetId': { $in: identity.groupIds } });
  return { ...stateFilter, $or: access };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/**
 * Loads a document for an action. Invisible, malformed or missing IDs all produce the same
 * 404; a visible document with a forbidden action produces 403 (plan §6.5).
 */
export async function loadAuthorizedDocument(
  database: Database,
  identity: Identity,
  documentId: string,
  action: DocumentAction,
  now: Date,
  states: DocumentState[] = ['active'],
): Promise<DocumentRecord> {
  if (!isUuid(documentId)) throw documentNotFound();
  const document = await database.documents.findOne({ _id: documentId, ...visibilityFilter(identity, states) });
  if (!document || !canDocument(identity, document, 'view', now)) throw documentNotFound();
  if (!canDocument(identity, document, action, now)) throw forbidden();
  return document;
}
