import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { access, constants } from 'node:fs/promises';
import path from 'node:path';
import express, { Router, type ErrorRequestHandler, type Express } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { systemClock, silentLogger, type AppConfig, type Clock, type Logger } from './config.js';
import { pingDatabase, type Database } from './db.js';
import { AppError, databaseUnavailable, isDatabaseUnavailable } from './errors.js';
import { createProtectedAuthRouter, createPublicAuthRouter } from './routes/auth.js';
import { createAdministrationRouter } from './routes/administration.js';
import { createDocumentRouter } from './routes/documents.js';
import { createSharingRouter } from './routes/sharing.js';
import { createLinkRouter, createPublicLinkRouter } from './routes/links.js';
import type { ProcessOwnership } from './lifecycle.js';
import {
  assignRequestId,
  createRateLimiter,
  requireSession,
  requireTrustedOrigin,
  type RateLimitSettings,
} from './security.js';
import { createDocumentService, type DocumentService, type UploadHooks } from './services/documents.js';
import type { FileStore } from './storage.js';
import { UploadSlots } from './uploads.js';

export interface AppOptions {
  config: AppConfig;
  database: Database;
  store: FileStore;
  clock?: Clock;
  logger?: Logger;
  loginRateLimit?: RateLimitSettings;
  uploadRateLimit?: RateLimitSettings;
  publicRateLimit?: RateLimitSettings;
  /** Concurrent buffered uploads per process (plan §9.2). */
  uploadSlots?: number;
  hooks?: UploadHooks;
  /** Resolved compiled client directory to serve, if any. */
  clientDist?: string;
  instanceId?: string;
  /** Exclusive process ownership; readiness fails unless it is held (plan §9.4). */
  ownership?: ProcessOwnership;
}

export interface CreatedApp {
  app: Express;
  /** Exposed for route-inventory tests: every route on `protected` requires a session. */
  routers: { api: Router; protected: Router };
  documents: DocumentService;
  slots: UploadSlots;
}

/** UI routes that may receive the SPA document. API paths never fall back to HTML. */
const UI_ROUTES = ['/', '/login', '/documents', '/documents/:id', '/trash', '/admin', '/share'];

interface BodyParserError {
  type?: string;
  status?: number;
}

function mapBodyParserError(error: BodyParserError): AppError | null {
  switch (error.type) {
    case 'entity.too.large':
      return new AppError(413, 'PAYLOAD_TOO_LARGE', 'The request body is too large.');
    case 'entity.parse.failed':
      return new AppError(400, 'INVALID_JSON', 'The request body is not valid JSON.');
    case 'encoding.unsupported':
    case 'charset.unsupported':
      return new AppError(415, 'UNSUPPORTED_ENCODING', 'Compressed or re-encoded request bodies are not supported.');
    case 'request.aborted':
      return new AppError(400, 'REQUEST_ABORTED', 'The request was aborted.');
    default:
      if (error.type && typeof error.status === 'number' && error.status < 500) {
        return new AppError(400, 'INVALID_REQUEST', 'The request could not be read.');
      }
      return null;
  }
}

