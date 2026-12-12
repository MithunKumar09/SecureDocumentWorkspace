import { DOCUMENT_TYPES, MAX_FILE_BYTES, type DocumentType } from '../../shared/contracts.js';
import { AppError, badRequest } from './errors.js';

// Upload validation and bounded upload slots (plan §9.2).

export const UNSUPPORTED_MESSAGE = 'Only PDF, CSV and TXT files up to 5 MB are accepted.';

const unsupported = (message: string) => new AppError(415, 'UNSUPPORTED_FILE', message);
const invalidName = (message = 'The file name is not valid.') => badRequest('INVALID_FILE_NAME', message);

const WINDOWS_RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;
const CONTROL_OR_BIDI = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/;
const UNSAFE_CHARS = /[\\/<>:"|?*]/;

const MIME_TYPES: Record<DocumentType, string> = {
  pdf: 'application/pdf',
  csv: 'text/csv; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
};

export function mimeTypeFor(type: DocumentType): string {
  return MIME_TYPES[type];
}

/**
 * Decodes the percent-encoded X-File-Name header exactly once and validates it as a
 * display name. Names never reach the filesystem; these rules prevent traversal-looking,
 * spoofed or platform-unsafe names from being stored or offered back as downloads.
 */
export function parseFileName(header: string | undefined): { name: string; type: DocumentType } {
  if (!header) throw invalidName('A file name is required.');
  if (header.length > 1024 || !/^[\x20-\x7e]+$/.test(header)) throw invalidName();
  let decoded: string;
  try {
    decoded = decodeURIComponent(header);
  } catch {
    throw invalidName();
  }
  const name = decoded.normalize('NFC');
  if (name.length === 0 || [...name].length > 255) throw invalidName('File names must be 1-255 characters.');
  if (name !== name.trim() || name.endsWith('.') || name === '.' || name === '..') throw invalidName();
  if (CONTROL_OR_BIDI.test(name) || UNSAFE_CHARS.test(name) || WINDOWS_RESERVED.test(name)) throw invalidName();
  const dot = name.lastIndexOf('.');
  if (dot <= 0) throw unsupported(UNSUPPORTED_MESSAGE);
  const extension = name.slice(dot + 1).toLowerCase();
  const type = DOCUMENT_TYPES.find((candidate) => candidate === extension);
  if (!type) throw unsupported(UNSUPPORTED_MESSAGE);
  return { name, type };
}

/**
 * Format screening for the declared type. This cannot prove a PDF is safe or a CSV is
 * semantically valid; it rejects obviously mismatched or binary content.
 */
export function validateContent(type: DocumentType, data: Buffer): void {
  if (data.length === 0) throw badRequest('EMPTY_FILE', 'The file is empty.');
  if (data.length > MAX_FILE_BYTES) throw new AppError(413, 'FILE_TOO_LARGE', UNSUPPORTED_MESSAGE);
  if (type === 'pdf') {
    if (data.subarray(0, 5).toString('latin1') !== '%PDF-') throw unsupported('The file is not a valid PDF document.');
    if (!data.subarray(Math.max(0, data.length - 1024)).toString('latin1').includes('%%EOF')) {
      throw unsupported('The PDF document appears to be incomplete.');
    }
    return;
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    throw unsupported(`${type.toUpperCase()} files must be UTF-8 text.`);
  }
  if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(text)) {
    throw unsupported('The file appears to contain binary content.');
  }
}

/**
 * Bounded per-process upload slots. A slot is acquired after authentication and
 * authorization and before buffering; its release function is idempotent so a slot is
 * returned exactly once whatever path the operation takes.
 */
export class UploadSlots {
  private inUse = 0;
  constructor(readonly capacity: number) {}

  get available(): number {
    return this.capacity - this.inUse;
  }

  tryAcquire(): (() => void) | null {
    if (this.inUse >= this.capacity) return null;
    this.inUse += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.inUse -= 1;
    };
  }
}
