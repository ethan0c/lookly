/**
 * Who may use the hosted app: one Google account, OWNER_EMAIL. A sign-in sets a signed, HttpOnly
 * session cookie; nothing about the session is stored. Locally there is no sign-in: the server
 * listens on localhost only and checks the Host header instead.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { AUTH } from "./config.js";
import { signingKey } from "./db.js";

const sign = (body: string) => createHmac("sha256", signingKey()).update(`session:${body}`).digest("base64url");

export function sessionCookie(email: string): string {
  const exp = Date.now() + AUTH.sessionDays * 86_400_000;
  const body = Buffer.from(JSON.stringify({ email, exp })).toString("base64url");
  return `${AUTH.cookie}=${body}.${sign(body)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${AUTH.sessionDays * 86_400}`;
}

export const clearCookie = () => `${AUTH.cookie}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export function cookieOf(req: IncomingMessage, name: string): string | null {
  for (const part of String(req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

/** The signed-in owner's address, or null. A session for anyone but OWNER_EMAIL is not a session. */
export function sessionOf(req: IncomingMessage): string | null {
  const raw = cookieOf(req, AUTH.cookie);
  if (!raw || !AUTH.ownerEmail) return null;
  const [body, sig] = raw.split(".");
  if (!body || !sig) return null;
  const want = Buffer.from(sign(body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const s = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { email: string; exp: number };
    return s.exp > Date.now() && s.email === AUTH.ownerEmail ? s.email : null;
  } catch {
    return null;
  }
}

/** Vercel Cron sends `Authorization: Bearer $CRON_SECRET` when CRON_SECRET is set. */
export function isCron(req: IncomingMessage): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const want = Buffer.from(`Bearer ${secret}`);
  const got = Buffer.from(String(req.headers.authorization ?? ""));
  return want.length === got.length && timingSafeEqual(want, got);
}
