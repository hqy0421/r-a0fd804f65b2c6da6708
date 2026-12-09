import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const built = new URL("../dist/", import.meta.url);
const mime = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8"
};

export async function serve(port) {
  const manifest = JSON.parse(await readFile(new URL("manifest.json", built), "utf8"));
  const assets = new Map();
  for (const key of [...Object.keys(manifest), "manifest.json"]) {
    assets.set("/" + key, {
      body: await readFile(new URL(key, built)),
      type: mime[key.split(".").at(-1)]
    });
  }
  assets.set("/", assets.get("/index.html"));
  const server = createServer((request, response) => {
    const asset = assets.get(request.url.split("?")[0]);
    if (!["GET", "HEAD"].includes(request.method)) {
      response.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    if (!asset) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      "Content-Type": asset.type,
      "Content-Length": asset.body.length,
      "Cache-Control": "no-store"
    });
    response.end(request.method === "HEAD" ? undefined : asset.body);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const port = Number(process.env.FRAMEQUEUE_PORT ?? 4343);
  const server = await serve(port);
  console.log("FrameQueue · http://127.0.0.1:" + server.address().port + "/");
}
