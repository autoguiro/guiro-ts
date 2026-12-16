// guiro — drive any desktop GUI from tests through `guiro serve`.
// Contract: https://github.com/autoguiro/guiro/blob/v0.3.0/docs/plan/contracts.md §10, §11.

export {
  App,
  connect,
  Guiro,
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
export { Recording, type RecordInfo, type RecordOptions } from "./record.js";
export { ensureBinary, type EnsureBinaryOptions } from "./binary.js";
export {
  AmbiguousError,
  BinaryNotFoundError,
  DisabledError,
  DownloadFailedError,
  ForbiddenError,
  GuiroError,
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
  type GuiroErrorInit,
} from "./errors.js";
export type * from "./types.js";
export { PROTOCOL } from "./protocol.js";
export { VERSION } from "./version.js";
