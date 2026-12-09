// Finding or downloading the hangui binary (contracts.md §11.6, D19):
// explicit → HANGUI_BIN → PATH → cache → download from the release of the same
// version, checked against the sha256 table built into this package. Every
// step is reported on stderr with the `hangui:` prefix.

import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { chmodSync, closeSync, mkdirSync, openSync, readSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { gunzip } from "node:zlib";
import { promisify } from "node:util";

import { CHECKSUMS } from "./checksums.js";
import { cacheRoot, downloadAllowed, downloadBase, downloadTimeout } from "./config.js";
import { download } from "./download.js";
import { BinaryNotFoundError, DownloadFailedError } from "./errors.js";
import { PROTOCOL } from "./protocol.js";
import { VERSION } from "./version.js";

const gunzipAsync = promisify(gunzip);

export interface EnsureBinaryOptions {
  /** Path to the binary; skips the search. Missing file → `binary_not_found`. */
  binary?: string;
  /** `false` forbids downloading (as `HANGUI_DOWNLOAD=0`). */
  download?: boolean;
  /** `<cache>` folder (as `HANGUI_CACHE_DIR`). */
  cacheDir?: string;
  /** Release base address (as `HANGUI_DOWNLOAD_URL`). */
  downloadUrl?: string;
  /**
   * The sha256 table, `<os>-<arch>` → hex, instead of the one built into the
   * package. For tests of the download path (contracts.md §11.5).
   */
  checksums?: Readonly<Record<string, string>>;
}

const EXE = process.platform === "win32" ? ".exe" : "";
let announced = false;

/** Write one `hangui:` line to stderr (contracts.md §11.6 p. 5). */
export function say(line: string): void {
  process.stderr.write(`hangui: ${line}\n`);
}

function announceUse(path: string, version: string): void {
  if (announced) return;
  announced = true;
  say(`using ${path} (${version})`);
}

/** The `<os>-<arch>` of this machine in release file names, or undefined. */
export function platformKey(): { os?: string; arch?: string } {
  const os = { linux: "linux", win32: "windows", darwin: "macos" }[process.platform as string];
  const arch = { x64: "x86_64", arm64: "arm64" }[process.arch as string];
  return { os, arch };
}

/** Path of the binary in the cache (contracts.md §11.6 p. 3). */
export function cachedBinaryPath(cacheDir?: string): string {
  return join(cacheRoot(cacheDir), "hangui", VERSION, `hangui${EXE}`);
}

/** Release address of the binary for this machine (contracts.md §11.6 p. 4). */
export function releaseUrl(os: string, arch: string, base?: string): string {
  return `${downloadBase(base)}/v${VERSION}/hangui-${VERSION}-${os}-${arch}.gz`;
}

/**
 * Path to a hangui binary this SDK can run: found or downloaded by
 * contracts.md §11.6. Does not start a server.
 */
export async function ensureBinary(opts: EnsureBinaryOptions = {}): Promise<string> {
  // 1. Explicit: the path as is, never replaced by a download.
  const explicit = opts.binary ?? (process.env.HANGUI_BIN || undefined);
  if (explicit) {
    const path = resolve(explicit);
    if (!isFile(path)) {
      throw new BinaryNotFoundError("binary_not_found", {
        detail: `${opts.binary ? "binary" : "HANGUI_BIN"} points to ${path}, and there is no file there`,
        fix: `fix the path, or unset ${opts.binary ? "the binary option" : "HANGUI_BIN"} to let the SDK find or download hangui ${VERSION}`,
      });
    }
    return path;
  }

  // 2. PATH, if it speaks our protocol.
  const fromPath = await searchPath();
  if (fromPath) return fromPath;

  // 3. Cache.
  const cached = cachedBinaryPath(opts.cacheDir);
  if (isFile(cached)) {
    announceUse(cached, VERSION);
    return cached;
  }

  // 4. Download.
  return downloadBinary(cached, opts);
}

async function searchPath(): Promise<string | undefined> {
  const dirs = (process.env.PATH ?? process.env.Path ?? "").split(delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = join(dir, `hangui${EXE}`);
    // Only a native executable: npm puts this package's own `hangui` script
    // (the CLI of `npx hangui fetch`) on PATH too.
    if (!isFile(candidate) || !isNativeExecutable(candidate)) continue;
    const info = await versionOf(candidate);
    if (info && info.protocol === PROTOCOL) {
      announceUse(candidate, info.version);
      return candidate;
    }
    const found = info ? `hangui ${info.version} (protocol ${info.protocol})` : "a hangui that does not answer `version --format json`";
    say(`${candidate} is ${found}; this SDK needs protocol ${PROTOCOL} — using hangui ${VERSION} from the cache or a download`);
    return undefined;
  }
  return undefined;
}

function versionOf(path: string): Promise<{ version: string; protocol: number } | undefined> {
  return new Promise((done) => {
    execFile(path, ["version", "--format", "json"], { timeout: 5000, windowsHide: true }, (err, stdout) => {
      if (err) return done(undefined);
      try {
        const v = JSON.parse(String(stdout)) as { version?: unknown; protocol?: unknown };
        if (typeof v.version === "string" && typeof v.protocol === "number") {
          return done({ version: v.version, protocol: v.protocol });
        }
      } catch {
        // not JSON
      }
      done(undefined);
    });
  });
}

async function downloadBinary(target: string, opts: EnsureBinaryOptions): Promise<string> {
  const { os, arch } = platformKey();
  const table = opts.checksums ?? CHECKSUMS;
  const available = Object.keys(table).sort();
  const here = `${os ?? process.platform}-${arch ?? process.arch}`;
  if (!os || !arch || (available.length > 0 && !table[`${os}-${arch}`])) {
    throw new BinaryNotFoundError("binary_not_found", {
      detail: `hangui ${VERSION} has no build for ${here}; builds: ${available.join(", ") || "none"}`,
      fix: "build hangui for this machine and set HANGUI_BIN to it",
    });
  }
  const url = releaseUrl(os, arch, opts.downloadUrl);
  if (!downloadAllowed(opts.download)) {
    throw new BinaryNotFoundError("binary_not_found", {
      detail: `hangui not found (HANGUI_BIN, PATH, cache) and downloading is off (HANGUI_DOWNLOAD=0)`,
      fix: `download ${url}, unpack it (gzip) to ${target}, or set HANGUI_BIN to a hangui ${VERSION} binary`,
    });
  }
  const expected = table[`${os}-${arch}`];
  if (!expected) {
    throw new BinaryNotFoundError("binary_not_found", {
      detail: `this build of the SDK has no sha256 table (it was built before hangui ${VERSION} was released), so it cannot check a download`,
      fix: `set HANGUI_BIN to a hangui ${VERSION} binary, or put one on PATH or at ${target}`,
    });
  }

  const dir = dirname(target);
  mkdirSync(dir, { recursive: true });
  const unlock = await lock(join(dir, ".lock"), downloadTimeout());
  try {
    // Another process may have finished while we waited for the lock.
    if (isFile(target)) {
      announceUse(target, VERSION);
      return target;
    }
    say(`binary not found (HANGUI_BIN, PATH, cache) — downloading ${VERSION} for ${os}-${arch}`);
    say(url);
    say(`  -> ${target}`);
    const started = Date.now();
    let gz: Buffer;
    try {
      gz = (await download(url, downloadTimeout())).body;
    } catch (err) {
      throw downloadFailed(url, err);
    }
    let binary: Buffer;
    try {
      binary = await gunzipAsync(gz);
    } catch (err) {
      throw downloadFailed(url, err, "the file is not gzip");
    }
    const sha = createHash("sha256").update(binary).digest("hex");
    if (sha !== expected.toLowerCase()) {
      throw downloadFailed(url, new Error(`sha256 ${sha}, expected ${expected}`), "checksum mismatch");
    }
    const tmp = join(dir, `.hangui-${process.pid}-${Date.now()}.tmp`);
    try {
      writeFileSync(tmp, binary, { mode: 0o755 });
      chmodSync(tmp, 0o755);
      renameSync(tmp, target);
    } catch (err) {
      rmSync(tmp, { force: true });
      throw downloadFailed(url, err, `cannot write ${target}`);
    }
    const mb = (gz.length / 1e6).toFixed(1);
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    say(`${mb} MB, sha256 ok, ready in ${secs} s`);
    announced = true;
    return target;
  } finally {
    unlock();
  }
}

function downloadFailed(url: string, cause: unknown, what?: string): DownloadFailedError {
  const reason = what ?? (cause instanceof Error ? cause.message : String(cause));
  say(`download failed: ${reason}`);
  return new DownloadFailedError("download_failed", {
    detail: `cannot get hangui ${VERSION} from ${url}: ${reason}`,
    fix: "check the network and HTTPS_PROXY/NO_PROXY, or download the file yourself and set HANGUI_BIN",
    cause,
  });
}

/** An exclusive lock file; waits for another process holding it. A lock older
 * than the download timeout plus a minute is a crashed holder's, and taken. */
async function lock(path: string, timeoutMs: number): Promise<() => void> {
  const stale = timeoutMs + 60_000;
  const giveUp = Date.now() + stale + 10_000;
  let waited = false;
  for (;;) {
    try {
      const fd = openSync(path, "wx");
      writeFileSync(fd, String(process.pid));
      closeSync(fd);
      return () => {
        try {
          unlinkSync(path);
        } catch {
          // already gone
        }
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    try {
      if (Date.now() - statSync(path).mtimeMs > stale) {
        rmSync(path, { force: true });
        continue;
      }
    } catch {
      continue; // removed meanwhile
    }
    if (Date.now() > giveUp) {
      throw new DownloadFailedError("download_failed", {
        detail: `another process holds ${path} for too long`,
        fix: `delete ${path} if no download is running`,
      });
    }
    if (!waited) {
      waited = true;
      say(`waiting for another process downloading hangui (${path})`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** ELF, PE (MZ) or Mach-O. */
function isNativeExecutable(path: string): boolean {
  let fd: number | undefined;
  try {
    fd = openSync(path, "r");
    const b = Buffer.alloc(4);
    if (readSync(fd, b, 0, 4, 0) < 4) return false;
    const magic = b.readUInt32BE(0);
    return (
      magic === 0x7f454c46 || // ELF
      (b[0] === 0x4d && b[1] === 0x5a) || // MZ
      [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe].includes(magic)
    );
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

