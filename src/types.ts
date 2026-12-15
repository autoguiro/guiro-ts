// Data shapes of the guiro HTTP API (contracts.md §1–§6, §10). Field names
// are the JSON names, as the server sends them.

/** Normalized roles (contracts.md §2). */
export type Role =
  | "application"
  | "window"
  | "dialog"
  | "pane"
  | "group"
  | "button"
  | "toggle_button"
  | "check_box"
  | "radio_button"
  | "combo_box"
  | "edit"
  | "text"
  | "document"
  | "link"
  | "image"
  | "list"
  | "list_item"
  | "tree"
  | "tree_item"
  | "table"
  | "row"
  | "cell"
  | "column_header"
  | "tab_list"
  | "tab"
  | "tab_panel"
  | "menu_bar"
  | "menu"
  | "menu_item"
  | "tool_bar"
  | "status_bar"
  | "progress_bar"
  | "slider"
  | "spin_button"
  | "scroll_bar"
  | "separator"
  | "tooltip"
  | "heading"
  | "unknown";

/** Element states (contracts.md §1), in the order the server lists them. */
export type State =
  | "enabled"
  | "visible"
  | "showing"
  | "offscreen"
  | "focusable"
  | "focused"
  | "selectable"
  | "selected"
  | "checkable"
  | "checked"
  | "mixed"
  | "expandable"
  | "expanded"
  | "editable"
  | "read_only"
  | "modal"
  | "busy"
  | "default";

/** Where a node came from (architecture.md "source ladder"). */
export type Source = "a11y" | "probe" | "cdp" | "vision";

/** Semantic actions (contracts.md §4). */
export type SemanticAction =
  | "invoke"
  | "focus"
  | "set_value"
  | "toggle"
  | "expand"
  | "collapse"
  | "select"
  | "scroll_into_view";

/** Input actions (contracts.md §4). */
export type InputAction = "click" | "type" | "key";

export type Action = SemanticAction | InputAction;

/** How an action was carried out (contracts.md §4). */
export type Via = "semantic" | "in_process" | "input";

export type MouseButton = "left" | "right" | "middle";

/** `string & {}` keeps editor completion for the known names while accepting
 * names a newer server may add. */
type Open<T extends string> = T | (string & {});

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** An element of the GUI tree (contracts.md §1). Absent fields are fields the
 * OS did not give. */
export interface Node {
  role: Open<Role>;
  native_role?: string;
  source?: Open<Source>;
  /** Only for `source: "vision"`, 0..1. */
  confidence?: number;
  name?: string;
  description?: string;
  value?: string;
  native_id?: string;
  class?: string;
  app?: string;
  pid?: number;
  bounds?: Rect;
  window_bounds?: Rect;
  states?: Open<State>[];
  actions?: Open<Action>[];
  child_count?: number;
  /** Only in `tree` results. */
  children?: Node[];
  /** Only in `apps` results: every source that serves this application. */
  sources?: Open<Source>[];
}

/** Result of an action (contracts.md §4). `target` is absent for input that
 * needs no element (a key press into the focus). */
export interface ActionResult {
  ok: true;
  action: Open<Action>;
  via: Open<Via>;
  target?: Node;
}

/** One `doctor` check (contracts.md §8). */
export interface Check {
  name: string;
  status: Open<"ok" | "warning" | "missing">;
  detail?: string;
  fix?: string;
}

/** `GET /v1/health` (contracts.md §10.3). */
export interface Health {
  name: "guiro";
  version: string;
  protocol: number;
  pid: number;
  fixture: boolean;
  /** What the server offers beyond protocol 1: `"marks"`, `"record"`. Absent before guiro 0.3.0. */
  features?: string[];
}

/** `POST /v1/selector` (contracts.md §10.3). */
export interface SelectorInfo {
  selector: string;
  unique: boolean;
  alternatives: string[];
}

/** `POST /v1/launch` (contracts.md §10.3). */
export interface LaunchInfo {
  pid: number;
  app: Node;
  sources: Open<Source>[];
  log: string;
}

export interface Point {
  x: number;
  y: number;
}

/** Error codes the server sends (contracts.md §6). */
export type ServerErrorCode =
  | "internal"
  | "usage"
  | "not_found"
  | "ambiguous"
  | "unsupported"
  | "permission_denied"
  | "timeout"
  | "stale"
  | "disabled"
  | "port_in_use"
  | "forbidden";

/** Error codes the SDK itself raises (contracts.md §11.4). */
export type SdkErrorCode =
  | "not_running"
  | "protocol_mismatch"
  | "port_in_use"
  | "server_start_failed"
  | "binary_not_found"
  | "download_failed";

export type ErrorCode = ServerErrorCode | SdkErrorCode;
