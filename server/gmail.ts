/**
 * Google: signing in to the hosted app, and reading Gmail.
 *
 * Gmail is read-only. Lookly asks for gmail.readonly. It reads the sender, the subject and Gmail's own
 * short preview of each message (format=metadata). The body is fetched only when the AI reader is on,
 * only for mail the rules did not already rule out, and it is never stored.
 *
 * One OAuth client of type "Web application" serves both, from GOOGLE_CLIENT_ID and
 * GOOGLE_CLIENT_SECRET. The flow uses PKCE; its state lives in the database for ten minutes and is
 * used once, so it survives Vercel starting a new instance between the redirect and the callback.
 * The refresh token is stored encrypted (see seal in db.ts).
 */
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { GMAIL, SHEETS } from "./config.js";
import { getSetting, one, q, seal, setSetting, unseal } from "./db.js";
import type { Mail } from "./classify.js";

/** "sheets" is a second, separate connection: it may be a different Google account from the mailbox. */
export type Purpose = "login" | "gmail" | "sheets";
type Account = "gmail" | "sheets";

const Stored = z.object({ email: z.string(), refreshToken: z.string(), connectedAt: z.string() });
const TokenReply = z.object({ access_token: z.string(), expires_in: z.number(), refresh_token: z.string().optional(), scope: z.string().optional() });

/** Turns a refused Gmail call into a sentence that says what to change. */
export function readRefusal(status: number, body: string): string {
  if (/SERVICE_DISABLED|accessNotConfigured|has not been used in project|is disabled/i.test(body))
    return "The Gmail API is not enabled in the Google Cloud project that owns this OAuth client. Enable it (APIs & Services, Library, Gmail API), wait a few minutes, then sync again.";
  if (/insufficient.*(scope|permission)|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(body))
    return "Lookly was not given permission to read Gmail. Disconnect Gmail in Settings and connect again, and leave the \"Read your email\" box ticked on Google's screen.";
  if (/quota exceeded|rateLimitExceeded|userRateLimitExceeded|RATE_LIMIT_EXCEEDED/i.test(body))
    return "Gmail is limiting how fast Lookly can read this mailbox (a per-minute limit for each person). Everything read so far is saved. Sync again in a few minutes and it carries on from there.";
  const why = /"message":\s*"([^"]+)"/.exec(body)?.[1];
  return `Gmail answered ${status} for a read${why ? `: ${why}` : "."}`;
}

export const hasClient = () => !!(GMAIL.clientId && GMAIL.clientSecret);

export async function connection(account: Account = "gmail"): Promise<{ email: string; connectedAt: string } | null> {
  const sealed = await getSetting<string | null>(account, null);
  if (!sealed) return null;
  try {
    const s = Stored.parse(JSON.parse(unseal(sealed)));
    return { email: s.email, connectedAt: s.connectedAt };
  } catch {
    return null;
  }
}

/** The Google consent link for signing in, or for connecting Gmail. */
export async function authLink(purpose: Purpose, redirect: string, returnTo: string): Promise<string> {
  if (!hasClient()) throw new Error("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not set.");
  const state = randomBytes(16).toString("hex");
  const verifier = randomBytes(48).toString("base64url");
  await q("DELETE FROM oauth_states WHERE created_at < ?", [Date.now() - 10 * 60_000]);
  await q("INSERT INTO oauth_states (state, verifier, purpose, return_to, created_at) VALUES (?, ?, ?, ?, ?)", [state, verifier, purpose, returnTo, Date.now()]);
  const p = new URLSearchParams({
    client_id: GMAIL.clientId,
    redirect_uri: redirect,
    response_type: "code",
    scope: purpose === "gmail" ? `${GMAIL.scope} openid email` : purpose === "sheets" ? `${SHEETS.scope} openid email` : "openid email",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    ...(purpose === "login" ? { prompt: "select_account" } : { access_type: "offline", prompt: "consent select_account" }),
  });
  return `${GMAIL.authUrl}?${p}`;
}