export function createApp(options: AppOptions): CreatedApp {
  const { config, database } = options;
  const clock = options.clock ?? systemClock;
  const logger = options.logger ?? silentLogger;

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);
  app.use(assignRequestId());
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'default-src': ["'self'"],
          'script-src': ["'self'"],
          'style-src': ["'self'"],
          'img-src': ["'self'", 'data:'],
          'connect-src': ["'self'"],
          'object-src': ["'none'"],
          'frame-src': ['blob:'],
          'frame-ancestors': ["'none'"],
          'base-uri': ["'self'"],
          'form-action': ["'self'"],
          'upgrade-insecure-requests': config.cookieSecure ? [] : null,
        },
      },
    }),
  );

  app.use((req, res, next) => {
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      // Path only: query strings may carry search terms; never log bodies or cookies.
      logger.info({
        event: 'http_request',
        requestId: req.requestId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Number((process.hrtime.bigint() - started) / 1_000_000n),
      });
    });
    next();
  });

  const api = Router();
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  api.use(cookieParser());
  api.use(requireTrustedOrigin(config.appOrigin));
  api.use(express.json({ limit: '16kb', strict: true, type: 'application/json' }));

  // ---- Public routes (explicit allowlist) ----
  api.get('/health/live', (_req, res) => {
    res.json({ data: { status: 'live' } });
  });
  api.get('/health/ready', async (_req, res) => {
    const databaseOk = await pingDatabase(database);
    const storageOk = await access(options.store.root, constants.R_OK | constants.W_OK).then(
      () => true,
      () => false,
    );
    const ownershipHeld = options.ownership ? options.ownership.held : null;
    const ready = databaseOk && storageOk && ownershipHeld !== false;
    res.status(ready ? 200 : 503).json({ data: { status: ready ? 'ready' : 'unavailable', databaseOk, storageOk, ownershipHeld } });
  });
  const loginLimiter = createRateLimiter(
    options.loginRateLimit ?? { windowMs: 15 * 60 * 1000, limit: 20 },
    'TOO_MANY_LOGIN_ATTEMPTS',
    'Too many login attempts. Please wait and try again.',
  );
  api.use(createPublicAuthRouter({ database, clock, cookieSecure: config.cookieSecure, loginLimiter }));
  const linkDeps = { database, clock, logger, store: options.store, appOrigin: config.appOrigin };
  // Anonymous link endpoints: token-only authority; generous limit keeps 3 s viewer polling working.
  const publicLimiter = createRateLimiter(
    options.publicRateLimit ?? { windowMs: 60 * 1000, limit: 120 },
    'TOO_MANY_REQUESTS',
    'Too many requests. Please wait and try again.',
  );
  api.use(createPublicLinkRouter({ ...linkDeps, limiter: publicLimiter }));

  const slots = new UploadSlots(options.uploadSlots ?? 4);
  const documents = createDocumentService({
    database,
    store: options.store,
    clock,
    logger,
    slots,
    hooks: options.hooks ?? {},
    instanceId: options.instanceId ?? randomUUID(),
  });
  const uploadLimiter = createRateLimiter(
    options.uploadRateLimit ?? { windowMs: 60 * 1000, limit: 60 },
    'TOO_MANY_UPLOADS',
    'Too many uploads. Please wait and try again.',
  );

  // ---- Protected routes: everything mounted on this router requires a live session ----
  const protectedRouter = Router();
  protectedRouter.use(requireSession(database, clock));
  protectedRouter.use(createProtectedAuthRouter());
  protectedRouter.use(createDocumentRouter({ service: documents, uploadLimiter }));
  protectedRouter.use(createSharingRouter({ database, clock }));
  protectedRouter.use(createAdministrationRouter({ database, clock }));
  protectedRouter.use(createLinkRouter(linkDeps));
  api.use(protectedRouter);

  app.use('/api/v1', api);
  app.use('/api', (req, _res, next) => {
    next(new AppError(404, 'NOT_FOUND', 'Resource not found.'));
  });

  // ---- Compiled client: only the resolved build directory, never repository or storage paths ----
  if (options.clientDist) {
    const clientRoot = realpathSync(options.clientDist);
    app.use(express.static(clientRoot, { dotfiles: 'deny', index: false, redirect: false, fallthrough: true }));
    app.get(UI_ROUTES, (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(path.join(clientRoot, 'index.html'), { dotfiles: 'deny' });
    });
  }
  app.use((_req, _res, next) => {
    next(new AppError(404, 'NOT_FOUND', 'Not found.'));
  });

  const errorHandler: ErrorRequestHandler = (error: unknown, req, res, _next) => {
    let appError: AppError;
    if (error instanceof AppError) appError = error;
    else if (isDatabaseUnavailable(error)) appError = databaseUnavailable();
    else appError = mapBodyParserError((error ?? {}) as BodyParserError) ?? new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred.');

    if (appError.status >= 500) {
      logger.error({
        event: 'request_failed',
        requestId: req.requestId,
        code: appError.code,
        errorName: error instanceof Error ? error.name : typeof error,
      });
    }
    if (res.headersSent) {
      req.socket.destroy();
      return;
    }
    res
      .status(appError.status)
      .set(appError.headers)
      .set('Cache-Control', 'no-store')
      .json({ error: { code: appError.code, message: appError.message, requestId: req.requestId } });
  };
  app.use(errorHandler);

  return { app, routers: { api, protected: protectedRouter }, documents, slots };
}
