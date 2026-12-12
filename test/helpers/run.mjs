// Child process for test/download.test.mjs: runs one SDK entry point with the
// environment the test gave it and prints the outcome as one JSON line.
//   node run.mjs '{"mode":"start"|"ensure","fixture":…,"checksums":{…}}'

import { ensureBinary, start } from "@autoguiro/guiro";

const cfg = JSON.parse(process.argv[2]);
try {
  if (cfg.mode === "ensure") {
    const path = await ensureBinary({ checksums: cfg.checksums });
    console.log(JSON.stringify({ ok: true, path }));
  } else {
    const h = await start({ port: 0, fixture: cfg.fixture, checksums: cfg.checksums });
    const apps = await h.apps();
    await h.close();
    console.log(JSON.stringify({ ok: true, apps: apps.map((a) => a.name) }));
  }
} catch (err) {
  console.log(JSON.stringify({ ok: false, code: err.code, name: err.name, message: err.message }));
}
