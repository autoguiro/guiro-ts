// A recording (contracts.md §10.3 record/*, §11.3): the screen, a window or an
// element to an H.264 MP4 until `stop()`.

import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { Guiro } from "./client.js";
import { asyncDispose } from "./dispose.js";
import { makeError } from "./errors.js";

/** How long to wait for the server to end the encoder and send the file, ms. */
const STOP_MS = 60_000;

export interface RecordOptions {
  /** Frames per second (the server's default is 10). */
  fps?: number;
  /** Draw the last action (click circle, element frame, keys plaque) into the video; the server's default is on. */
  marks?: boolean;
  /** End the recording by itself after this many seconds; `stop()` still answers the file. */
  maxSeconds?: number;
  /** Where `stop()` and `await using` write the file when no path is given to `stop()`. */
  path?: string;
  /** ms to wait for the target to appear; the client's default when absent. */
  timeout?: number;
}

/** The answer of `POST /v1/record/start`. */
export interface RecordInfo {
  id: string;
  width: number;
  height: number;
  fps: number;
}

/**
 * A running recording. One recording runs per server. End it with `stop()`
 * (writes the MP4 on this machine) or `stopBytes()`; `await using` ends it
 * too, so the server's one recording slot is free even when the test throws:
 * the file is kept then only if `path` was given at the start.
 */
export class Recording {
  /** The server's id of the recording (`r1`, `r2`, …). */
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  /** Where `stop()` wrote the file. */
  path: string | undefined;
  /** After the stop: frames written, frames dropped, length in ms, ended by `maxSeconds`. */
  frames: number | undefined;
  dropped: number | undefined;
  durationMs: number | undefined;
  truncated: boolean | undefined;

  private stopped = false;
  private readonly client: Guiro;
  private readonly saveTo: string | undefined;

  /** @internal Use `startRecording()`. */
  constructor(client: Guiro, info: RecordInfo, saveTo?: string) {
    this.client = client;
    this.id = info.id;
    this.width = info.width;
    this.height = info.height;
    this.fps = info.fps;
    this.saveTo = saveTo;
  }

  get isStopped(): boolean {
    return this.stopped;
  }

  /**
   * End the recording and write the MP4 to `path` (the one given at the start,
   * else `guiro-<id>.mp4` in the temporary directory) on the machine the test
   * runs on; resolves to that path. Calling it again returns the same path, so
   * it can sit in a `finally` after an explicit stop.
   */
  async stop(path?: string): Promise<string> {
    if (this.stopped && this.path !== undefined) return this.path;
    const video = await this.stopBytes();
    const target = path ?? this.saveTo ?? join(tmpdir(), `guiro-${this.id}.mp4`);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, video);
    this.path = target;
    return target;
  }

  /** End the recording and return the MP4. */
  async stopBytes(): Promise<Buffer> {
    if (this.stopped) throw makeError("usage", { detail: `recording ${this.id} is already stopped` });
    const { value, headers } = await this.client.callFull<Buffer>("POST", "/v1/record/stop", { id: this.id }, STOP_MS);
    this.stopped = true;
    const num = (name: string): number | undefined => {
      const n = Number(headers[name]);
      return Number.isFinite(n) && headers[name] !== undefined ? n : undefined;
    };
    this.frames = num("x-guiro-frames");
    this.dropped = num("x-guiro-dropped");
    this.durationMs = num("x-guiro-duration-ms");
    this.truncated = String(headers["x-guiro-truncated"] ?? "").toLowerCase() === "true";
    return value;
  }

  async [asyncDispose](): Promise<void> {
    if (this.stopped) return;
    if (this.saveTo !== undefined) await this.stop();
    else await this.stopBytes();
  }
}
