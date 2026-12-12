import path from 'node:path';
import { z } from 'zod';

export interface AppConfig {
  port: number;
  appOrigin: string;
  mongoUri: string;
  uploadRoot: string;
  cookieSecure: boolean;
}

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

/** Structured events only. Never pass passwords, cookies, tokens, share URLs or file contents. */
export interface Logger {
  info(event: Record<string, unknown>): void;
  error(event: Record<string, unknown>): void;
}

export const consoleLogger: Logger = {
  info: (event) => console.log(JSON.stringify({ level: 'info', time: new Date().toISOString(), ...event })),
  error: (event) => console.error(JSON.stringify({ level: 'error', time: new Date().toISOString(), ...event })),
};

export const silentLogger: Logger = { info: () => undefined, error: () => undefined };

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * APP_ORIGIN must be an absolute origin with no credentials, path, query or fragment.
 * HTTP is accepted only for loopback development; everything else requires HTTPS.
 * Share URLs are later built from this value, never from request headers (plan §11.1).
 */
export function parseAppOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('APP_ORIGIN must be an absolute URL origin.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('APP_ORIGIN must use http or https.');
  }
  if (url.username || url.password) {
    throw new Error('APP_ORIGIN must not contain credentials.');
  }
  if (value !== url.origin && value !== `${url.origin}/`) {
    throw new Error('APP_ORIGIN must not contain a path, query or fragment.');
  }
  if (url.protocol === 'http:' && !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error('APP_ORIGIN must use https unless it is a loopback development origin.');
  }
  return url.origin;
}

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  APP_ORIGIN: z.string().min(1),
  MONGODB_URI: z.string().min(1),
  UPLOAD_ROOT: z.string().min(1).default('./var/private'),
  COOKIE_SECURE: z.enum(['true', 'false']).default('false'),
});

export function loadConfig(env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new Error(`Invalid environment configuration: ${fields}`);
  }
  const appOrigin = parseAppOrigin(parsed.data.APP_ORIGIN);
  const cookieSecure = parsed.data.COOKIE_SECURE === 'true';
  if (appOrigin.startsWith('https:') && !cookieSecure) {
    throw new Error('COOKIE_SECURE must be true when APP_ORIGIN uses https.');
  }
  return {
    port: parsed.data.PORT,
    appOrigin,
    mongoUri: parsed.data.MONGODB_URI,
    uploadRoot: path.resolve(cwd, parsed.data.UPLOAD_ROOT),
    cookieSecure,
  };
}
