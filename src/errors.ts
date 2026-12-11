// Errors (contracts.md §6, §11.4). One base type, one subtype per code. An
// unknown code from a newer server is the base type with that code.

import type { ErrorCode } from "./types.js";

/** The JSON error body of the server (contracts.md §6). */
export interface ErrorBody {
  error: string;
  message?: string;
  fix?: string;
  candidates?: string[];
  cause?: ErrorBody;
  [key: string]: unknown;
}

export interface GuiroErrorInit {
  /** What went wrong, without the fix (the server's `message`). */
  detail?: string;
  fix?: string;
  candidates?: string[];
  /** The last error before a `timeout` (contracts.md §10.4), or the error a
   * download failed with. */
  cause?: unknown;
  /** HTTP status, when the error came from the server. */
  status?: number;
}

/**
 * Every error of the SDK. `message` is the full text — what went wrong, the
 * fix, the candidates and the cause — because it is what a person or an AI
 * fixing the test reads. The parts are also fields.
 */
export class GuiroError extends Error {
  /** Error code: contracts.md §6, or an SDK code of §11.4. */
  readonly code: ErrorCode | (string & {});
  /** What went wrong (the server's `message`), without the fix. */
  readonly detail: string;
  readonly fix: string | undefined;
  readonly candidates: string[];
  readonly status: number | undefined;

  constructor(code: string, init: GuiroErrorInit = {}) {
    const detail = init.detail ?? code;
    super(formatMessage(code, detail, init), init.cause === undefined ? undefined : { cause: init.cause });
    this.name = new.target.name;
    this.code = code;
    this.detail = detail;
    this.fix = init.fix;
    this.candidates = init.candidates ?? [];
    this.status = init.status;
  }
}

function formatMessage(code: string, detail: string, init: GuiroErrorInit): string {
  let text = `${code}: ${detail}`;
  if (init.candidates?.length) {
    text += `\ncandidates:\n${init.candidates.map((c) => `  - ${c}`).join("\n")}`;
  }
  if (init.cause !== undefined) {
    const cause = init.cause instanceof Error ? init.cause.message : String(init.cause);
    text += `\ncause: ${cause.replace(/\n/g, "\n  ")}`;
  }
  if (init.fix) text += `\nfix: ${init.fix}`;
  return text;
}

export class InternalError extends GuiroError {}
export class UsageError extends GuiroError {}
export class NotFoundError extends GuiroError {}
export class AmbiguousError extends GuiroError {}
export class UnsupportedError extends GuiroError {}
export class PermissionDeniedError extends GuiroError {}
export class TimeoutError extends GuiroError {}
export class StaleError extends GuiroError {}
export class DisabledError extends GuiroError {}
export class PortInUseError extends GuiroError {}
export class ForbiddenError extends GuiroError {}
/** No guiro answers at the address (contracts.md §11.2 `connect`). */
export class NotRunningError extends GuiroError {}
/** The server speaks another protocol than this SDK (contracts.md §11.2). */
export class ProtocolMismatchError extends GuiroError {}
/** `guiro serve` exited or did not get ready in time (contracts.md §11.2). */
export class ServerStartFailedError extends GuiroError {}
/** No binary, and downloading is off or impossible (contracts.md §11.6). */
export class BinaryNotFoundError extends GuiroError {}
/** Network, HTTP status or checksum failed while downloading (§11.6). */
export class DownloadFailedError extends GuiroError {}

const BY_CODE: Record<ErrorCode, new (code: string, init?: GuiroErrorInit) => GuiroError> = {
  internal: InternalError,
  usage: UsageError,
  not_found: NotFoundError,
  ambiguous: AmbiguousError,
  unsupported: UnsupportedError,
  permission_denied: PermissionDeniedError,
  timeout: TimeoutError,
  stale: StaleError,
  disabled: DisabledError,
  port_in_use: PortInUseError,
  forbidden: ForbiddenError,
  not_running: NotRunningError,
  protocol_mismatch: ProtocolMismatchError,
  server_start_failed: ServerStartFailedError,
  binary_not_found: BinaryNotFoundError,
  download_failed: DownloadFailedError,
};

/** The error for `code`: its subtype, or the base type for a code this SDK
 * does not know. */
export function makeError(code: string, init: GuiroErrorInit = {}): GuiroError {
  const Type = Object.prototype.hasOwnProperty.call(BY_CODE, code)
    ? BY_CODE[code as ErrorCode]
    : GuiroError;
  return new Type(code, init);
}

/** The error for a server's JSON error body (contracts.md §6). */
export function errorFromBody(body: ErrorBody, status?: number): GuiroError {
  return makeError(body.error, {
    detail: body.message,
    fix: body.fix,
    candidates: Array.isArray(body.candidates) ? body.candidates : undefined,
    cause: isErrorBody(body.cause) ? errorFromBody(body.cause) : undefined,
    status,
  });
}

export function isErrorBody(value: unknown): value is ErrorBody {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { error?: unknown }).error === "string"
  );
}
