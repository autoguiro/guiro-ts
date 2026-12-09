// `npx hangui fetch` — find or download the hangui binary (contracts.md §11.6)
// and print its path; for CI images and to fill the cache ahead of a run.
// Any other arguments go to the hangui binary itself: `npx hangui tree`.

import { spawn } from "node:child_process";

import { ensureBinary } from "./binary.js";
import { HanguiError } from "./errors.js";
import { VERSION } from "./version.js";

const USAGE = `usage: hangui fetch        find or download hangui ${VERSION}, print its path
       hangui <args…>      run the hangui binary with these arguments

Search order: HANGUI_BIN, PATH, cache (HANGUI_CACHE_DIR), download
(HANGUI_DOWNLOAD_URL; HANGUI_DOWNLOAD=0 forbids it).`;

async function main(argv: string[]): Promise<number> {
  if (argv[0] === "fetch" && argv.length === 1) {
    process.stdout.write(`${await ensureBinary()}\n`);
    return 0;
  }
  if (argv.length === 0 || argv[0] === "--help-sdk") {
    process.stdout.write(`${USAGE}\n`);
    return argv.length === 0 ? 2 : 0;
  }
  const binary = await ensureBinary();
  return new Promise<number>((done) => {
    const child = spawn(binary, argv, { stdio: "inherit", windowsHide: false });
    child.on("error", (err) => {
      process.stderr.write(`hangui: cannot run ${binary}: ${err.message}\n`);
      done(1);
    });
    child.on("exit", (code, signal) => done(code ?? (signal ? 1 : 0)));
  });
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    if (err instanceof HanguiError) {
      process.stderr.write(`hangui: ${err.message.replace(/\n/g, "\nhangui: ")}\n`);
      process.exit(1);
    }
    throw err;
  },
);
