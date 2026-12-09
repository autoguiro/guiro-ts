// GET of a release file on node:http/node:https, following redirects (GitHub
// sends release downloads to another host). The built-in fetch of Node 18–22
// ignores HTTPS_PROXY, so proxies are done here: https through
// `CONNECT host:443`, http in absolute form; NO_PROXY is honored.

import { request as httpRequest, type ClientRequest, type IncomingMessage, type RequestOptions } from "node:http";
import { request as httpsRequest } from "node:https";
import { connect as tlsConnect } from "node:tls";
import type { Duplex } from "node:stream";

const MAX_REDIRECTS = 5;

export interface DownloadResult {
  body: Buffer;
  /** Address of the last hop, after redirects. */
  url: string;
}

/** Download `url` whole, within `timeoutMs` for all hops together. */
export async function download(url: string, timeoutMs: number): Promise<DownloadResult> {
  const deadline = Date.now() + timeoutMs;
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const left = deadline - Date.now();
    if (left <= 0) throw new Error(`timed out after ${timeoutMs} ms (HANGUI_DOWNLOAD_TIMEOUT_MS)`);
    const res = await get(current, left, timeoutMs);
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.resume();
      current = new URL(res.headers.location, current).toString();
      continue;
    }
    if (status !== 200) {
      res.resume();
      throw new Error(`HTTP ${status} for ${current}`);
    }
    const body = await readAll(res, deadline - Date.now(), timeoutMs);
    return { body, url: current };
  }
  throw new Error(`more than ${MAX_REDIRECTS} redirects from ${url}`);
}

function readAll(res: IncomingMessage, leftMs: number, totalMs: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      res.destroy(new Error(`timed out after ${totalMs} ms (HANGUI_DOWNLOAD_TIMEOUT_MS)`));
    }, Math.max(1, leftMs));
    res.on("data", (c: Buffer) => chunks.push(c));
    res.on("end", () => {
      clearTimeout(timer);
      if (!res.complete) reject(new Error("connection closed before the end of the file"));
      else resolve(Buffer.concat(chunks));
    });
    res.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

function get(url: string, leftMs: number, totalMs: number): Promise<IncomingMessage> {
  const target = new URL(url);
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    return Promise.reject(new Error(`unsupported address ${url}`));
  }
  const proxy = proxyFor(target);
  return new Promise((resolve, reject) => {
    let req: ClientRequest;
    const fail = (e: Error) => reject(e);
    const timer = setTimeout(() => {
      req?.destroy(new Error(`timed out after ${totalMs} ms (HANGUI_DOWNLOAD_TIMEOUT_MS)`));
    }, Math.max(1, leftMs));
    const done = (res: IncomingMessage) => {
      clearTimeout(timer);
      resolve(res);
    };
    const onError = (e: Error) => {
      clearTimeout(timer);
      fail(e);
    };
    const headers = { "User-Agent": "hangui-js", "Accept-Encoding": "identity" };
    if (!proxy) {
      const request = target.protocol === "https:" ? httpsRequest : httpRequest;
      req = request(target, { method: "GET", headers, agent: false }, done);
      req.on("error", onError);
      req.end();
      return;
    }
    if (target.protocol === "http:") {
      // Absolute form: GET http://host/path HTTP/1.1 to the proxy.
      req = proxyRequest(proxy, {
        method: "GET",
        path: target.toString(),
        headers: { ...headers, Host: target.host, ...proxyAuth(proxy) },
      });
      req.on("response", done);
      req.on("error", onError);
      req.end();
      return;
    }
    // https: a CONNECT tunnel, then TLS to the real host inside it.
    const port = target.port || "443";
    req = proxyRequest(proxy, {
      method: "CONNECT",
      path: `${target.hostname}:${port}`,
      headers: { Host: `${target.hostname}:${port}`, ...proxyAuth(proxy) },
    });
    req.on("connect", (res: IncomingMessage, socket: Duplex) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        onError(new Error(`proxy ${proxy.host} refused CONNECT ${target.host}: HTTP ${res.statusCode}`));
        return;
      }
      const inner = httpsRequest(
        target,
        {
          method: "GET",
          headers,
          agent: false,
          createConnection: () => tlsConnect({ socket, servername: target.hostname }),
        } as RequestOptions,
        done,
      );
      req = inner;
      inner.on("error", onError);
      inner.end();
    });
    req.on("error", onError);
    req.end();
  });
}

function proxyRequest(proxy: URL, opts: RequestOptions): ClientRequest {
  const request = proxy.protocol === "https:" ? httpsRequest : httpRequest;
  return request({
    ...opts,
    hostname: proxy.hostname.replace(/^\[|\]$/g, ""),
    port: proxy.port || (proxy.protocol === "https:" ? 443 : 80),
    agent: false,
  });
}

function proxyAuth(proxy: URL): Record<string, string> {
  if (!proxy.username) return {};
  const cred = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`;
  return { "Proxy-Authorization": `Basic ${Buffer.from(cred).toString("base64")}` };
}

function envAny(...names: string[]): string | undefined {
  for (const n of names) {
    const v = process.env[n];
    if (v) return v;
  }
  return undefined;
}

/** The proxy for `target` from HTTPS_PROXY/HTTP_PROXY and NO_PROXY, or
 * undefined for a direct connection. */
export function proxyFor(target: URL): URL | undefined {
  const raw =
    target.protocol === "https:"
      ? envAny("HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy")
      : envAny("HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy");
  if (!raw || bypass(target)) return undefined;
  try {
    return new URL(raw.includes("://") ? raw : `http://${raw}`);
  } catch {
    return undefined;
  }
}

function bypass(target: URL): boolean {
  const list = envAny("NO_PROXY", "no_proxy");
  if (!list) return false;
  const host = target.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const port = target.port || (target.protocol === "https:" ? "443" : "80");
  for (let entry of list.split(/[\s,]+/)) {
    entry = entry.trim().toLowerCase();
    if (!entry) continue;
    if (entry === "*") return true;
    let entryPort: string | undefined;
    const m = /^(.*):(\d+)$/.exec(entry);
    if (m && !entry.startsWith("[") && m[1]!.indexOf(":") < 0) {
      entry = m[1]!;
      entryPort = m[2];
    }
    if (entryPort && entryPort !== port) continue;
    const name = entry.replace(/^\*?\./, "");
    if (host === name || host.endsWith(`.${name}`)) return true;
  }
  return false;
}
