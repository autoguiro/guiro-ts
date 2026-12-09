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

export interface HanguiErrorInit {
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
export class HanguiError extends Error {
  /** Error code: contracts.md §6, or an SDK code of §11.4. */
  readonly code: ErrorCode | (string & {});
  /** What went wrong (the server's `message`), without the fix. */
  readonly detail: string;
  readonly fix: string | undefined;
  readonly candidates: string[];
  readonly status: number | undefined;

  constructor(code: string, init: HanguiErrorInit = {}) {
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

function formatMessage(code: string, detail: string, init: HanguiErrorInit): string {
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

export class InternalError extends HanguiError {}
export class UsageError extends HanguiError {}
export class NotFoundError extends HanguiError {}
export class AmbiguousError extends HanguiError {}
export class UnsupportedError extends HanguiError {}
export class PermissionDeniedError extends HanguiError {}
export class TimeoutError extends HanguiError {}
export class StaleError extends HanguiError {}
export class DisabledError extends HanguiError {}
export class PortInUseError extends HanguiError {}
export class ForbiddenError extends HanguiError {}
/** No hangui answers at the address (contracts.md §11.2 `connect`). */
export class NotRunningError extends HanguiError {}
/** The server speaks another protocol than this SDK (contracts.md §11.2). */
export class ProtocolMismatchError extends HanguiError {}
/** `hangui serve` exited or did not get ready in time (contracts.md §11.2). */
export class ServerStartFailedError extends HanguiError {}
/** No binary, and downloading is off or impossible (contracts.md §11.6). */
export class BinaryNotFoundError extends HanguiError {}
/** Network, HTTP status or checksum failed while downloading (§11.6). */
export class DownloadFailedError extends HanguiError {}

const BY_CODE: Record<ErrorCode, new (code: string, init?: HanguiErrorInit) => HanguiError> = {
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
export function makeError(code: string, init: HanguiErrorInit = {}): HanguiError {
  const Type = Object.prototype.hasOwnProperty.call(BY_CODE, code)
    ? BY_CODE[code as ErrorCode]
    : HanguiError;
  return new Type(code, init);
}

/** The error for a server's JSON error body (contracts.md §6). */
export function errorFromBody(body: ErrorBody, status?: number): HanguiError {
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
