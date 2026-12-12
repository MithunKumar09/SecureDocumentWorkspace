import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { LINK_DURATIONS_MINUTES, type LinkSummary, type PublicLinkInfo } from '../../../shared/contracts.js';
import type { Clock, Logger } from '../config.js';
import type { Database } from '../db.js';
import { AppError, badRequest, conflict, storageUnavailable } from '../errors.js';
import type { DocumentRecord, LinkRecord } from '../models.js';
import { isUuid, loadAuthorizedDocument } from '../policy.js';
import { digestToken, generateToken, getIdentity } from '../security.js';
import type { FileStore } from '../storage.js';

// Temporary view-only links (plan §11, §12.4). Only the token digest is stored; the URL is
// built from the validated APP_ORIGIN, never from request headers.

const createSchema = z.strictObject({ minutes: z.union(LINK_DURATIONS_MINUTES.map((m) => z.literal(m)) as [z.ZodLiteral<number>, z.ZodLiteral<number>]) });
const tokenSchema = z.strictObject({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
const ATTEMPTS = 10;

function param(req: Request, name: string): string {
  const value = req.params[name];
  return typeof value === 'string' ? value : '';
}

const linkNotFound = () => new AppError(404, 'LINK_NOT_FOUND', 'This link is not valid.');
const linkExpired = () => new AppError(410, 'LINK_EXPIRED', 'This link has expired.');
const linkRevoked = () => new AppError(410, 'LINK_REVOKED', 'This link is no longer available.');

function isActive(document: DocumentRecord, link: LinkRecord, now: Date): boolean {
  return link.revokedAt === null && link.generation === document.linkGeneration && now.getTime() < link.expiresAt.getTime();
}

export interface LinkDeps {
  database: Database;
  clock: Clock;
  logger: Logger;
  store: FileStore;
  appOrigin: string;
}

/** Session-protected link management. */
export function createLinkRouter(deps: LinkDeps): Router {
  const router = Router();
  const { database, clock } = deps;

  function toSummary(document: DocumentRecord, link: LinkRecord): LinkSummary {
    return {
      id: link.id,
      versionId: link.versionId,
      versionNumber: document.versions.find((v) => v.id === link.versionId)?.number ?? 0,
      createdAt: link.createdAt.toISOString(),
      expiresAt: link.expiresAt.toISOString(),
    };
  }

  router.get('/documents/:id/links', async (req, res) => {
    const now = clock.now();
    const document = await loadAuthorizedDocument(database, getIdentity(req), param(req, 'id'), 'manageLinks', now);
    res.json({ data: document.links.filter((link) => isActive(document, link, now)).map((link) => toSummary(document, link)) });
  });

  router.post('/documents/:id/links', async (req, res) => {
    const identity = getIdentity(req);
    const documentId = param(req, 'id');
    await loadAuthorizedDocument(database, identity, documentId, 'manageLinks', clock.now());
    const body = createSchema.safeParse(req.body);
    if (!body.success) throw badRequest('INVALID_DURATION', 'Choose 1, 15, 60 or 1440 minutes.');
    const token = generateToken();
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const now = clock.now();
      const document = await loadAuthorizedDocument(database, identity, documentId, 'manageLinks', now);
      const version = document.versions.at(-1);
      if (!version) throw conflict('DOCUMENT_STATE_CHANGED', 'The document has no published version.');
      const link: LinkRecord = {
        id: randomUUID(),
        tokenHash: digestToken(token),
        creatorId: identity.user.id,
        versionId: version.id, // later versions never change the shared content
        generation: document.linkGeneration,
        createdAt: now,
        expiresAt: new Date(now.getTime() + body.data.minutes * 60_000),
        revokedAt: null,
      };
      const result = await database.documents.updateOne(
        { _id: document._id, state: 'active', revision: document.revision, linkGeneration: link.generation },
        { $push: { links: link }, $inc: { revision: 1 } },
      );
      if (result.modifiedCount === 1) {
        // The full URL is returned exactly once and never logged or stored.
        res.status(201).json({ data: { link: toSummary(document, link), url: `${deps.appOrigin}/share#${token}` } });
        return;
      }
    }
    throw conflict('DOCUMENT_BUSY', 'The document is busy. Please retry.');
  });

  router.delete('/documents/:id/links/:linkId', async (req, res) => {
    const identity = getIdentity(req);
    const documentId = param(req, 'id');
    const linkId = param(req, 'linkId');
    await loadAuthorizedDocument(database, identity, documentId, 'manageLinks', clock.now());
    if (!isUuid(linkId)) throw new AppError(404, 'LINK_NOT_FOUND', 'Link not found.');
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const now = clock.now();
      const document = await loadAuthorizedDocument(database, identity, documentId, 'manageLinks', now);
      const link = document.links.find((candidate) => candidate.id === linkId);
      if (!link || link.revokedAt !== null) throw new AppError(404, 'LINK_NOT_FOUND', 'Link not found.');
      const result = await database.documents.updateOne(
        { _id: document._id, state: 'active', revision: document.revision, links: { $elemMatch: { id: linkId, revokedAt: null } } },
        { $set: { 'links.$[link].revokedAt': now }, $inc: { revision: 1 } },
        { arrayFilters: [{ 'link.id': linkId }] },
      );
      if (result.modifiedCount === 1) {
        res.status(204).end();
        return;
      }
    }
    throw conflict('DOCUMENT_BUSY', 'The document is busy. Please retry.');
  });

  return router;
}

/**
 * Anonymous endpoints. They never read the session cookie: the token is the only authority,
 * and every call re-validates the same embedded link element (plan §11.2).
 */
export function createPublicLinkRouter(deps: LinkDeps & { limiter: RequestHandler }): Router {
  const router = Router();
  const { database, clock, store } = deps;

  async function resolve(req: Request) {
    const body = tokenSchema.safeParse(req.body);
    if (!body.success) throw linkNotFound();
    const tokenHash = digestToken(body.data.token);
    const now = clock.now();
    const document = await database.documents.findOne({ links: { $elemMatch: { tokenHash } } });
    const link = document?.links.find((candidate) => candidate.tokenHash === tokenHash);
    if (!document || !link) throw linkNotFound();
    if (link.revokedAt !== null) throw linkRevoked();
    if (now.getTime() >= link.expiresAt.getTime()) throw linkExpired();
    // Deleted (or deleted and restored) documents never revive a link: generation is stale.
    if (document.state !== 'active' || link.generation !== document.linkGeneration) throw linkRevoked();
    const version = document.versions.find((candidate) => candidate.id === link.versionId);
    if (!version) throw linkRevoked();
    return { document, link, version, now };
  }

  router.post('/public/resolve', deps.limiter, async (req, res) => {
    const { document, link, version, now } = await resolve(req);
    const info: PublicLinkInfo = {
      filename: document.filename,
      type: document.type,
      size: version.size,
      expiresAt: link.expiresAt.toISOString(),
      serverTime: now.toISOString(),
    };
    res.json({ data: info });
  });

  router.post('/public/content', deps.limiter, async (req, res) => {
    const { version, document } = await resolve(req);
    let file;
    try {
      file = await store.open(version.storageKey);
    } catch (error) {
      deps.logger.error({ event: 'link_bytes_unavailable', documentId: document._id, errorName: (error as Error).name });
      throw storageUnavailable();
    }
    res.setHeader('Content-Type', version.mimeType);
    res.setHeader('Content-Length', String(file.size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    try {
      await pipeline(file.stream, res);
    } catch {
      if (!res.headersSent) throw storageUnavailable();
      res.destroy();
    }
  });

  return router;
}
