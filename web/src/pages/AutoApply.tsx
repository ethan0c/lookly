import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowRight, Check, ChevronDown, ChevronRight, CircleAlert, ExternalLink, Eye, Fingerprint, Loader2, Lock, PenLine, Play, Send, ShieldCheck, Sparkles, Terminal, Undo2, Wand2, X } from "../icons";
import { api, useData, waitTask, type AppState, type OpenQuestion, type Review, type ReviewField, type Task, type Today, type TodoCard, type TodoKind } from "../api";
import { ago, fmtDate, Monogram, Skel, SkelRows, useToast } from "../ui";
import { domainOf } from "../art";
import { JevSetup } from "./JevSetup";
import { progressOf } from "../jevProgress";
import { sound } from "../sound";

export function AutoApply({ state, reload }: { state: AppState | null; reload: () => void }) {
  if (state?.mode === "hosted") return <OnYourMac />;
  return <AutoApplyLocal state={state} reload={reload} />;
}

function OnYourMac() {
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="page-title">Auto-apply</div>
          <div className="page-sub">This part runs on your Mac.</div>
        </div>
      </div>
      <div className="card">
        <div className="card-body" style={{ padding: 28, maxWidth: 640 }}>
          <div className="row" style={{ gap: 10, marginBottom: 8 }}>
            <Wand2 size={18} />
            <div className="card-title" style={{ fontSize: 16 }}>Open Lookly on your Mac to run auto-apply</div>
          </div>
          <p className="muted" style={{ marginBottom: 16 }}>
            jev fills forms in Chrome on your computer, so its to-dos live there too. Your Mac uses this same database, so every application you send shows up here.
          </p>
          <div className="log" style={{ maxHeight: "none" }}>{"cd lookly\nvercel env pull .env   # once: the same database and keys\nnpm run dev            # then open http://localhost:5173/apply"}</div>
        </div>
      </div>
    </div>
  );
}

/** Runs one jev step that answers with a Task, waits for it, then reports. */
function useTask() {
  const [task, setTask] = useState<Task | null>(null);
  const toast = useToast();
  const run = async (start: () => Promise<Task>, then?: (t: Task) => void) => {
    try {
      const t = await start();
      setTask(t);
      const done = await waitTask(t.id, setTask);
      then?.(done);
      return done;
    } catch (e) {
      toast((e as Error).message, true);
      return null;
    }
  };
  return { task, run, clear: () => setTask(null) };
}

function AutoApplyLocal({ state, reload }: { state: AppState | null; reload: () => void }) {
  const [view, setView] = useState<"today" | "details">(() => (new URLSearchParams(location.search).has("jev") || location.hash === "#details" ? "details" : "today"));
  const show = (v: "today" | "details") => {
    setView(v);
    history.replaceState(null, "", v === "details" ? "/apply#details" : "/apply");
  };
  const t = useData<Today>(view === "today" ? "/api/jev/today" : null, 8000);
  const [form, setForm] = useState<string | null>(null);
  const jev = state?.jev;
  const busy = !!t.data?.run;
  const refresh = () => void t.reload();

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="page-title">Auto-apply</div>
          <div className="page-sub">jev applies for you in a Chrome you don't see. Anything it can't finish waits here, with the one thing to do.</div>
        </div>
      </div>
      {jev && !jev.found && (
        <div className="banner warn" style={{ marginBottom: 16 }}>
          <AlertTriangle />
          <div className="grow">
            <b>jev-job-search was not found</b> at <span className="code">{jev.path}</span>. Point Lookly at your checkout.
          </div>
          <button className="btn sm" onClick={() => show("details")}>
            Set it up
          </button>
        </div>
      )}
      {jev?.found && !jev.profile && (
        <div className="banner info" style={{ marginBottom: 16 }}>
          <CircleAlert />
          <div className="grow">jev has no profile yet. Run <span className="code">/setup</span> in Claude Code inside jev-job-search first.</div>
        </div>
      )}

      <div className="seg page-tabs" role="tablist">
        <button role="tab" aria-selected={view === "today"} className={view === "today" ? "on" : ""} onClick={() => show("today")}>
          Today
        </button>
        <button role="tab" aria-selected={view === "details"} className={view === "details" ? "on" : ""} onClick={() => show("details")}>
          Your details and rules
        </button>
      </div>

      {view === "details" && <JevSetup state={state} reload={reload} />}

      {view === "today" && (
        <div className="stack" style={{ gap: 18 }}>
          {t.error && <div className="banner bad">{t.error}</div>}
          <RunPanel today={t.data} onChanged={refresh} />
          <Counts today={t.data} />
          {form && <ReviewPanel key={form} jobId={form} busy={busy} onChanged={refresh} onClose={() => setForm(null)} />}
          <NeedsYou today={t.data} busy={busy} onChanged={refresh} onOpenForm={(id) => (setForm(id), window.scrollTo({ top: 0, behavior: "smooth" }))} />
          <QueueSection today={t.data} busy={busy} onChanged={refresh} onOpenForm={setForm} />
        </div>
      )}
    </div>
  );
}

/* ── the run ─────────────────────────────────────────────────────── */

const STEP_LABEL: Record<Task["step"], string> = { prepare: "Filling a form", amend: "Writing your changes", send: "Sending", close: "Closing a tab", skip: "Removing a job", auto: "Applying on its own", resume: "Watching the form you're finishing", answer: "Saving your answers", settle: "Recording what happened" };