/** Finishes a sign-in or a Gmail connection. Returns the Google account's address and where to go next. */
export async function finishAuth(state: string, code: string, redirect: string): Promise<{ purpose: Purpose; email: string; returnTo: string }> {
  const p = await one<{ verifier: string; purpose: Purpose; return_to: string; created_at: string | number }>("DELETE FROM oauth_states WHERE state = ? RETURNING verifier, purpose, return_to, created_at", [state]);
  if (!p || Date.now() - Number(p.created_at) > 10 * 60_000) throw new Error("That sign-in link expired. Start again.");
  const t = await token({ client_id: GMAIL.clientId, client_secret: GMAIL.clientSecret, code, code_verifier: p.verifier, grant_type: "authorization_code", redirect_uri: redirect });
  const who = z.object({ email: z.string(), email_verified: z.boolean().optional() }).parse(await (await fetch(GMAIL.userinfo, { headers: { authorization: `Bearer ${t.access_token}` } })).json());
  if (who.email_verified === false) throw new Error("That Google account's address is not verified.");
  if (p.purpose !== "login") {
    const want = p.purpose === "gmail" ? GMAIL.scope : SHEETS.scope;
    if (t.scope !== undefined && !t.scope.split(" ").includes(want))
      throw new Error(p.purpose === "gmail" ? "Google did not give Lookly permission to read Gmail. Connect again and leave the \"Read your email\" box ticked." : "Google did not give Lookly permission to create spreadsheets. Connect again and leave the Drive box ticked.");
    if (!t.refresh_token) throw new Error("Google did not return a refresh token. Remove Lookly at myaccount.google.com/permissions and connect again.");
    await setSetting(p.purpose, seal(JSON.stringify({ email: who.email, refreshToken: t.refresh_token, connectedAt: new Date().toISOString() })));
  }
  return { purpose: p.purpose, email: who.email.toLowerCase(), returnTo: p.return_to };
}

export async function disconnect(account: Account = "gmail"): Promise<void> {
  const sealed = await getSetting<string | null>(account, null);
  if (sealed) {
    try {
      const s = Stored.parse(JSON.parse(unseal(sealed)));
      await fetch(`${GMAIL.revokeUrl}?token=${encodeURIComponent(s.refreshToken)}`, { method: "POST" }).catch(() => undefined);
    } catch {
      // A token that cannot be read cannot be revoked either; it is removed all the same.
    }
  }
  await q("DELETE FROM settings WHERE key = ?", [account]);
}

/** A function that returns a fresh access token for a connected account, or null when it is not connected. */
export async function accessTo(account: Account): Promise<(() => Promise<string>) | null> {
  if (!hasClient()) return null;
  const sealed = await getSetting<string | null>(account, null);
  if (!sealed) return null;
  const stored = Stored.parse(JSON.parse(unseal(sealed)));
  let access = "";
  let until = 0;
  return async () => {
    if (Date.now() < until) return access;
    const t = await token({ client_id: GMAIL.clientId, client_secret: GMAIL.clientSecret, refresh_token: stored.refreshToken, grant_type: "refresh_token" });
    access = t.access_token;
    until = Date.now() + (t.expires_in - 60) * 1000;
    return access;
  };
}

async function token(body: Record<string, string>) {
  const res = await fetch(GMAIL.tokenUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) });
  if (!res.ok) {
    const why = await res.text().catch(() => "");
    throw new Error(/invalid_grant/.test(why) ? "Google no longer accepts Lookly's access (it expired or was revoked). Connect Gmail again in Settings." : `Google refused the token request (${res.status}).`);
  }
  return TokenReply.parse(await res.json());
}

const MessageList = z.object({ messages: z.array(z.object({ id: z.string() })).optional(), nextPageToken: z.string().optional() });
type Part = { mimeType?: string; body?: { data?: string }; parts?: Part[] };
const Message = z.object({
  id: z.string(),
  threadId: z.string().optional(),
  snippet: z.string().default(""),
  internalDate: z.string(),
  payload: z.object({ headers: z.array(z.object({ name: z.string(), value: z.string() })).default([]) }).passthrough(),
});

const entities = (s: string) =>
  s.replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n))).replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** The readable text of a message: its plain-text part, or its HTML with the markup taken out. Links and images are dropped. */
