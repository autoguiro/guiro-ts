// Settings (contracts.md §11.1): explicit argument, then environment, then the
// default. Paths of the state file (§10.1) and of the cache (§11.6).

import { readFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";

export const DEFAULT_PORT = 7357;
export const DEFAULT_TIMEOUT_MS = 5000;
export const DEFAULT_START_TIMEOUT_MS = 10_000;
export const DEFAULT_DOWNLOAD_TIMEOUT_MS = 120_000;
export const DEFAULT_DOWNLOAD_BASE = "https://github.com/insigmo/hangui/releases/download";

export interface AddressOptions {
  /** Full address, `http://127.0.0.1:7357`. Wins over `port`. */
  url?: string;
  /** Port on 127.0.0.1. */
  port?: number;
}

function env(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value === "" ? undefined : value;
}

function envInt(name: string): number | undefined {
  const value = env(name);
  if (value === undefined) return undefined;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}

/** The server address: `url`, `port`, `HANGUI_URL`, `HANGUI_PORT`, default. */
export function resolveUrl(opts: AddressOptions = {}): string {
  if (opts.url) return trimSlash(opts.url);
  if (opts.port !== undefined) return `http://127.0.0.1:${opts.port}`;
  const url = env("HANGUI_URL");
  if (url) return trimSlash(url);
  const port = envInt("HANGUI_PORT");
  return `http://127.0.0.1:${port ?? DEFAULT_PORT}`;
}

/** The port `start()` binds: like `resolveUrl`, but `port: 0` stays 0. */
export function resolvePort(opts: AddressOptions = {}): number {
  if (opts.port !== undefined && opts.url === undefined) return opts.port;
  const url = new URL(resolveUrl(opts));
  return url.port === "" ? 80 : Number(url.port);
}

export function resolveTimeout(timeout?: number): number {
  return timeout ?? envInt("HANGUI_TIMEOUT_MS") ?? DEFAULT_TIMEOUT_MS;
}

export function resolveStartTimeout(timeout?: number): number {
  return timeout ?? envInt("HANGUI_START_TIMEOUT_MS") ?? DEFAULT_START_TIMEOUT_MS;
}

export function downloadTimeout(): number {
  return envInt("HANGUI_DOWNLOAD_TIMEOUT_MS") ?? DEFAULT_DOWNLOAD_TIMEOUT_MS;
}

export function downloadBase(explicit?: string): string {
  return trimSlash(explicit ?? env("HANGUI_DOWNLOAD_URL") ?? DEFAULT_DOWNLOAD_BASE);
}

/** `HANGUI_DOWNLOAD=0` or `false` forbids downloading (contracts.md §11.6). */
export function downloadAllowed(explicit?: boolean): boolean {
  if (explicit !== undefined) return explicit;
  const value = env("HANGUI_DOWNLOAD")?.toLowerCase();
  return !(value === "0" || value === "false");
}

/** `<cache>` of contracts.md §11.6 p. 3, without the `hangui/<version>` part. */
export function cacheRoot(explicit?: string): string {
  const dir = explicit ?? env("HANGUI_CACHE_DIR");
  if (dir) return dir;
  if (process.platform === "win32") {
    return env("LOCALAPPDATA") ?? join(homedir(), "AppData", "Local");
  }
  if (process.platform === "darwin") return join(homedir(), "Library", "Caches");
  return env("XDG_CACHE_HOME") ?? join(homedir(), ".cache");
}

/** Folder of `serve-<port>.json` (contracts.md §10.1). */
export function stateDir(): string {
  if (process.platform === "win32") {
    const base = env("LOCALAPPDATA") ?? join(homedir(), "AppData", "Local");
    return join(base, "hangui", "run");
  }
  const runtime = env("XDG_RUNTIME_DIR");
  if (runtime) return join(runtime, "hangui");
  const tmp = env("TMPDIR") ?? tmpdir();
  return join(tmp, `hangui-${userInfo().uid}`);
}

export function stateFilePath(port: number): string {
  return join(stateDir(), `serve-${port}.json`);
}

export function isLoopback(url: string): boolean {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  return host === "127.0.0.1" || host === "localhost" || host === "::1";
}

/** The token: `token`, `HANGUI_TOKEN`, then the state file of a loopback port. */
export function resolveToken(url: string, token?: string): string | undefined {
  if (token) return token;
  const fromEnv = env("HANGUI_TOKEN");
  if (fromEnv) return fromEnv;
  if (!isLoopback(url)) return undefined;
  const port = new URL(url).port;
  if (!port) return undefined;
  return readStateToken(stateFilePath(Number(port)));
}

export function readStateToken(path: string): string | undefined {
  try {
    const state = JSON.parse(readFileSync(path, "utf8")) as { token?: unknown };
    return typeof state.token === "string" ? state.token : undefined;
  } catch {
    return undefined;
  }
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}
