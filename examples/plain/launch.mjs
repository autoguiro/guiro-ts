// A script in three lines, plain JavaScript: launch() finds or downloads
// guiro, starts it, launches the application; app.close() stops both.
//
//   node examples/plain/launch.mjs [command] [selector]
//   node examples/plain/launch.mjs gnome-calculator 'button[name="7"]'

import { launch } from "@autoguiro/guiro";

const defaults = {
  linux: ["gnome-calculator", 'button[name="7"]'],
  win32: ["charmap.exe", 'button[name="Select"]'],
  darwin: ["/System/Applications/TextEdit.app/Contents/MacOS/TextEdit", "window"],
};
const [command, selector] = [process.argv[2], process.argv[3]].map((v, i) => v ?? defaults[process.platform]?.[i]);

const app = await launch(command);
try {
  console.log(`launched ${app.name} (pid ${app.pid})`);
  const node = await app.locator(selector).inspect();
  console.log(`${selector} →`, node.role, JSON.stringify(node.name ?? ""), node.states?.join(",") ?? "");
  console.log(await app.tree({ depth: 3, format: "text" }));
} finally {
  await app.close();
}