function RunPanel({ today, onChanged }: { today: Today | null; onChanged: () => void }) {
  const toast = useToast();
  const auto = useTask();
  const [n, setN] = useState<number | null>(null);
  const [log, setLog] = useState(false);
  const target = Math.min(25, today?.policyTarget ?? 25);
  const count = n ?? target;
  const run = today?.run ?? null;
  const task = run?.task ?? (auto.task?.state === "running" ? auto.task : null);
  const last = !run && auto.task && auto.task.state !== "running" ? auto.task : null;

  const start = () => {
    if (!confirm(`Let jev apply to up to ${count} job${count === 1 ? "" : "s"} on its own?\n\nIt fills, answers and SENDS each form without showing you, inside your rules and daily limits. A sent application can't be taken back. Anything it isn't sure of waits here for you.`)) return;
    void auto.run(
      () => api<Task>("/api/jev/auto", { method: "POST", body: { count } }),
      (t) => {
        const r = t.result as { applied?: number; forYou?: number } | null;
        if (t.state === "done") toast(`${r?.applied ?? 0} sent · ${r?.forYou ?? 0} waiting for you`);
        onChanged();
      },
    );
    setTimeout(onChanged, 1500);
  };
  const stop = async () => {
    try {
      const r = await api<{ asked: boolean }>("/api/jev/auto/stop", { method: "POST" });
      toast(r.asked ? "jev stops after the application it's on." : "No unattended run is working right now.", !r.asked);
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  if (!today) return <Skel h={76} r={16} />;

  if (run) {
    const p = task?.step === "auto" ? progressOf(task.output) : null;
    return (
      <div className="card run-panel live">
        <div className="run-main">
          <Loader2 className="spin" />
          <div className="grow">
            <b>{run.by === "elsewhere" ? `jev is running (${run.command}), started outside Lookly` : STEP_LABEL[run.task?.step ?? "auto"]}</b>
            <div className="faint">
              {p ? (p.current ? `Form ${p.opened}: ${p.current.company} · ${p.current.title}` : "Starting…") : `Since ${new Date(run.startedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`}
            </div>
          </div>
          {task?.step === "auto" && (
            <button className="btn sm" onClick={stop}>
              <X /> Stop after this one
            </button>
          )}
          {task && (
            <button className="btn sm ghost" onClick={() => setLog(!log)}>
              <Terminal /> {log ? "Hide" : "Show"} details
            </button>
          )}
        </div>
        {log && task && <div className="log">{task.output.trim() || "Nothing yet."}</div>}
      </div>
    );
  }

  return (
    <div className="card run-panel">
      <div className="run-main">
        <Wand2 />
        <div className="grow">
          <b>Let jev apply on its own</b>
          <div className="faint">{last ? (progressOf(last.output).finished ?? (last.state === "failed" ? "The last run stopped with an error. See details." : "The last run finished.")) : `It sends up to ${count} from the top of your queue, inside your rules. Up to 25 a day.`}</div>
        </div>
        <select className="select" aria-label="How many applications" style={{ width: "auto" }} value={count} onChange={(e) => setN(Number(e.target.value))}>
          {[...new Set([1, 5, 10, 15, 20, 25, target])].sort((a, b) => a - b).map((x) => (
            <option key={x} value={x}>
              {x} job{x === 1 ? "" : "s"}
            </option>
          ))}
        </select>
        <button className="btn primary" onClick={start}>
          <Play /> Start
        </button>
        {last && (
          <button className="btn sm ghost" onClick={() => setLog(!log)}>
            <Terminal /> {log ? "Hide" : "Show"} details
          </button>
        )}
      </div>
      {log && last && <div className="log">{last.output.trim() || "No output."}</div>}
    </div>
  );
}

function Counts({ today }: { today: Today | null }) {
  const c = today?.counts;
  const spent = today ? today.cost.jev + today.cost.writer : undefined;
  const tiles: { label: string; value: string | number | undefined; foot?: string }[] = [
    { label: "Sent today", value: c?.sentToday },
    { label: "Needs you", value: c?.needsYou },
    { label: "In the queue", value: c?.inQueue },
    { label: "Spent today", value: spent === undefined ? undefined : `$${spent.toFixed(2)}`, foot: today ? `jev $${today.cost.jev.toFixed(2)} · Claude $${today.cost.writer.toFixed(2)}` : undefined },
  ];
  return (
    <div className="grid counts">
      {tiles.map((x) => (
        <div key={x.label} className="card soft kpi">
          {x.value === undefined ? <Skel w={70} h={36} r={10} /> : <div className="kpi-value num">{x.value}</div>}
          <div className="kpi-label">{x.label}</div>
          {x.foot && <div className="kpi-foot">{x.foot}</div>}
        </div>
      ))}
    </div>
  );
}

/* ── what needs you ──────────────────────────────────────────────── */

const GROUPS: { title: string; note: string; kinds: TodoKind[]; fold?: number }[] = [
  { title: "Waiting in Chrome", note: "Open the form, do the one thing it asks, then press Done.", kinds: ["code", "email_link", "captcha", "signin", "page"] },
  { title: "Did these go through?", note: "Submit was clicked but no confirmation showed. Check your email, then say which.", kinds: ["unconfirmed"] },
  { title: "Ready for you to send", note: "Filled and waiting for your look.", kinds: ["ready_to_send"] },
  { title: "Questions only you can answer", note: "Answer once. Ticked answers are used on every form from now on.", kinds: ["questions"] },
  { title: "jev gave up on these", note: "Apply on the site yourself, or put it back for jev to try again.", kinds: ["by_hand"], fold: 5 },
];

function NeedsYou({ today, busy, onChanged, onOpenForm }: { today: Today | null; busy: boolean; onChanged: () => void; onOpenForm: (id: string) => void }) {
  if (!today) return <SkelRows n={4} logo={36} chip={false} />;
  if (!today.todos.length)
    return (
      <div className="card">
        <div className="empty" style={{ padding: 36 }}>
          <Check />
          <h3>Nothing needs you</h3>
          <div>jev keeps going on its own. Anything it can't finish shows up here.</div>
        </div>
      </div>
    );
  return (
    <>
      {GROUPS.map((g) => {
        const cards = today.todos.filter((t) => g.kinds.includes(t.kind));
        return cards.length ? <TodoGroup key={g.title} title={g.title} note={g.note} cards={cards} fold={g.fold} busy={busy} onChanged={onChanged} onOpenForm={onOpenForm} /> : null;
      })}
    </>
  );
}

function TodoGroup({ title, note, cards, fold, busy, onChanged, onOpenForm }: { title: string; note: string; cards: TodoCard[]; fold?: number; busy: boolean; onChanged: () => void; onOpenForm: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const shown = fold && !all ? cards.slice(0, fold) : cards;
  return (
    <div className="card need-group">
      <div className="need-head">
        <div>
          <div className="card-title">
            {title} <span className="num faint">{cards.length}</span>
          </div>
          <div className="faint" style={{ fontSize: 12.5 }}>
            {note}
          </div>
        </div>
      </div>
      {shown.map((c) => (
        <TodoRow key={c.id} c={c} busy={busy} onChanged={onChanged} onOpenForm={onOpenForm} />
      ))}
      {fold && cards.length > fold && (
        <button className="btn ghost sm need-more" onClick={() => setAll(!all)}>
          {all ? <ChevronDown /> : <ChevronRight />} {all ? "Show fewer" : `Show all ${cards.length}`}
        </button>
      )}
    </div>
  );
}

function TodoRow({ c, busy, onChanged, onOpenForm }: { c: TodoCard; busy: boolean; onChanged: () => void; onOpenForm: (id: string) => void }) {
  const toast = useToast();
  const { task, run } = useTask();
  const [asking, setAsking] = useState(false);
  const [opened, setOpened] = useState(false);
  const working = task?.state === "running";
  const off = busy || working;

  const step = (path: string, body: unknown, done: (t: Task) => string | null) =>
    run(
      () => api<Task>(path, { method: "POST", body }),
      (t) => {
        if (t.state === "done") {
          const msg = done(t);
          if (msg) toast(msg);
        } else toast(t.output.trim().split("\n").pop() || "jev could not do that.", true);
        onChanged();
      },
    );

  const openChrome = async () => {
    try {
      const r = await api<{ shown: boolean; why: string | null }>(`/api/jev/show/${c.id}`, { method: "POST" });
      if (r.shown) setOpened(true);
      else toast(r.why ?? "jev could not show that form.", true);
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const hideChrome = () => void api(`/api/jev/hide`, { method: "POST" }).catch(() => undefined);
  const skip = () => step(`/api/jev/skip/${c.id}`, { reason: "skipped by you in Lookly" }, () => `${c.company} taken off the queue`);
  const retry = () => step(`/api/jev/settle/${c.id}`, { outcome: "retry" }, () => `${c.company} is back in the queue`);
  const went = () =>
    step(`/api/jev/settle/${c.id}`, { outcome: "sent" }, () => {
      sound.success();
      return `${c.company} is on your record as applied`;
    });
  const resume = () =>
    step(`/api/jev/resume/${c.id}`, {}, (t) => {
      hideChrome();
      const r = t.result as { applied?: boolean } | null;
      if (r?.applied) sound.success();
      return r?.applied ? `${c.company}: sent and on your record` : `${c.company}: jev is still waiting on the page. Finish it, then press Done again.`;
    });

  const onPage = ["code", "email_link", "captcha", "signin", "page"].includes(c.kind);
  return (
    <div className="need">
      <div className="need-main">
        <Monogram name={c.company} domain={domainOf(c.url)} size={34} />
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="need-title">{c.todo}</div>
          <div className="faint need-job">
            {c.company} · {c.title}
            {c.since && <> · {ago(c.since)}</>}
          </div>
          {c.evidence && (
            <div className="need-evidence">
              <Check /> {c.evidence}
            </div>
          )}
          {c.detail && !c.evidence && <div className="faint need-detail">{c.detail}</div>}
        </div>
        <div className="need-actions">
          {working && <Loader2 className="spin" />}
          {onPage &&
            (c.openInChrome ? (
              <>
                <button className={`btn sm ${opened ? "" : "primary"}`} disabled={working} onClick={openChrome}>
                  <Eye /> Open in Chrome
                </button>
                <button className={`btn sm ${opened ? "primary" : ""}`} disabled={off} onClick={resume} title="jev watches the form, records it when it's sent, and sends it when it's ready">
                  <Check /> Done, continue
                </button>
              </>
            ) : (
              <button className="btn sm primary" disabled={off} onClick={retry} title="The form is no longer open. jev fills it again on its next run.">
                <Undo2 /> Try again
              </button>
            ))}
          {c.kind === "unconfirmed" && (
            <>
              <button className="btn sm primary" disabled={off} onClick={went}>
                <Check /> It went through
              </button>
              <button className="btn sm" disabled={off} onClick={() => confirm(`Put ${c.company} back in the queue? Only do this if you're sure it wasn't sent: applying twice looks bad.`) && retry()}>
                <Undo2 /> Not sent, try again
              </button>
            </>
          )}
          {c.kind === "ready_to_send" && (
            <button className="btn sm primary" disabled={working} onClick={() => onOpenForm(c.id)}>
              <Send /> Review and send
            </button>
          )}
          {c.kind === "questions" && (
            <>
              <button className="btn sm primary" disabled={off} onClick={() => setAsking(!asking)}>
                {asking ? <X /> : <PenLine />} {asking ? "Close" : "Answer"}
              </button>
              {c.prepared && (
                <button className="btn sm" disabled={working} onClick={() => onOpenForm(c.id)}>
                  See the form
                </button>
              )}
            </>
          )}
          {c.kind === "by_hand" && (
            <>
              {c.openInChrome && (
                <button className={`btn sm ${opened ? "" : "primary"}`} disabled={working} onClick={openChrome} title="The form jev filled is still open. Finish and send it there, then press I applied myself.">
                  <Eye /> Open in Chrome
                </button>
              )}
              <button className={`btn sm ${c.openInChrome ? "" : "primary"}`} disabled={off} onClick={retry} title="jev fills it again on its next run">
                <Undo2 /> Try again
              </button>
              <button className={`btn sm ${opened ? "primary" : ""}`} disabled={off} onClick={() => confirm(`Mark ${c.company} as applied? Do this once you've sent it on their site.`) && went()}>
                <Check /> I applied myself
              </button>
            </>
          )}
          {c.kind !== "ready_to_send" && (
            <a className="btn sm ghost" href={c.url} target="_blank" rel="noreferrer noopener" title="The posting, on the employer's site">
              <ExternalLink />
            </a>
          )}
          {c.kind !== "unconfirmed" && (
            <button className="btn sm ghost" disabled={off} onClick={skip} title="Take it off the queue">
              <X />
            </button>
          )}
        </div>
      </div>
      {asking && <Questions c={c} busy={off} onSaved={() => (setAsking(false), onChanged())} run={run} />}
    </div>
  );
}

function Questions({ c, busy, onSaved, run }: { c: TodoCard; busy: boolean; onSaved: () => void; run: ReturnType<typeof useTask>["run"] }) {
  const toast = useToast();
  const q = useData<OpenQuestion[]>(`/api/jev/questions/${c.id}`);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [keep, setKeep] = useState<Record<string, boolean>>({});
  const items = q.data ?? [];
  const ask = items.filter((i) => i.kind === "ask");
  const filled = ask.filter((i) => (answers[i.question] ?? "").trim());
  const save = () =>
    run(
      () => api<Task>(`/api/jev/answer/${c.id}`, { method: "POST", body: { answers: filled.map((i) => ({ question: i.question, answer: answers[i.question]!.trim(), remember: keep[i.question] ?? i.canRemember })) } }),
      (t) => {
        if (t.state === "done") {
          toast(`Saved. ${c.company} is back in the queue.`);
          onSaved();
        } else toast(t.output.trim().split("\n").pop() || "jev did not take the answers.", true);
      },
    );
  if (q.error) return <div className="banner bad need-questions">{q.error}</div>;
  if (!q.data)
    return (
      <div className="need-questions">
        <Skel h={38} r={10} />
      </div>
    );
  if (!items.length) return <div className="banner need-questions">jev has no open questions on record for this form. Try again puts it back in the queue.</div>;
  return (
    <div className="need-questions stack" style={{ gap: 12 }}>
      {items.map((i) => (
        <div key={i.question} className="stack" style={{ gap: 6 }}>
          <label className="frow-label">{i.question}</label>
          {i.kind !== "ask" ? (
            <div className="faint" style={{ fontSize: 12.5 }}>
              <Lock size={12} /> {i.note}
            </div>
          ) : (
            <>
              {i.options.length ? (
                <select className="select" value={answers[i.question] ?? ""} onChange={(e) => setAnswers({ ...answers, [i.question]: e.target.value })}>
                  <option value="">Choose…</option>
                  {i.options.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              ) : (
                <input className="input" value={answers[i.question] ?? ""} onChange={(e) => setAnswers({ ...answers, [i.question]: e.target.value })} placeholder="Your answer" />
              )}
              {i.canRemember && (
                <label className="row faint" style={{ gap: 8, fontSize: 12.5 }}>
                  <input type="checkbox" className="check" checked={keep[i.question] ?? true} onChange={(e) => setKeep({ ...keep, [i.question]: e.target.checked })} />
                  Use this answer on every form that asks
                </label>
              )}
            </>
          )}
        </div>
      ))}
      <div className="row">
        <button className="btn primary sm" disabled={busy || !filled.length} onClick={save}>
          <Check /> Save {filled.length || ""} answer{filled.length === 1 ? "" : "s"}
        </button>
        <span className="faint" style={{ fontSize: 12 }}>
          The job goes back in the queue and jev fills it again on its next run.
        </span>
      </div>
    </div>
  );
}

/* ── the queue ───────────────────────────────────────────────────── */

function QueueSection({ today, busy, onChanged, onOpenForm }: { today: Today | null; busy: boolean; onChanged: () => void; onOpenForm: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const toast = useToast();
  const { task, run } = useTask();
  if (!today) return null;
  const working = task?.state === "running";
  const prepare = (id: string, company: string) =>
    run(
      () => api<Task>(`/api/jev/prepare/${id}`, { method: "POST" }),
      (t) => {
        if (t.state === "done") {
          toast(`${company} is filled. Look it over before you send.`);
          onOpenForm(id);
        } else toast(`jev could not fill ${company}. See its card.`, true);
        onChanged();
      },
    );
  const skip = (id: string, company: string) => run(() => api<Task>(`/api/jev/skip/${id}`, { method: "POST", body: { reason: "skipped by you in Lookly" } }), () => (toast(`${company} taken off the queue`), onChanged()));
  return (
    <div className="card need-group">
      <button className="need-head as-button" onClick={() => setOpen(!open)} aria-expanded={open}>
        <div>
          <div className="card-title">
            {open ? <ChevronDown /> : <ChevronRight />} Queue <span className="num faint">{today.counts.inQueue}</span>
          </div>
          <div className="faint" style={{ fontSize: 12.5 }}>
            What jev applies to next, best fit first. You can also fill one now and send it yourself.
          </div>
        </div>
      </button>
      {open &&
        today.queueTop.map((j) => (
          <div key={j.id} className="need">
            <div className="need-main">
              <Monogram name={j.company} domain={domainOf(j.url)} size={30} />
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="need-title" style={{ fontWeight: 500 }}>
                  {j.company} <span className="faint">· {j.title}</span>
                </div>
                <div className="faint need-job">
                  {j.ats}
                  {j.location && <> · {j.location}</>}
                  {j.postedAt && <> · posted {fmtDate(j.postedAt)}</>}
                  {j.score !== null && <> · fit {Math.round(j.score * 100)}</>}
                </div>
              </div>
              <div className="need-actions">
                <a className="btn sm ghost" href={j.url} target="_blank" rel="noreferrer noopener" title="The posting">
                  <ExternalLink />
                </a>
                <button className="btn sm" disabled={busy || working} onClick={() => prepare(j.id, j.company)} title="Fill it now and send it yourself after a look">
                  <Play /> Fill now
                </button>
                <button className="btn sm ghost" disabled={busy || working} onClick={() => skip(j.id, j.company)} title="Take it off the queue">
                  <X />
                </button>
              </div>
            </div>
          </div>
        ))}
      {open && today.counts.inQueue > today.queueTop.length && <div className="faint need-more">and {today.counts.inQueue - today.queueTop.length} more</div>}
    </div>
  );
}

/* ── one form, field by field ────────────────────────────────────── */

function TaskLog({ task }: { task: Task }) {
  const [open, setOpen] = useState(task.state === "failed");
  useEffect(() => {
    if (task.state === "failed") setOpen(true);
  }, [task.state]);
  return (
    <div className={`banner ${task.state === "failed" ? "bad" : task.state === "done" ? "good" : "info"}`} style={{ flexDirection: "column", gap: 8 }}>
      <div className="row" style={{ width: "100%" }}>
        {task.state === "running" ? <Loader2 className="spin" /> : task.state === "done" ? <Check /> : <X />}
        <b>
          {STEP_LABEL[task.step]} {task.state === "running" ? "…" : task.state === "done" ? "finished" : "failed"}
        </b>
        <button className="btn sm ghost" style={{ marginLeft: "auto", color: "inherit" }} onClick={() => setOpen(!open)}>
          <Terminal /> {open ? "Hide" : "Show"} details
        </button>
      </div>
      {open && <div className="log" style={{ width: "100%" }}>{task.output.trim() || "No output yet."}</div>}
    </div>
  );
}

const GROUP_ICON = { eyes: AlertTriangle, you: Fingerprint, rest: Check };

function ReviewPanel({ jobId, busy, onChanged, onClose }: { jobId: string; busy: boolean; onChanged: () => void; onClose: () => void }) {
  const toast = useToast();
  const r = useData<Review>(`/api/jev/review/${jobId}`);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set());
  const [showRest, setShowRest] = useState(false);
  const { task, run } = useTask();
  const review = r.data;

  const groups = useMemo(() => {
    if (!review) return null;
    const eyes = review.fields.filter((f) => f.flags.some((x) => x === "mismatch" || x === "failed" || x === "empty" || x === "open" || x === "unsure"));
    const you = review.fields.filter((f) => !eyes.includes(f) && f.flags.includes("sensitive"));
    const rest = review.fields.filter((f) => !eyes.includes(f) && !you.includes(f));
    return { eyes, you, rest };
  }, [review]);

  if (r.error)
    return (
      <div className="banner bad">
        <div className="grow">{r.error}</div>
        <button className="btn sm" onClick={onClose}>
          Close
        </button>
      </div>
    );
  if (!review || !groups)
    return (
      <div className="card" role="status" aria-label="Loading the filled form">
        <div className="card-head">
          <div className="row" style={{ gap: 14 }}>
            <Skel w={44} h={44} r={12} />
            <div className="stack" style={{ gap: 8 }}>
              <Skel w={180} h={16} />
              <Skel w={240} h={11} />
            </div>
          </div>
        </div>
        <div className="card-body stack" style={{ gap: 18 }}>
          <div className="row" style={{ gap: 12 }}>
            {[0, 1, 2].map((i) => (
              <Skel key={i} w="33%" h={72} r={14} />
            ))}
          </div>
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="stack" style={{ gap: 8 }}>
              <Skel w={`${30 + ((i * 19) % 30)}%`} h={11} />
              <Skel h={40} r={12} />
            </div>
          ))}
        </div>
      </div>
    );

  const changed = Object.keys(edits).filter((s) => {
    const f = review.fields.find((x) => x.selector === s);
    return f && edits[s] !== currentValue(f);
  });
  const must = review.mustConfirm;
  const seen = must.filter((s) => confirmed.has(s) || changed.includes(s)).length;
  const mismatches = review.fields.filter((f) => f.flags.includes("mismatch")).length;
  const problems = review.fields.filter((f) => f.flags.some((x) => x === "failed" || x === "empty" || x === "open")).length;
  const running = busy || task?.state === "running";
  const blocker = changed.length ? `Save your ${changed.length} change${changed.length === 1 ? "" : "s"} first` : seen < must.length ? `Confirm ${must.length - seen} flagged answer${must.length - seen === 1 ? "" : "s"}` : !review.ready ? (review.reason ? `jev: ${review.reason}` : "jev has not finished this form: press Let jev finish the rest") : review.hasNext ? "This form has more pages: press Let jev finish the rest" : null;

  const write = () =>
    run(
      () => api<Task>(`/api/jev/amend/${jobId}`, { method: "POST", body: { edits: changed.map((s) => ({ selector: s, value: edits[s]! })) } }),
      (t) => {
        if (t.state === "done") {
          const res = t.result as { failed?: { selector: string; why: string }[] } | null;
          // jev reads each value back from the page. One the page did not keep is said, not passed over.
          const lost = (res?.failed ?? []).filter((x) => changed.includes(x.selector));
          setConfirmed((c) => new Set([...c, ...changed.filter((s) => !lost.some((x) => x.selector === s))]));
          setEdits({});
          if (lost.length) toast(`${lost.length} of your ${changed.length} change${changed.length === 1 ? "" : "s"} did not stay on the form: ${lost[0]!.why}`, true);
          else toast("Written and read back from the form");
        }
        void r.reload();
        onChanged();
      },
    );

  const send = () => {
    if (!confirm(`Send this application to ${review.company}? Once sent it cannot be taken back.`)) return;
    void run(
      () => api<Task>(`/api/jev/send/${jobId}`, { method: "POST", body: { confirmed: [...confirmed, ...changed] } }),
      (t) => {
        const res = t.result as { applied?: boolean; status?: string } | null;
        if (res?.applied) {
          sound.success();
          sound.whoosh();
          toast(`Sent to ${review.company}. It is on your record.`);
          onClose();
        }
        else toast(`Not sent. jev says: ${res?.status ?? "see the output"}`, true);
        onChanged();
        void r.reload();
      },
    );
  };

  // jev's tab for this form is gone (Chrome was closed, or the tab was): the form has to be filled again
  // before anything can be written to it or sent. Your unsaved changes stay in the boxes meanwhile.
  const tabGone = task?.state === "failed" && /No open tab for job/i.test(task.output);
  const refill = () =>
    run(
      () => api<Task>(`/api/jev/prepare/${jobId}`, { method: "POST" }),
      (t) => {
        if (t.state === "done") toast(changed.length ? "Form filled again. Now write your changes to it." : "Form filled again.");
        void r.reload();
        onChanged();
      },
    );

  // A form jev left unfinished (open questions, or more pages): jev's own apply answers and walks it. Nothing is sent.
  const unfinished = !review.ready || review.hasNext;
  const confirmAll = () => setConfirmed(new Set(must));

  const row = (f: ReviewField) => (
    <FieldRow
      key={f.selector}
      f={f}
      value={edits[f.selector] ?? currentValue(f)}
      changed={changed.includes(f.selector)}
      mustConfirm={must.includes(f.selector)}
      confirmed={confirmed.has(f.selector) || changed.includes(f.selector)}
      onChange={(v) => setEdits((e) => ({ ...e, [f.selector]: v }))}
      onConfirm={(on) => setConfirmed((c) => (on ? new Set([...c, f.selector]) : new Set([...c].filter((x) => x !== f.selector))))}
    />
  );

  return (
    <>
      <div className="card" style={{ overflow: "hidden" }}>
        <div className="review-head">
          <Monogram name={review.company} domain={domainOf(review.url)} size={44} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="review-co">{review.company}</div>
            <div className="muted">{review.title}</div>
            <div className="row wrap" style={{ marginTop: 8, gap: 6 }}>
              <span className="tag">{review.ats}</span>
              <span className="tag">Page {review.page}</span>
              {review.ready ? (
                <span className="tag good">
                  <ShieldCheck /> jev: every value read back
                </span>
              ) : (
                <span className="tag warn">
                  <CircleAlert /> jev: not ready
                </span>
              )}
            </div>
          </div>
          <button className="btn sm" disabled={running} title="Open the form in jev's Chrome and fill it from the start" onClick={refill}>
            {task?.step === "prepare" && task.state === "running" ? <Loader2 className="spin" /> : <Play />} Fill again
          </button>
          <a className="btn sm" href={review.url} target="_blank" rel="noreferrer noopener">
            Form <ExternalLink />
          </a>
          <button className="btn sm ghost" onClick={onClose} title="Close the form">
            <X />
          </button>
        </div>
        <div className="review-checks">
          <Check4 label="Fields" value={review.fields.length} />
          <Check4 label="To confirm" value={`${seen}/${must.length}`} tone={seen < must.length ? "warn" : "good"} />
          <Check4 label="Disagree with your pinned answers" value={mismatches} tone={mismatches ? "bad" : undefined} />
          <Check4 label="Open or not on the page" value={problems} tone={problems ? "warn" : undefined} />
        </div>
        {review.takeHome.length > 0 && (
          <div className="banner info" style={{ margin: 14 }}>
            <Sparkles />
            <div className="grow">
              This form mentions a take-home:{" "}
              {review.takeHome.map((t) => (
                <a key={t.url} href={t.url} target="_blank" rel="noreferrer noopener" style={{ textDecoration: "underline" }}>
                  {t.text}
                </a>
              ))}
            </div>
          </div>
        )}
        {tabGone && (
          <div className="banner warn" style={{ margin: "14px 20px 0" }}>
            <CircleAlert />
            <div className="grow">
              <b>jev no longer has this form open.</b> Its Chrome tab was closed, so there is nothing to write to or send. Fill it again{changed.length ? "; your changes stay here and can be written afterwards" : ""}.
            </div>
            <button className="btn sm primary" disabled={running} onClick={refill}>
              <Play /> Fill again
            </button>
          </div>
        )}
        {task && !tabGone && (
          <div style={{ padding: "14px 20px 0" }}>
            <TaskLog task={task} />
          </div>
        )}

        {groups.eyes.length > 0 && (
          <>
            <GroupHead kind="eyes" title="Needs your eyes" n={groups.eyes.length} />
            {groups.eyes.map(row)}
          </>
        )}
        {groups.you.length > 0 && (
          <>
            <GroupHead kind="you" title="About you" n={groups.you.length} note="identity and work questions, always confirmed by you" />
            {groups.you.map(row)}
          </>
        )}
        {groups.rest.length > 0 && (
          <>
            <GroupHead kind="rest" title="Everything else" n={groups.rest.length} toggle={{ open: showRest, set: setShowRest }} />
            {showRest && groups.rest.map(row)}
          </>
        )}
      </div>

      <div className="actionbar">
        <div className="stack" style={{ gap: 4 }}>
          <div className="row" style={{ gap: 10, fontSize: 13 }}>
            <b style={{ fontWeight: 500 }}>
              {seen}/{must.length} confirmed
            </b>
            <div className="progress">
              <span style={{ width: `${must.length ? (seen / must.length) * 100 : 100}%` }} />
            </div>
          </div>
          <div className="faint" style={{ fontSize: 12 }}>
            {blocker ?? "Ready to send"}
          </div>
        </div>
        <div className="actionbar-buttons">
        {changed.length > 0 && (
          <button className="btn ghost" disabled={running} onClick={() => setEdits({})}>
            Undo changes
          </button>
        )}
        {seen < must.length && (
          <button className="btn ghost" disabled={running} title="Mark every flagged answer as checked by you" onClick={confirmAll}>
            <Check /> Confirm all {must.length - seen}
          </button>
        )}
        {unfinished && !changed.length && (
          <button className="btn" disabled={running} title="jev answers what is still open and walks the remaining pages. Nothing is sent." onClick={refill}>
            {task?.step === "prepare" && task.state === "running" ? <Loader2 className="spin" /> : <Wand2 />}
            Let jev finish the rest
          </button>
        )}
        <button className="btn" disabled={running || !changed.length} onClick={write}>
          {task?.step === "amend" && task.state === "running" ? <Loader2 className="spin" /> : <PenLine />}
          Save {changed.length || ""} change{changed.length === 1 ? "" : "s"}
        </button>
        <button className="btn primary" disabled={running || !!blocker} title={blocker ?? undefined} onClick={send}>
          {task?.step === "send" && task.state === "running" ? <Loader2 className="spin" /> : <Send />}
          Send application
          <ArrowRight />
        </button>
        </div>
      </div>
    </>
  );
}

/** What the box holds now: the option jev picked, or the text it wrote. */
function currentValue(f: ReviewField): string {
  if (f.options.length) {
    const byLabel = f.options.find((o) => o.label === (f.plannedLabel ?? f.shown));
    const byValue = f.options.find((o) => o.value === f.planned);
    return (byValue ?? byLabel)?.value ?? "";
  }
  if (f.kind === "checkbox") return /^(true|yes|1|on|checked)$/i.test(f.planned || f.shown) ? "true" : "false";
  return f.planned || f.shown;
}

function Check4({ label, value, tone }: { label: string; value: number | string; tone?: "good" | "warn" | "bad" }) {
  const color = tone === "bad" ? "var(--s-rejected)" : tone === "warn" ? "var(--s-action)" : tone === "good" ? "var(--s-offer)" : undefined;
  return (
    <div>
      <div className="faint" style={{ fontSize: 12 }}>
        {label}
      </div>
      <div className="num" style={{ color }}>
        {value}
      </div>
    </div>
  );
}

function GroupHead({ kind, title, n, note, toggle }: { kind: keyof typeof GROUP_ICON; title: string; n: number; note?: string; toggle?: { open: boolean; set: (b: boolean) => void } }) {
  const Icon = GROUP_ICON[kind];
  return (
    <div className="group-head">
      <Icon />
      {title}
      <span className="num faint">{n}</span>
      {note && <span className="faint" style={{ textTransform: "none", letterSpacing: 0, fontWeight: 400 }}>· {note}</span>}
      {toggle && (
        <button className="btn sm ghost" onClick={() => toggle.set(!toggle.open)}>
          {toggle.open ? <ChevronDown /> : <ChevronRight />}
          {toggle.open ? "Hide" : "Show"}
        </button>
      )}
    </div>
  );
}

const FLAG: Record<string, { label: string; cls: string }> = {
  mismatch: { label: "Differs from your pinned answer", cls: "bad" },
  failed: { label: "Didn't stay on the form", cls: "bad" },
  empty: { label: "Needs an answer", cls: "bad" },
  open: { label: "Needs an answer", cls: "warn" },
  unsure: { label: "Check this", cls: "warn" },
  edited: { label: "Set by you", cls: "info" },
};

function FieldRow({ f, value, changed, mustConfirm, confirmed, onChange, onConfirm }: { f: ReviewField; value: string; changed: boolean; mustConfirm: boolean; confirmed: boolean; onChange: (v: string) => void; onConfirm: (on: boolean) => void }) {
  const id = `fld-${f.selector.replace(/[^\w]/g, "_")}`;
  const choice = f.options.length > 0 && ["select", "radio", "combobox"].includes(f.kind);
  return (
    <div className={`frow ${f.flags.includes("mismatch") && !changed ? "flag-mismatch" : ""} ${changed ? "changed" : ""}`}>
      <div style={{ paddingTop: 2 }}>
        {mustConfirm ? <input type="checkbox" className="check" aria-label={`I checked: ${f.label}`} title="I checked this answer" checked={confirmed} disabled={changed} onChange={(e) => onConfirm(e.target.checked)} /> : <span className="faint">·</span>}
      </div>
      <div>
        {f.context ? <div className="frow-section">Follows: {f.context}</div> : f.section && f.section !== f.label && <div className="frow-section">{f.section}</div>}
        <label className="frow-label" htmlFor={id}>
          {f.label || <span className="faint">(no label)</span>}
          {f.required && <span className="req">*</span>}
        </label>
        <div className="frow-tags">
          {f.categoryLabel && (
            <span className="tag violet">
              <Fingerprint /> {f.categoryLabel}
            </span>
          )}
          {[...new Map(f.flags.filter((x) => FLAG[x] && !(changed && x === "mismatch")).map((x) => [FLAG[x]!.label, x])).values()]
            .filter((x) => !(x === "open" && f.flags.includes("empty")))
            .map((x) => (
              <span key={x} className={`tag ${FLAG[x]!.cls}`}>
                {FLAG[x]!.label}
              </span>
            ))}
        </div>
        {f.why && <div className="faint" style={{ fontSize: 12, marginTop: 6 }}>{f.why}</div>}
      </div>
      <div className="frow-value">
        {f.locked ? (
          <div className="frow-locked">
            <Lock />
            <div>
              <div style={{ color: "var(--text)", fontWeight: 500 }}>{f.plannedLabel ?? (f.shown || f.planned || "Empty")}</div>
              <div>{f.locked}</div>
            </div>
          </div>
        ) : choice ? (
          <select id={id} className="select" value={value} onChange={(e) => onChange(e.target.value)}>
            {!value && <option value="">Not answered</option>}
            {f.options.map((o) => (
              <option key={o.value + o.label} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        ) : f.kind === "checkbox" ? (
          <div className="choice">
            <button className={value === "true" ? "on" : ""} onClick={() => onChange("true")}>
              Checked
            </button>
            <button className={value !== "true" ? "on" : ""} onClick={() => onChange("false")}>
              Not checked
            </button>
          </div>
        ) : f.kind === "textarea" || currentValue(f).length > 80 ? (
          <textarea id={id} className="textarea" value={value} maxLength={f.maxLength ?? undefined} onChange={(e) => onChange(e.target.value)} />
        ) : (
          <input id={id} className="input" value={value} maxLength={f.maxLength ?? undefined} onChange={(e) => onChange(e.target.value)} />
        )}
        {f.suggestion && !changed && (
          <div className="frow-suggest">
            <span>
              Your pinned answer is “{f.pinned}”.
            </span>
            <button className="btn sm" onClick={() => onChange(f.suggestion!.value)}>
              Use “{f.suggestion.label}”
            </button>
          </div>
        )}
        {!f.locked && f.shown && (f.shown !== value || changed) && (
          <div className="frow-shown">
            On the form now: <b>{f.shown}</b>
            {changed && " · changes when you save"}
          </div>
        )}
      </div>
    </div>
  );
}
