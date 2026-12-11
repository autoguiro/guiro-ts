// `npx guiro fetch` — find or download the guiro binary (contracts.md §11.6)
// and print its path; for CI images and to fill the cache ahead of a run.
// Any other arguments go to the guiro binary itself: `npx guiro tree`.

import { spawn } from "node:child_process";

import { ensureBinary } from "./binary.js";
import { GuiroError } from "./errors.js";
import { VERSION } from "./version.js";

const USAGE = `usage: guiro fetch        find or download guiro ${VERSION}, print its path
       guiro <args…>      run the guiro binary with these arguments

Search order: GUIRO_BIN, PATH, cache (GUIRO_CACHE_DIR), download
(GUIRO_DOWNLOAD_URL; GUIRO_DOWNLOAD=0 forbids it).`;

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
      process.stderr.write(`guiro: cannot run ${binary}: ${err.message}\n`);
      done(1);
    });
    child.on("exit", (code, signal) => done(code ?? (signal ? 1 : 0)));
  });
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    if (err instanceof GuiroError) {
      process.stderr.write(`guiro: ${err.message.replace(/\n/g, "\nguiro: ")}\n`);
      process.exit(1);
    }
    throw err;
  },
);
