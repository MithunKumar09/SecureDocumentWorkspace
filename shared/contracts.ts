// Contracts shared by the React client and the Express API (plan §12).
// Types only describe transport shapes; every decision is made on the server.

export const API_BASE = '/api/v1';
export const CSRF_HEADER = 'X-CSRF-Protection';
export const FILE_NAME_HEADER = 'X-File-Name';

/** Inclusive upload limit, decimal megabytes: 5 MB = 5,000,000 bytes. */
export const MAX_FILE_BYTES = 5_000_000;
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
export const MAX_SEARCH_LENGTH = 100;

export const DOCUMENT_TYPES = ['pdf', 'csv', 'txt'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const USER_ROLES = ['admin', 'editor', 'viewer'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
}

export interface GlobalCapabilities {
  createDocument: boolean;
  administer: boolean;
}

export interface SessionInfo {
  user: PublicUser;
  capabilities: GlobalCapabilities;
}

export interface DocumentCapabilities {
  download: boolean;
  readVersions: boolean;
  appendVersion: boolean;
  grantView: boolean;
  grantEdit: boolean;
  revokeGrant: boolean;
  manageLinks: boolean;
  softDelete: boolean;
  restore: boolean;
  purge: boolean;
}

export interface UserReference {
  id: string;
  displayName: string;
}

export interface VersionSummary {
  id: string;
  number: number;
  originalFilename: string;
  size: number;
  sha256: string;
  uploadedBy: UserReference;
  createdAt: string;
}

/** Minimal shared deletion notice (plan §7.4): no type, size, versions, grants or links. */
export interface TombstoneSummary {
  id: string;
  state: 'deleted';
  filename: string;
  deletedAt: string;
  deletedBy: { displayName: string };
}

export type DocumentListItem = DocumentSummary | TombstoneSummary;

export interface GrantSummary {
  kind: 'user' | 'group';
  targetId: string;
  name: string;
  level: 'view' | 'edit';
  grantedAt: string;
}

export const LINK_DURATIONS_MINUTES = [1, 15, 60, 1440] as const;

export interface LinkSummary {
  id: string;
  versionId: string;
  versionNumber: number;
  createdAt: string;
  expiresAt: string;
}

export interface PublicLinkInfo {
  filename: string;
  type: DocumentType;
  size: number;
  expiresAt: string;
  serverTime: string;
}

export interface GroupSummary {
  id: string;
  name: string;
  members: UserReference[];
}

export interface DocumentSummary {
  id: string;
  state: 'active' | 'trashed';
  deletedAt: string | null;
  deletedBy: { displayName: string } | null;
  purgeAt: string | null;
  filename: string;
  type: DocumentType;
  size: number;
  owner: UserReference;
  createdAt: string;
  updatedAt: string;
  latestVersion: { id: string; number: number };
  capabilities: DocumentCapabilities;
}

export interface DocumentDetail extends DocumentSummary {
  versionCount: number;
}

export interface UploadResult {
  document: DocumentDetail;
  version: VersionSummary;
}

export interface Pagination {
  page: number;
  limit: number;
  total: number;
}

export interface ApiSuccess<T> {
  data: T;
}

export interface ApiPage<T> {
  data: T[];
  pagination: Pagination;
}

export interface ApiErrorBody {
  error: { code: string; message: string; requestId: string };
}
