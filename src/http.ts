// HTTP transport to `guiro serve` (contracts.md §10) on node:http: the Host
// header and the absence of Origin (§10.2) are under our control, and no
// keep-alive socket outlives a request (a test process must be able to exit).

import { request as httpRequest, type IncomingHttpHeaders } from "node:http";

import { errorFromBody, isErrorBody, makeError, NotRunningError } from "./errors.js";

export interface RawRequest {
  method: string;
  /** Path and query, `/v1/apps`. */
  path: string;
  headers?: Record<string, string>;
  body?: Buffer | string;
  /** Socket timeout for the whole exchange, ms. */
  timeoutMs: number;
}

export interface RawResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

/** One HTTP exchange with `base` (`http://127.0.0.1:7357`). Rejects only on
 * transport errors (refused, reset, timeout); any HTTP status resolves. */
export function rawRequest(base: string, req: RawRequest): Promise<RawResponse> {
  const url = new URL(req.path, base);
  if (url.protocol !== "http:") {
    return Promise.reject(
      makeError("usage", {
        detail: `guiro serve speaks plain HTTP on a local address; got ${base}`,
        fix: "use an http:// address, as `guiro serve` prints it",
      }),
    );
  }
  return new Promise((resolve, reject) => {
    const body = req.body === undefined ? undefined : Buffer.from(req.body);
    const headers: Record<string, string> = { ...req.headers };
    if (body !== undefined) headers["Content-Length"] = String(body.length);
    else if (req.method !== "GET") headers["Content-Length"] = "0";
    const r = httpRequest(
      {
        hostname: url.hostname.replace(/^\[|\]$/g, ""),
        port: url.port || 80,
        path: url.pathname + url.search,
        method: req.method,
        headers,
        agent: false,
        timeout: req.timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }),
        );
        res.on("error", reject);
      },
    );
    r.on("timeout", () => {
      r.destroy(Object.assign(new Error(`no answer from ${base} in ${req.timeoutMs} ms`), { code: "ETIMEDOUT" }));
    });
    r.on("error", reject);
    if (body !== undefined) r.write(body);
    r.end();
  });
}

/** How long to wait for an answer: the server's own wait plus a margin. */
export function socketTimeout(serverTimeoutMs: number | undefined): number {
  return (serverTimeoutMs ?? 0) + 30_000;
}

/** A connection to one server: the token, JSON in and out, errors as types. */
export class Transport {
  constructor(
    readonly url: string,
    readonly token: string | undefined,
  ) {}

  private headers(json: boolean): Record<string, string> {
    const h: Record<string, string> = { Accept: "application/json, image/png, video/mp4" };
    if (json) h["Content-Type"] = "application/json";
    if (this.token) h["Authorization"] = `Bearer ${this.token}`;
    return h;
  }

  /** Send a request; a 2xx JSON answer is parsed, an error body thrown as its
   * error type, a PNG answer returned as a Buffer. */
  async call<T>(method: "GET" | "POST", path: string, body?: object, serverTimeoutMs?: number): Promise<T> {
    return (await this.callFull<T>(method, path, body, serverTimeoutMs)).value;
  }

  /** Like `call`, with the headers of the answer too (the recording's `X-Guiro-*`). */
  async callFull<T>(
    method: "GET" | "POST",
    path: string,
    body?: object,
    serverTimeoutMs?: number,
  ): Promise<{ value: T; headers: IncomingHttpHeaders }> {
    let res: RawResponse;
    try {
      res = await rawRequest(this.url, {
        method,
        path,
        headers: this.headers(body !== undefined),
        body: body === undefined ? undefined : JSON.stringify(body),
        timeoutMs: socketTimeout(serverTimeoutMs),
      });
    } catch (err) {
      throw transportError(this.url, err);
    }
    const type = String(res.headers["content-type"] ?? "");
    if (res.status >= 200 && res.status < 300) {
      if (type.startsWith("image/png") || type.startsWith("video/mp4")) return { value: res.body as T, headers: res.headers };
      return { value: parseJson(res.body, res.status) as T, headers: res.headers };
    }
    const parsed = tryParse(res.body);
    if (isErrorBody(parsed)) throw errorFromBody(parsed, res.status);
    throw makeError("internal", {
      detail: `HTTP ${res.status} from ${this.url}${path}: ${res.body.toString("utf8").slice(0, 300)}`,
      status: res.status,
    });
  }
}

function tryParse(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    return undefined;
  }
}

function parseJson(body: Buffer, status: number): unknown {
  if (body.length === 0) return {};
  const value = tryParse(body);
  if (value === undefined) {
    throw makeError("internal", {
      detail: `HTTP ${status} with a body that is not JSON: ${body.toString("utf8").slice(0, 300)}`,
      status,
    });
  }
  return value;
}

/** A refused or broken connection: the server is gone. */
export function transportError(url: string, err: unknown): NotRunningError {
  const e = err as NodeJS.ErrnoException;
  return new NotRunningError("not_running", {
    detail: `no guiro answers at ${url} (${e.code ?? e.message})`,
    fix: "start one with `guiro serve` or use start() / launch() from the SDK, which start their own",
    cause: err,
  });
}
