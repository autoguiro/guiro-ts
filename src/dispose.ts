// `await using` needs Symbol.asyncDispose; Node 18 does not have it yet. The
// registered symbol is the one Node itself uses where it has it.
export const asyncDispose: typeof Symbol.asyncDispose =
  (Symbol as { asyncDispose?: typeof Symbol.asyncDispose }).asyncDispose ??
  (Symbol.for("nodejs.asyncDispose") as typeof Symbol.asyncDispose);
if (!(Symbol as { asyncDispose?: symbol }).asyncDispose) {
  Object.defineProperty(Symbol, "asyncDispose", { value: asyncDispose });
}