export function bodyText(payload: Part): string {
  const found: Record<string, string[]> = { "text/plain": [], "text/html": [] };
  const walk = (p: Part) => {
    const kind = p.mimeType ?? "";
    if (p.body?.data && kind in found) found[kind]!.push(Buffer.from(p.body.data, "base64url").toString("utf8"));
    for (const c of p.parts ?? []) walk(c);
  };
  walk(payload);
  const plain = found["text/plain"]!.join("\n").trim();
  const text = plain || entities(found["text/html"]!.join("\n").replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ").replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d)[^>]*>/gi, "\n").replace(/<[^>]+>/g, " "));
  return text.replace(/https?:\/\/\S+/g, "[link]").replace(/[ \t\u00a0\u200b-\u200d\ufeff]+/g, " ").replace(/\n\s*\n\s*/g, "\n\n").trim();
}

/** "Stripe Recruiting <no-reply@stripe.com>" → the address and the display name. */
export function parseFrom(from: string): { address: string; name: string } {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(from);
  if (m) return { name: (m[1] ?? "").trim(), address: (m[2] ?? "").trim().toLowerCase() };
  return { name: "", address: from.trim().toLowerCase() };
}

const decode = (s: string) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

export type MailClient = {
  email: string;
  search(query: string, max: number, seen: ReadonlySet<string>): Promise<{ ids: string[]; more: boolean }>;
  /** One message's sender, subject and preview. With `withBody`, its text too (only asked for when the AI reader is on). */
  brief(id: string, withBody?: boolean): Promise<Mail>;
};

export async function client(): Promise<MailClient | null> {
  if (!hasClient()) return null;
  const sealed = await getSetting<string | null>("gmail", null);
  if (!sealed) return null;
  const stored = Stored.parse(JSON.parse(unseal(sealed)));
  const auth = (await accessTo("gmail"))!;
  // Gmail allows a fixed number of units per minute for each person, and a read costs 5. Requests are
  // spaced so a long run stays under it; one that is refused anyway waits out the minute and goes again.
  let slot = 0;
  const get = async (url: string, attempt = 0): Promise<unknown> => {
    const wait = Math.max(0, slot - Date.now());
    slot = Math.max(slot, Date.now()) + GMAIL.spacingMs;
    if (wait) await new Promise((r) => setTimeout(r, wait));
    const res = await fetch(url, { headers: { authorization: `Bearer ${await auth()}` } });
    const limited = res.status === 429 || (res.status === 403 && /rateLimitExceeded|userRateLimitExceeded|RATE_LIMIT_EXCEEDED|quota exceeded/i.test(await res.clone().text().catch(() => "")));
    if ((limited || res.status >= 500) && attempt < 6) {
      const asked = Number(res.headers.get("retry-after"));
      const pause = Number.isFinite(asked) && asked > 0 ? Math.min(asked, 60) * 1000 : limited ? Math.min(60_000, 5000 * 2 ** attempt) : 1000 * 2 ** attempt;
      slot = Math.max(slot, Date.now() + pause);
      await new Promise((r) => setTimeout(r, pause + Math.random() * 400));
      return get(url, attempt + 1);
    }
    if (!res.ok) throw new Error(readRefusal(res.status, await res.text().catch(() => "")));
    return res.json();
  };
  return {
    email: stored.email,
    async search(query, max, seen) {
      const ids: string[] = [];
      let page: string | undefined;
      do {
        const p = new URLSearchParams({ q: query, maxResults: "500", ...(page ? { pageToken: page } : {}) });
        const r = MessageList.parse(await get(`${GMAIL.api}/messages?${p}`));
        const messages = r.messages ?? [];
        for (let i = 0; i < messages.length; i++) {
          const m = messages[i]!;
          if (seen.has(m.id)) continue;
          ids.push(m.id);
          if (ids.length === max) {
            const rest = messages.slice(i + 1);
            return { ids, more: rest.some((other) => !seen.has(other.id)) || !!r.nextPageToken };
          }
        }
        page = r.nextPageToken;
      } while (page);
      return { ids, more: false };
    },
    async brief(id, withBody = false) {
      const p = withBody ? new URLSearchParams({ format: "full" }) : new URLSearchParams([["format", "metadata"], ["metadataHeaders", "From"], ["metadataHeaders", "Subject"]]);
      const m = Message.parse(await get(`${GMAIL.api}/messages/${id}?${p}`));
      const header = (n: string) => m.payload.headers.find((h) => h.name.toLowerCase() === n)?.value ?? "";
      const from = parseFrom(header("from"));
      return { id: m.id, from: from.address, fromName: from.name, subject: header("subject"), snippet: decode(m.snippet), receivedAt: Number(m.internalDate), threadId: m.threadId ?? null, ...(withBody ? { body: bodyText(m.payload as Part) } : {}) };
    },
  };
}
