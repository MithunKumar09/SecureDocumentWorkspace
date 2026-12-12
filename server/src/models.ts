import type { DocumentType, UserRole } from '../../shared/contracts.js';

// MongoDB record shapes (plan §7.1). IDs are application-generated UUID strings;
// dates are BSON UTC dates. These types never leave the server: routes project DTOs.

export interface UserRecord {
  _id: string;
  username: string;
  displayName: string;
  passwordHash: string;
  role: UserRole;
  createdAt: Date;
  updatedAt: Date;
}

export interface SessionRecord {
  /** SHA-256 digest of the opaque session token. The raw token is never stored. */
  _id: string;
  userId: string;
  createdAt: Date;
  expiresAt: Date;
}

export interface GroupRecord {
  _id: string;
  name: string;
  nameNormalized: string;
  memberIds: string[];
  createdAt: Date;
  updatedAt: Date;
}

export type DocumentState = 'initializing' | 'active' | 'trashed' | 'purging';
export type GrantLevel = 'view' | 'edit';

export interface VersionRecord {
  /** Equal to the upload reservation ID that produced it. */
  id: string;
  number: number;
  storageKey: string;
  originalFilename: string;
  size: number;
  mimeType: string;
  sha256: string;
  uploadedById: string;
  uploadedByName: string;
  createdAt: Date;
}

export type PendingUploadState = 'reserved' | 'writing' | 'ready' | 'cancelRequested' | 'cleanupPending';

export interface PendingUploadRecord {
  id: string;
  storageKey: string;
  uploadedById: string;
  createdAt: Date;
  lifecycleGeneration: number;
  state: PendingUploadState;
  /**
   * Live owner of the reservation's file operations: the registered writer while
   * `writing` (and while a cancelled writer settles), or the single cleanup claimant
   * while `cleanupPending`. Format `<processInstanceId>:<operationId>`.
   */
  writerId: string | null;
}

export interface GrantRecord {
  targetId: string;
  level: GrantLevel;
  grantedBy: string;
  grantedAt: Date;
}

export interface LinkRecord {
  id: string;
  tokenHash: string;
  creatorId: string;
  versionId: string;
  generation: number;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}

export interface DocumentRecord {
  _id: string;
  ownerId: string;
  filename: string;
  filenameNormalized: string;
  type: DocumentType;
  latestSize: number;
  latestVersionNumber: number;
  createdAt: Date;
  updatedAt: Date;
  state: DocumentState;
  revision: number;
  lifecycleGeneration: number;
  versions: VersionRecord[];
  pendingUploads: PendingUploadRecord[];
  userGrants: GrantRecord[];
  groupGrants: GrantRecord[];
  links: LinkRecord[];
  linkGeneration: number;
  deletedAt: Date | null;
  deletedById: string | null;
  deletedByName: string | null;
  purgeAt: Date | null;
}
