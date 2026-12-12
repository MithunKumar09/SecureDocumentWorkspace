import {
  MongoNetworkError,
  MongoNotConnectedError,
  MongoServerSelectionError,
  MongoTopologyClosedError,
} from 'mongodb';

export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const unauthenticated = () => new AppError(401, 'UNAUTHENTICATED', 'Authentication required.');
export const forbidden = (message = 'You do not have permission to perform this action.') =>
  new AppError(403, 'FORBIDDEN', message);
// Missing and inaccessible documents share one body so existence never leaks (plan §6.5).
export const documentNotFound = () => new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found.');
export const versionNotFound = () => new AppError(404, 'VERSION_NOT_FOUND', 'Version not found.');
export const badRequest = (code: string, message: string) => new AppError(400, code, message);
export const conflict = (code: string, message: string) => new AppError(409, code, message);
export const databaseUnavailable = () =>
  new AppError(503, 'DATABASE_UNAVAILABLE', 'The service is temporarily unavailable. Please retry.');
export const storageUnavailable = () =>
  new AppError(503, 'STORAGE_UNAVAILABLE', 'File storage is temporarily unavailable. Please retry.');

/** True for driver errors where the database outcome is unknown or unreachable. */
export function isDatabaseUnavailable(error: unknown): boolean {
  return (
    error instanceof MongoNetworkError ||
    error instanceof MongoServerSelectionError ||
    error instanceof MongoNotConnectedError ||
    error instanceof MongoTopologyClosedError
  );
}
