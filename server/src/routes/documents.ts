import { pipeline } from 'node:stream/promises';
import express, { Router, type Request, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import {
  DEFAULT_PAGE_SIZE,
  DOCUMENT_TYPES,
  FILE_NAME_HEADER,
  MAX_FILE_BYTES,
  MAX_PAGE_SIZE,
  MAX_SEARCH_LENGTH,
} from '../../../shared/contracts.js';
import { badRequest, storageUnavailable } from '../errors.js';
import { getIdentity } from '../security.js';
import type { DocumentService, UploadInput } from '../services/documents.js';

const listQuerySchema = z.strictObject({
  q: z.string().max(MAX_SEARCH_LENGTH).optional(),
  type: z.enum(DOCUMENT_TYPES).optional(),
  scope: z.enum(['documents', 'trash']).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
});

// The bounded raw parser runs only inside an admitted upload operation (plan §9.1):
// decimal 5 MB inclusive limit, compressed bodies refused.
const rawParser = express.raw({ type: () => true, limit: MAX_FILE_BYTES, inflate: false });

function readBody(req: Request, res: Response): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    rawParser(req, res, (error?: unknown) => {
      if (error) reject(error);
      else resolve(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
    });
  });
}

function param(req: Request, name: string): string {
  const value = req.params[name];
  return typeof value === 'string' ? value : '';
}

export function createDocumentRouter(deps: { service: DocumentService; uploadLimiter: RequestHandler }): Router {
  const router = Router();
  const { service } = deps;

  router.get('/documents', async (req, res) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) throw badRequest('INVALID_QUERY', 'The search or filter parameters are not valid.');
    const { page, limit, q, type, scope } = parsed.data;
    const { items, total } = await service.list(getIdentity(req), { page, limit, q, type, scope });
    res.json({ data: items, pagination: { page, limit, total } });
  });

  async function handleUpload(req: Request, res: Response, target: UploadInput['target']) {
    const controller = new AbortController();
    // Response close before completion only signals cancellation; the operation settles itself.
    const onClose = () => {
      if (!res.writableFinished) controller.abort();
    };
    res.on('close', onClose);
    try {
      const result = await service.upload({
        identity: getIdentity(req),
        target,
        fileNameHeader: req.get(FILE_NAME_HEADER),
        contentType: req.get('content-type'),
        readBody: () => readBody(req, res),
        signal: controller.signal,
      });
      res.status(201).json({ data: result });
    } finally {
      res.off('close', onClose);
    }
  }

  router.post('/documents', deps.uploadLimiter, (req, res) => handleUpload(req, res, { kind: 'create' }));

  router.get('/documents/:id', async (req, res) => {
    res.json({ data: await service.get(getIdentity(req), param(req, 'id')) });
  });

  router.delete('/documents/:id', async (req, res) => {
    await service.softDelete(getIdentity(req), param(req, 'id'));
    res.status(204).end();
  });

  router.post('/documents/:id/restore', async (req, res) => {
    res.json({ data: await service.restore(getIdentity(req), param(req, 'id')) });
  });

  // 204 after cleanup, 202 while durable cleanup is still pending (plan §12.7).
  router.delete('/documents/:id/permanent', async (req, res) => {
    const outcome = await service.permanentDelete(getIdentity(req), param(req, 'id'));
    res.status(outcome === 'removed' ? 204 : 202).end();
  });

  router.get('/documents/:id/versions', async (req, res) => {
    res.json({ data: await service.versions(getIdentity(req), param(req, 'id')) });
  });

  router.post('/documents/:id/versions', deps.uploadLimiter, (req, res) =>
    handleUpload(req, res, { kind: 'append', documentId: param(req, 'id') }),
  );

  router.get('/documents/:id/versions/:vid/download', async (req, res) => {
    const file = await service.openVersion(getIdentity(req), param(req, 'id'), param(req, 'vid'));
    res.attachment(file.filename);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    try {
      // pipeline destroys both streams on error or client disconnect: no leaked handles.
      await pipeline(file.stream, res);
    } catch {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      throw storageUnavailable();
    }
  });

  return router;
}
