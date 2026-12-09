// A minimal tar reader (ustar, GNU long names, pax paths): Node has no tar in
// its standard library, and the SDK has no dependencies.

/** @returns {{ name: string, type: "file" | "dir" | "other", data: Buffer }[]} */
export function untar(buf) {
  const out = [];
  let offset = 0;
  let longName;
  while (offset + 512 <= buf.length) {
    const header = buf.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const str = (start, len) => {
      const s = header.subarray(start, start + len);
      const end = s.indexOf(0);
      return s.subarray(0, end < 0 ? len : end).toString("utf8");
    };
    const size = parseInt(str(124, 12).trim() || "0", 8);
    const flag = String.fromCharCode(header[156] || 48);
    const magic = str(257, 6);
    let name = str(0, 100);
    if (magic.startsWith("ustar")) {
      const prefix = str(345, 155);
      if (prefix) name = `${prefix}/${name}`;
    }
    const data = buf.subarray(offset + 512, offset + 512 + size);
    offset += 512 + Math.ceil(size / 512) * 512;
    if (flag === "L") {
      longName = data.toString("utf8").replace(/\0+$/, "");
      continue;
    }
    if (flag === "x") {
      const m = /\d+ path=([^\n]*)\n/.exec(data.toString("utf8"));
      if (m) longName = m[1];
      continue;
    }
    if (flag === "g") continue;
    if (longName) {
      name = longName;
      longName = undefined;
    }
    name = name.replace(/^\.\//, "");
    const type = flag === "0" || flag === "\0" ? "file" : flag === "5" ? "dir" : "other";
    if (name.split("/").includes("..")) throw new Error(`tar: unsafe path ${name}`);
    out.push({ name, type, data: Buffer.from(data) });
  }
  return out;
}
