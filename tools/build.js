import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = resolve(root, "dist");
const sources = ["editor", "layout", "preview", "samples", "scheduler", "studio", "timing"];
const files = ["index.html"];
for (const directory of sources) {
  for (const name of await readdir(join(root, directory))) {
    if (/\.(js|css)$/.test(name)) files.push(directory + "/" + name);
  }
}
const paths = new Set(files);
const payloads = new Map();
const manifest = {};
for (const file of files.sort()) {
  const input = join(root, file);
  const content = await readFile(input);
  if (file.endsWith(".js")) {
    const check = spawnSync(process.execPath, ["--check", input], { encoding: "utf8" });
    if (check.status !== 0) throw new Error(check.stderr || "Cannot check " + file);
    const imports = content.toString().matchAll(/\bfrom\s+["']([^"']+)["']/g);
    for (const [, source] of imports) {
      const target = new URL(source, new URL(file, "https://framequeue.invalid/")).pathname.slice(1);
      if (!source.startsWith(".") || !paths.has(target)) throw new Error("Unpackaged import " + source + " in " + file);
    }
  }
  payloads.set(file, content);
  manifest[file] = { bytes: content.length, sha256: createHash("sha256").update(content).digest("hex") };
}
await rm(output, { recursive: true, force: true });
for (const [file, content] of payloads) {
  const target = join(output, file);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content);
}
await writeFile(join(output, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log("Built " + files.length + " static files in dist");
