/**
 * Lookly on your Mac: the API (server/app.ts), the built web app, and the daily schedule.
 * Listens on 127.0.0.1 only. On Vercel, api/index.ts takes this file's place.
 */
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { DATABASE_URL, ROOT, SERVER } from "./config.js";
import { db } from "./db.js";
import { handle } from "./app.js";
import { startScheduler } from "./sync.js";

const DIST = path.join(ROOT, "web", "dist");
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json" };

const server = createServer(async (req, res) => {
  if (await handle(req, res)) return;
  if (!existsSync(DIST)) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end("<p style='font:15px system-ui;padding:40px'>The web app is not built. Run <code>npm run build</code>, or use <code>npm run dev</code> and open http://localhost:5173.</p>");
  }
  // The built app. Any other path is one of the app's own routes.
  const url = new URL(req.url ?? "/", "http://localhost");
  const file = path.join(DIST, path.normalize(decodeURIComponent(url.pathname)));
  const target = file.startsWith(DIST + path.sep) && existsSync(file) && statSync(file).isFile() ? file : path.join(DIST, "index.html");
  res.writeHead(200, { "content-type": TYPES[path.extname(target)] ?? "application/octet-stream", "x-content-type-options": "nosniff" });
  res.end(readFileSync(target));
});

await db();
server.listen(SERVER.port, SERVER.host, () => {
  console.log(`Lookly is running at http://localhost:${SERVER.port}${DATABASE_URL ? " (shared database)" : ""}`);
  // With a shared database the hosted app's cron does the daily run; your Mac runs it only when it keeps its own data.
  if (!DATABASE_URL) startScheduler((s) => console.log(s));
});
