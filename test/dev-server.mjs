// Local preview: serves public/ and routes /api/* to the core logic with an in-memory store.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { makeApi } from "../lib/core.mjs";
import { memStore } from "./mem-store.mjs";

const api = makeApi(memStore());
const PORT = process.env.PORT || 8888;
http.createServer(async (req, res) => {
  if (req.url.startsWith("/api/")) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const r = await api.handle(new Request("http://localhost" + req.url, { method: req.method, body: req.method === "POST" ? body : undefined }));
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(await r.text()); return;
  }
  try { res.writeHead(200, { "content-type": "text/html" }); res.end(await readFile(new URL("../public/index.html", import.meta.url))); }
  catch { res.writeHead(404); res.end(); }
}).listen(PORT, () => console.log(`Christmas Name Hat dev server on http://localhost:${PORT}`));
