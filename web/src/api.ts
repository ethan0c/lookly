import { useCallback, useEffect, useRef, useState } from "react";

export type Status = "applied" | "action" | "assessment" | "interview" | "offer" | "rejected" | "closed" | "withdrawn";
export type Stage = "application" | "assessment" | "interview" | "offer";
export type Kind = "confirmation" | "rejection" | "assessment" | "interview" | "offer" | "action";

export type Application = {
  id: number;
  company: string;
  role: string;
  job_id: string | null;
  location: string | null;
  url: string | null;
  source: "email" | "jev" | "manual" | "import";
  status: Status;
  stage: Stage;
  status_locked: number;
  applied_at: string | null;
  updated_at: string | null;
  notes: string | null;
  pay_hourly: number | null;
  starred: number;
  created_at: string;
  last_event?: string | null;
  events?: number;
};
export type Event = { id: number; application_id: number; kind: string; at: string; subject: string | null; sender: string | null; gmail_id: string | null; detail: string | null };
export type Known = { id: number; company: string; role: string; job_id: string | null };
export type InboxItem = { gmail_id: string; sender: string; sender_name: string; subject: string; snippet: string; received_at: string; kind: Kind | null; company: string | null; role: string | null; application_id: number | null; reason: string; candidates: Known[] };
export type SyncRun = { id: number; started_at: string; finished_at: string | null; trigger: string; scanned: number; added: number; updated: number; pending: number; more: number; error: string | null };
export type SyncResult = { scanned: number; added: number; updated: number; pending: number; ignored: number; more: boolean };

/** Thrown when the hosted app wants a sign-in. */
export class SignInNeeded extends Error {}
export type AppState = {
  mode: "hosted" | "local";
  owner: string | null;
  gmail: { email: string; connectedAt: string } | null;
  hasClient: boolean;
  syncing: boolean;
  settings: { syncTime: string; autoSync: boolean; firstRunDays: number; lastGoodSync: string | null; pinned: Record<string, string> };
  runs: SyncRun[];
  jev: { path: string; found: boolean; profile: boolean; queue: boolean; amend: boolean } | null;
  pendingInbox: number;
};
export type Stats = {
  total: number;
  active: number;
  byStatus: Record<Status, number>;
  funnel: { stage: Stage; n: number }[];
  responseRate: number;
  undated: number;
  weekly: { start: string; n: number }[];
  recent: { kind: string; at: string; subject: string | null; company: string; role: string; application_id: number }[];
  pendingInbox: number;
};
export type QueueJob = { id: string; company: string; title: string; url: string; ats: string; location: string; score: number | null; reasons: string[]; status: string; statusReason: string | null; prepared: boolean; ready: boolean | null; postedAt: string | null };
export type Task = { id: string; jobId: string; step: "prepare" | "amend" | "send" | "close"; state: "running" | "done" | "failed"; startedAt: string; finishedAt: string | null; output: string; result: unknown };
export type Flag = "sensitive" | "mismatch" | "unsure" | "failed" | "empty" | "open" | "edited";
export type ReviewField = {
  selector: string;
  kind: string;
  label: string;
  section: string;
  hint: string;
  required: boolean;
  options: { value: string; label: string }[];
  maxLength: number | null;
  planned: string;
  plannedLabel: string | null;
  shown: string;
  action: string;
  key: string;
  confidence: number;
  note: string | null;
  category: string | null;
  categoryLabel: string | null;
  pinned: string | null;
  suggestion: { value: string; label: string } | null;
  locked: string | null;
  flags: Flag[];
  why: string | null;
};
export type Review = { jobId: string; company: string; title: string; ats: string; url: string; ready: boolean; state: string; reason: string | null; page: number; hasNext: boolean; takeHome: { text: string; url: string }[]; fields: ReviewField[]; mustConfirm: string[] };

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(path, {
    method: init?.method ?? "GET",
    headers: init?.body !== undefined || (init?.method && init.method !== "GET") ? { "content-type": "application/json" } : {},
    body: init?.body !== undefined ? JSON.stringify(init.body) : init?.method && init.method !== "GET" ? "{}" : undefined,
  });
  const text = await res.text();
  const data = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
  if (res.status === 401) throw new SignInNeeded("Sign in first.");
  if (!res.ok) throw new Error((data && typeof data === "object" && "error" in data ? (data as { error: string }).error : null) ?? `Request failed (${res.status})`);
  return data as T;
}

/** Loads a resource and reloads it on demand, or every `every` ms. */
export function useData<T>(path: string | null, every?: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signIn, setSignIn] = useState(false);
  const [loading, setLoading] = useState(true);
  const live = useRef(true);
  const load = useCallback(async () => {
    if (!path) return;
    try {
      const d = await api<T>(path);
      if (live.current) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (live.current) {
        setError((e as Error).message);
        setSignIn(e instanceof SignInNeeded);
      }
    } finally {
      if (live.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    live.current = true;
    setLoading(true);
    void load();
    if (!every) return () => void (live.current = false);
    const t = setInterval(load, every);
    return () => {
      live.current = false;
      clearInterval(t);
    };
  }, [load, every]);
  return { data, error, loading, signIn, reload: load, setData };
}

/** Waits for a jev task to finish. */
export async function waitTask(id: string, onTick?: (t: Task) => void): Promise<Task> {
  for (;;) {
    const t = await api<Task>(`/api/jev/task/${id}`);
    onTick?.(t);
    if (t.state !== "running") return t;
    await new Promise((r) => setTimeout(r, 1200));
  }
}

/** Reads Gmail until the sync says it has read everything (a first sync on Vercel takes several runs). */
export async function syncAll(onStep?: (total: SyncResult) => void): Promise<SyncResult> {
  const total: SyncResult = { scanned: 0, added: 0, updated: 0, pending: 0, ignored: 0, more: false };
  for (let i = 0; i < 40; i++) {
    const r = await api<SyncResult>("/api/sync", { method: "POST" });
    for (const k of ["scanned", "added", "updated", "pending", "ignored"] as const) total[k] += r[k];
    total.more = r.more;
    onStep?.(total);
    if (!r.more) break;
  }
  return total;
}
