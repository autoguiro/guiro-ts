// hangui — drive any desktop GUI from tests through `hangui serve`.
// Contract: https://github.com/insigmo/hangui/blob/v0.1.0/docs/plan/contracts.md §10, §11.

export {
  App,
  connect,
  Hangui,
  isRunning,
  launch,
  Locator,
  start,
  type ActOptions,
  type ClickOptions,
  type ConnectOptions,
  type InspectTarget,
  type LaunchOptions,
  type ScreenshotOptions,
  type ScreenshotTarget,
  type StartOptions,
  type TimeoutOptions,
  type TreeOptions,
  type WaitOptions,
} from "./client.js";
export { ensureBinary, type EnsureBinaryOptions } from "./binary.js";
export {
  AmbiguousError,
  BinaryNotFoundError,
  DisabledError,
  DownloadFailedError,
  ForbiddenError,
  HanguiError,
  InternalError,
  NotFoundError,
  NotRunningError,
  PermissionDeniedError,
  PortInUseError,
  ProtocolMismatchError,
  ServerStartFailedError,
  StaleError,
  TimeoutError,
  UnsupportedError,
  UsageError,
  type HanguiErrorInit,
} from "./errors.js";
export type * from "./types.js";
export { PROTOCOL } from "./protocol.js";
export { VERSION } from "./version.js";
