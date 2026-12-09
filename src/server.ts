// Starting `hangui serve` (contracts.md §10.1, §11.2): `--exit-with <our pid>`
// so a crashed test run leaves no server; stdout gives one ready line; stderr
// goes to a log file, never to a pipe nobody reads.

import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readStateToken } from "./config.js";
import { errorFromBody, isErrorBody, ServerStartFailedError, type HanguiError } from "./errors.js";

export interface SpawnOptions {
  binary: string;
  port: number;
  fixture?: string;
  /** Extra arguments after ours, `["--keep-apps"]`. */
  args?: string[];
  startTimeoutMs: number;
}

export interface SpawnedServer {
  url: string;
  port: number;
  pid: number;
  token: string | undefined;
  stateFile: string | undefined;
  /** The server's stderr: one line per request. */
  logPath: string;
  child: ChildProcess;
}

interface ReadyLine {
  event: "listening";
  url: string;
  port: number;
  pid: number;
  state_file?: string;
}

/** Start `hangui serve` and wait for its ready line. */
export function spawnServer(opts: SpawnOptions): Promise<SpawnedServer> {
  const logDir = join(tmpdir(), "hangui-js");
  mkdirSync(logDir, { recursive: true });
  const logPath = join(logDir, `serve-${process.pid}-${Date.now()}-${Math.floor(Math.random() * 1e6)}.log`);
  const logFd = openSync(logPath, "a");
  const args = ["serve", "--port", String(opts.port), "--exit-with", String(process.pid)];
  if (opts.fixture) args.push("--fixture", opts.fixture);
  if (opts.args) args.push(...opts.args);

  let child: ChildProcess;
  try {
    child = spawn(opts.binary, args, { stdio: ["ignore", "pipe", logFd], windowsHide: true });
  } finally {
    closeSync(logFd);
  }

  return new Promise<SpawnedServer>((resolve, reject) => {
    let buffered = "";
    let settled = false;
    const finish = (err: HanguiError | undefined, server?: SpawnedServer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdout?.removeAllListeners("data");
      child.removeListener("exit", onExit);
      child.removeListener("error", onError);
      if (err) {
        child.kill();
        reject(err);
      } else {
        // Nothing else comes on stdout (§10.1); let this process exit without
        // waiting for the server: --exit-with stops it then.
        child.stdout?.destroy();
        child.unref();
        resolve(server!);
      }
    };
    const timer = setTimeout(() => {
      finish(
        new ServerStartFailedError("server_start_failed", {
          detail: `\`${opts.binary} ${args.join(" ")}\` printed no ready line in ${opts.startTimeoutMs} ms`,
          fix: `see its log ${logPath}; raise HANGUI_START_TIMEOUT_MS on a slow machine`,
        }),
      );
    }, opts.startTimeoutMs);
    const onExit = (code: number | null, signal: string | null) => {
      // Give the log a moment: the file is written by the child itself.
      setTimeout(() => finish(startError(opts.binary, args, code, signal, logPath)), 50);
    };
    const onError = (err: Error) => {
      finish(
        new ServerStartFailedError("server_start_failed", {
          detail: `cannot run ${opts.binary}: ${err.message}`,
          fix: "check the path and that the file is executable (HANGUI_BIN)",
          cause: err,
        }),
      );
    };
    child.on("exit", onExit);
    child.on("error", onError);
    child.stdout!.setEncoding("utf8");
    child.stdout!.on("data", (chunk: string) => {
      buffered += chunk;
      const nl = buffered.indexOf("\n");
      if (nl < 0) return;
      const line = buffered.slice(0, nl).trim();
      let ready: ReadyLine;
      try {
        ready = JSON.parse(line) as ReadyLine;
      } catch {
        finish(
          new ServerStartFailedError("server_start_failed", {
            detail: `unexpected first line from hangui serve: ${line.slice(0, 200)}`,
            fix: `is ${opts.binary} hangui? See its log ${logPath}`,
          }),
        );
        return;
      }
      if (ready.event !== "listening" || typeof ready.url !== "string") {
        finish(
          new ServerStartFailedError("server_start_failed", {
            detail: `unexpected ready line from hangui serve: ${line.slice(0, 200)}`,
            fix: `see its log ${logPath}`,
          }),
        );
        return;
      }
      finish(undefined, {
        url: ready.url.replace(/\/+$/, ""),
        port: ready.port,
        pid: ready.pid ?? child.pid!,
        token: ready.state_file ? readStateToken(ready.state_file) : undefined,
        stateFile: ready.state_file,
        logPath,
        child,
      });
    });
  });
}

/** The error of a server that exited before its ready line: the §6 JSON of
 * the last stderr line when there is one (`port_in_use`, `usage`). */
function startError(
  binary: string,
  args: string[],
  code: number | null,
  signal: string | null,
  logPath: string,
): HanguiError {
  let lines: string[] = [];
  try {
    lines = readFileSync(logPath, "utf8").split(/\r?\n/).filter((l) => l.trim());
  } catch {
    // no log
  }
  const last = lines[lines.length - 1];
  if (last) {
    try {
      const body: unknown = JSON.parse(last);
      if (isErrorBody(body)) return errorFromBody(body);
    } catch {
      // not JSON
    }
  }
  const how = code !== null ? `exit code ${code}` : `signal ${signal}`;
  return new ServerStartFailedError("server_start_failed", {
    detail: `\`${binary} ${args.join(" ")}\` stopped with ${how}${last ? `: ${lines.slice(-5).join(" | ")}` : ""}`,
    fix: `see its log ${logPath}`,
  });
}
