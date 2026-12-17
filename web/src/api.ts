import { useCallback, useEffect, useRef, useState } from "react";

export type Status = "applied" | "review" | "action" | "assessment" | "assessment_done" | "assessment_expired" | "recruiter" | "interview" | "interview_scheduled" | "interview_done" | "final_round" | "offer" | "offer_accepted" | "offer_declined" | "offer_expired" | "rejected" | "withdrawn" | "closed";
export type Stage = "application" | "assessment" | "interview" | "final" | "offer";
export type Kind = "confirmation" | "action" | "assessment" | "assessment_reminder" | "assessment_done" | "assessment_expired" | "recruiter" | "interview" | "interview_scheduled" | "interview_rescheduled" | "interview_done" | "final_round" | "offer" | "offer_accepted" | "offer_declined" | "offer_expired" | "rejection" | "closed" | "withdrawal";
export type Employment = "internship" | "full_time" | "contract" | "part_time" | "other";
/** Why a figure is shown as projected: it was old, undated or thinly sourced. `from` is the figure on file. */
export type Projection = { from: number; year: number; why: string };
/** Pay on file. With `projected`, `amount` is the projection for the coming summer. */
export type Pay = { amount: number; unit: "hour" | "year"; currency: string; year: number | null; source_url: string | null; source_name: string | null; confidence: string; origin?: string | null; projected?: Projection | null; keep?: Keep | null; vs?: number | null; offer?: boolean };
/** What a figure leaves after rent and everyday spending where the job is, with perks counted: per hour of a summer, or per year. */
export type Keep = { amount: number; unit: "hour" | "year"; place: string; known: boolean; left: number; lines: string[] };
export type Housing = "provided" | "stipend" | "home" | "none";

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
  employment_type: Employment | null;
  recruiter_name: string | null;
  recruiter_email: string | null;
  offer_comp: string | null;
  also_known?: string | null;
  assessment_at?: string | null;
  interview_at?: string | null;
  assessment_invited?: string | null;
  assessment_due?: string | null;
  interview_invited?: string | null;
  interview_on?: string | null;
  offer_due?: string | null;
  rejection_at?: string | null;
  last_gmail?: string | null;
  kind?: Employment | null;
  cycle?: string | null;
  pay?: Pay | null;
};
export type Event = { id: number; application_id: number; kind: string; at: string; subject: string | null; sender: string | null; gmail_id: string | null; detail: string | null; occurs_at: string | null; evidence: string | null; confidence: number | null; platform: string | null; round: string | null };
export type Known = { id: number; company: string; role: string; job_id: string | null };
export type InboxItem = { gmail_id: string; sender: string; sender_name: string; subject: string; snippet: string; received_at: string; kind: Kind | null; company: string | null; role: string | null; application_id: number | null; reason: string; candidates: Known[]; ai?: number; confidence?: number | null; evidence?: string | null };
export type SyncRun = { id: number; started_at: string; finished_at: string | null; trigger: string; scanned: number; added: number; updated: number; pending: number; more: number; error: string | null; mode?: string; ai?: number; found?: number; ignored?: number; failures?: number; passes?: { key: string; label: string; hits: number; complete: boolean }[] };
export type SyncResult = { scanned: number; added: number; updated: number; pending: number; ignored: number; failures: number; more: boolean; cancelled?: boolean };
export type News = { id: number; kind: string; at: string; company: string; role: string; application_id: number };
export type Compensation = { id: number; company: string; role: string | null; level: string | null; employment_type: Employment; hourly: number | null; base: number | null; stock: number | null; bonus: number | null; total: number | null; currency: string; location: string | null; year: number | null; source_url: string | null; source_name: string | null; retrieved_at: string; confidence: "high" | "medium" | "low"; origin: "manual" | "research" | "import"; note: string | null; projected: (Projection & { amount: number }) | null; offer: number; housing: Housing | null; housing_value: number | null; signing: number | null; perks: string | null; keep: Keep | null; vs: number | null; fit?: "entry" | "above" | "unknown" | null };
export type Offer = { id: number; company: string; amount: number; keep: Keep };
/** An offer that might be made, kept on the Compare page only. */
export type WhatIf = { id: string; kind: "internship" | "full_time"; company: string; role: string | null; amount: number; location: string | null; housing: Housing | null; housing_value: number | null; signing: number | null; perks: string | null };
export type CompareItem = WhatIf & { source: "offer" | "hypothetical"; unit: "hour" | "year"; keep: Keep; vs: number | null };
export type CompareData = {
  items: CompareItem[];
  best: Partial<Record<"internship" | "full_time", string>>;
  path: { job: string | null; jobUntil: string | null; graduation: string | null };
  hypotheticals: WhatIf[];
  figures: (Omit<WhatIf, "id"> & { id: number; level: string | null })[];
  summer: number;
};
export type CompData = { rows: Compensation[]; offers?: Partial<Record<Employment, Offer>>; applied: { company: string; role: string; type: Employment; has: boolean; n: number }[]; ai: boolean; target?: number };
export type Audit = {
  range: { from: string | null; to: string | null };
  ai: boolean;
  model: string | null;
  lastGoodSync: string | null;
  verifiedAt: string | null;
  complete: boolean;
  gaps: string[];
  retrieved: number;
  relevant: number;
  excluded: number;
  filed: number;
  uncertain: number;
  readByAi: number;
  failures: number;
  applications: number;
  applicationsFromEmail: number;
  merged: number;
  passes: { key: string; label: string; terms: number }[];
  runs: SyncRun[];
  excludedMail: { gmail_id: string; sender: string; sender_name: string; received_at: string; reason: string; ai: number }[];
  failedMail: { gmail_id: string; sender: string; sender_name: string; subject: string; received_at: string; state: string }[];
};

