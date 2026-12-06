/**
 * Lookly on Vercel. vercel.json rewrites /api/*, /auth/* and /oauth/callback to this one function,
 * marking which with a query parameter; the original path is put back before the shared handler
 * sees the request. The web app itself is served as static files from web/dist.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { handle } from "../server/app.js";

/** The path the browser asked for, from the rewrite's marker. Exported for tests. */
export function originalUrl(raw: string): string {
  const url = new URL(raw, "http://x");
  if (url.pathname !== "/api" && url.pathname !== "/api/index") return raw;
  const marks: [string, (v: string) => string][] = [
    ["__api", (v) => `/api/${v}`],
    ["__auth", (v) => `/auth/${v}`],
    ["__oauth", () => "/oauth/callback"],
  ];
  for (const [key, to] of marks) {
    const v = url.searchParams.get(key);
    if (v === null) continue;
    url.searchParams.delete(key);
    // Vercel also passes the rewrite's own capture as "path".
    url.searchParams.delete("path");
    const rest = url.searchParams.toString();
    return `${to(v)}${rest ? `?${rest}` : ""}`;
  }
  return raw;
}

export default async function lookly(req: IncomingMessage, res: ServerResponse) {
  req.url = originalUrl(req.url ?? "/");
  if (!(await handle(req, res))) {
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "Not found." }));
  }
}
