/**
 * Gmail, read-only. Lookly asks for gmail.readonly and reads three things of each message: the sender,
 * the subject and Gmail's own short preview (format=metadata). It never fetches a body.
 *
 * Sign-in is Google's installed-app flow: a Desktop OAuth client you create in Google Cloud, a
 * loopback redirect to this server, and PKCE. The refresh token is kept in data/gmail.json, readable
 * by your user only. That file is the key to your mailbox: it never leaves this machine and is
 * git-ignored. (jev keeps its token in the macOS Keychain; a file is the portable trade-off here.)
 */
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { DATA_DIR, GMAIL } from "./config.ts";
import type { Mail } from "./classify.ts";

const TOKEN_FILE = path.join(DATA_DIR, "gmail.json");
const CLIENT_FILE = path.join(DATA_DIR, "google-client.json");

const ClientFile = z.object({ installed: z.object({ client_id: z.string(), client_secret: z.string() }) }).or(z.object({ web: z.object({ client_id: z.string(), client_secret: z.string() }) }));
const Stored = z.object({ email: z.string(), refreshToken: z.string(), connectedAt: z.string() });
const TokenReply = z.object({ access_token: z.string(), expires_in: z.number(), refresh_token: z.string().optional() });

type Client = { id: string; secret: string };

function writePrivate(file: string, body: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, body, { mode: 0o600 });
  chmodSync(file, 0o600);
}

export function saveClient(json: string): void {
  const c = ClientFile.parse(JSON.parse(json));
  writePrivate(CLIENT_FILE, JSON.stringify(c));
}

function loadClient(): Client | null {
  if (!existsSync(CLIENT_FILE)) return null;
  const c = ClientFile.parse(JSON.parse(readFileSync(CLIENT_FILE, "utf8")));
  const k = "installed" in c ? c.installed : c.web;
  return { id: k.client_id, secret: k.client_secret };
}

export function connection(): { email: string; connectedAt: string } | null {
  if (!existsSync(TOKEN_FILE)) return null;
  try {
    const s = Stored.parse(JSON.parse(readFileSync(TOKEN_FILE, "utf8")));
    return { email: s.email, connectedAt: s.connectedAt };
  } catch {
    return null;
  }
}

export const hasClient = () => existsSync(CLIENT_FILE);

const pending = new Map<string, { verifier: string; redirect: string; at: number }>();

/** The Google consent link. The state and the PKCE verifier stay in this process for ten minutes. */
export function authLink(redirect: string): string {
  const client = loadClient();
  if (!client) throw new Error("Add your Google OAuth client first (Settings → Gmail).");
  const state = randomBytes(16).toString("hex");
  const verifier = randomBytes(48).toString("base64url");
  pending.set(state, { verifier, redirect, at: Date.now() });
  const q = new URLSearchParams({
    client_id: client.id,
    redirect_uri: redirect,
    response_type: "code",
    scope: `${GMAIL.scope} openid email`,
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  });
  return `${GMAIL.authUrl}?${q}`;
}

export async function finishAuth(state: string, code: string): Promise<string> {
  const p = pending.get(state);
  pending.delete(state);
  if (!p || Date.now() - p.at > 10 * 60_000) throw new Error("That sign-in link expired. Start again from Settings.");
  const client = loadClient();
  if (!client) throw new Error("The Google OAuth client is missing.");
  const t = await token({ client_id: client.id, client_secret: client.secret, code, code_verifier: p.verifier, grant_type: "authorization_code", redirect_uri: p.redirect });
  if (!t.refresh_token) throw new Error("Google did not return a refresh token. Remove Lookly's access at myaccount.google.com/permissions and connect again.");
  const profile = z.object({ emailAddress: z.string() }).parse(await (await fetch(`${GMAIL.api}/profile`, { headers: { authorization: `Bearer ${t.access_token}` } })).json());
  writePrivate(TOKEN_FILE, JSON.stringify({ email: profile.emailAddress, refreshToken: t.refresh_token, connectedAt: new Date().toISOString() }));
  return profile.emailAddress;
}

export async function disconnect(): Promise<void> {
  if (existsSync(TOKEN_FILE)) {
    const s = Stored.safeParse(JSON.parse(readFileSync(TOKEN_FILE, "utf8")));
    if (s.success) await fetch(`${GMAIL.revokeUrl}?token=${encodeURIComponent(s.data.refreshToken)}`, { method: "POST" }).catch(() => undefined);
    rmSync(TOKEN_FILE);
  }
}

async function token(body: Record<string, string>) {
  const res = await fetch(GMAIL.tokenUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) });
  if (!res.ok) throw new Error(`Google refused the token request (${res.status}). Connect Gmail again in Settings.`);
  return TokenReply.parse(await res.json());
}

const MessageList = z.object({ messages: z.array(z.object({ id: z.string() })).optional(), nextPageToken: z.string().optional() });
const Message = z.object({
  id: z.string(),
  snippet: z.string().default(""),
  internalDate: z.string(),
  payload: z.object({ headers: z.array(z.object({ name: z.string(), value: z.string() })).default([]) }),
});

/** "Stripe Recruiting <no-reply@stripe.com>" → the address and the display name. */
export function parseFrom(from: string): { address: string; name: string } {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(from);
  if (m) return { name: (m[1] ?? "").trim(), address: (m[2] ?? "").trim().toLowerCase() };
  return { name: "", address: from.trim().toLowerCase() };
}

const decode = (s: string) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

export type MailClient = { email: string; search(query: string, max: number): Promise<string[]>; brief(id: string): Promise<Mail> };

export async function client(): Promise<MailClient | null> {
  const c = loadClient();
  if (!c || !existsSync(TOKEN_FILE)) return null;
  const stored = Stored.parse(JSON.parse(readFileSync(TOKEN_FILE, "utf8")));
  let access = "";
  let until = 0;
  const auth = async () => {
    if (Date.now() < until) return access;
    const t = await token({ client_id: c.id, client_secret: c.secret, refresh_token: stored.refreshToken, grant_type: "refresh_token" });
    access = t.access_token;
    until = Date.now() + (t.expires_in - 60) * 1000;
    return access;
  };
  const get = async (url: string) => {
    const res = await fetch(url, { headers: { authorization: `Bearer ${await auth()}` } });
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, 2000));
      return get(url);
    }
    if (!res.ok) throw new Error(`Gmail answered ${res.status} for a read.`);
    return res.json();
  };
  return {
    email: stored.email,
    async search(query, max) {
      const ids: string[] = [];
      let page: string | undefined;
      do {
        const q = new URLSearchParams({ q: query, maxResults: String(Math.min(500, max - ids.length)), ...(page ? { pageToken: page } : {}) });
        const r = MessageList.parse(await get(`${GMAIL.api}/messages?${q}`));
        ids.push(...(r.messages ?? []).map((m) => m.id));
        page = r.nextPageToken;
      } while (page && ids.length < max);
      return ids;
    },
    async brief(id) {
      const q = new URLSearchParams([["format", "metadata"], ["metadataHeaders", "From"], ["metadataHeaders", "Subject"]]);
      const m = Message.parse(await get(`${GMAIL.api}/messages/${id}?${q}`));
      const header = (n: string) => m.payload.headers.find((h) => h.name.toLowerCase() === n)?.value ?? "";
      const from = parseFrom(header("from"));
      return { id: m.id, from: from.address, fromName: from.name, subject: header("subject"), snippet: decode(m.snippet), receivedAt: Number(m.internalDate) };
    },
  };
}

export const gmailLink = (id: string) => `https://mail.google.com/mail/u/0/#all/${id}`;