/** Thrown when the hosted app wants a sign-in. */
export class SignInNeeded extends Error {}
export type AppState = {
  mode: "hosted" | "local";
  owner: string | null;
  gmail: { email: string; connectedAt: string } | null;
  sheets: { email: string; connectedAt: string } | null;
  ai: { enabled: boolean; model: string | null };
  range: { from: string | null; to: string | null };
  news: News[];
  hasClient: boolean;
  syncing: boolean;
  settings: { syncTime: string; autoSync: boolean; syncEvery: "daily" | "weekly"; notify: boolean; scanFrom: string | null; scanTo: string | null; lastGoodSync: string | null; ignoreEmployers: string[]; pinned: Record<string, string> };
  runs: SyncRun[];
  jev: { path: string; found: boolean; profile: boolean; queue: boolean; amend: boolean } | null;
  pendingInbox: number;
};
export type Stats = {
  total: number;
  active: number;
  companies: number;
  metrics: {
    assessmentInvites: number;
    assessmentsDone: number;
    interviewInvites: number;
    interviewsDone: number;
    finalRounds: number;
    rejections: number;
    offers: number;
    outstanding: number;
    quiet: number;
    assessmentRate: number;
    interviewRate: number;
    offerRate: number;
    postInterviewRejectionRate: number;
    interviewToOffer: number;
    avgResponseDays: number | null;
  };
  monthly: { month: string; applied: number; rejected: number }[];
  byCompany: { name: string; n: number }[];
  byType: { name: string; n: number }[];
  topPay: Record<"internship" | "full_time" | "contract", ({ company: string; role: string } & Pay)[]>;
  options: { companies: string[]; cycles: string[]; types: string[] };
  byStatus: Record<Status, number>;
  funnel: { stage: Stage; n: number }[];
  responseRate: number;
  undated: number;
  weekly: { start: string; n: number }[];
  recent: { kind: string; at: string; subject: string | null; company: string; role: string; application_id: number }[];
  pendingInbox: number;
};
export type QueueJob = { id: string; company: string; title: string; url: string; ats: string; location: string; score: number | null; reasons: string[]; status: string; statusReason: string | null; prepared: boolean; blocked: string | null; ready: boolean | null; postedAt: string | null; waitingFor: string | null; updatedAt: string };
export type Task = { id: string; jobId: string; step: "prepare" | "amend" | "send" | "close" | "skip" | "auto" | "resume" | "answer" | "settle"; state: "running" | "done" | "failed"; startedAt: string; finishedAt: string | null; output: string; result: unknown };
export type TodoKind = "code" | "captcha" | "email_link" | "signin" | "page" | "questions" | "unconfirmed" | "by_hand" | "ready_to_send";
export type TodoCard = { id: string; company: string; title: string; url: string; ats: string; kind: TodoKind; todo: string; detail: string | null; openInChrome: boolean; prepared: boolean; since: string; evidence: string | null };
export type Today = {
  run: { by: "lookly" | "elsewhere"; command: string; startedAt: string; task: Task | null } | null;
  counts: { sentToday: number; needsYou: number; inQueue: number };
  cost: { jev: number; writer: number };
  todos: TodoCard[];
  queueTop: QueueJob[];
  policyTarget: number | null;
};
export type OpenQuestion = { question: string; kind: "ask" | "profile" | "sign"; options: string[]; canRemember: boolean; note: string };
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
  context: string | null;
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
  return runAll("/api/sync", onStep);
}

/** The verification run: the whole range again, for assessments, interviews and rejections that were missed. */
/** Files whatever in the inbox queue can be filed without you; the rest stays. */
export const sortInbox = (onStep?: (total: SyncResult) => void) => runAll("/api/inbox/sort", onStep);
export const verifyAll = (onStep?: (total: SyncResult) => void) => runAll("/api/verify", onStep);

async function runAll(path: string, onStep?: (total: SyncResult) => void): Promise<SyncResult> {
  const total: SyncResult = { scanned: 0, added: 0, updated: 0, pending: 0, ignored: 0, failures: 0, more: false };
  // A long first read with the AI reader takes many short runs on Vercel.
  for (let i = 0; i < 200; i++) {
    const r = await api<SyncResult>(path, { method: "POST" });
    for (const k of ["scanned", "added", "updated", "pending", "ignored", "failures"] as const) total[k] += r[k] ?? 0;
    total.more = r.more;
    total.cancelled = r.cancelled;
    onStep?.(total);
    if (!r.more || r.cancelled) break;
  }
  return total;
}

/**
 * Exports the workbook. "sheets" makes a Google Sheet and opens it; if that fails, or for "xlsx", the
 * Excel file is saved instead. Returns a sentence saying what happened.
 */
export async function exportBook(format: "xlsx" | "sheets", ids?: number[]): Promise<string> {
  const out = await api<{ file?: { name: string; data: string }; sheet?: { url: string }; sheetError?: string }>("/api/export", { method: "POST", body: { format, ...(ids ? { ids } : {}) } });
  if (out.sheet) {
    window.open(out.sheet.url, "_blank", "noopener");
    return "Google Sheet created in your Drive";
  }
  if (out.file) {
    const bytes = Uint8Array.from(atob(out.file.data), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: out.file.name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  return out.sheetError ? `Google Sheets did not work (${out.sheetError}). The Excel file was saved instead.` : "Excel file saved";
}
