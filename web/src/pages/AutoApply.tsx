import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowRight, Check, ChevronDown, ChevronRight, CircleAlert, ExternalLink, Eye, EyeOff, Fingerprint, Loader2, Lock, PenLine, Play, Search, Send, ShieldCheck, Sparkles, Terminal, Wand2, X } from "../icons";
import { api, useData, waitTask, type AppState, type QueueJob, type Review, type ReviewField, type Task } from "../api";
import { fmtDate, Monogram, Skel, SkelRows, useToast } from "../ui";
import { domainOf, Scene } from "../art";
import { JevSetup } from "./JevSetup";
import { sound } from "../sound";

type Filter = "prepared" | "queued" | "all";
const QUEUED = new Set(["queued", "needs_review"]);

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
            <div className="card-title" style={{ fontSize: 16 }}>Open Lookly on your Mac to review and send forms</div>
          </div>
          <p className="muted" style={{ marginBottom: 16 }}>
            jev fills forms in Chrome on your computer, so the review happens there too. Your Mac uses this same database, so every application you send shows up here.
          </p>
          <div className="log" style={{ maxHeight: "none" }}>{"cd lookly\nvercel env pull .env   # once: the same database and keys\nnpm run dev            # then open http://localhost:5173/apply"}</div>
        </div>
      </div>
    </div>
  );
}

function AutoApplyLocal({ state, reload }: { state: AppState | null; reload: () => void }) {
  // Forms to review and send, or the setup behind them: jev's checkout, your details and its rules.
  const [view, setView] = useState<"forms" | "details">(() => (new URLSearchParams(location.search).has("jev") || location.hash === "#details" ? "details" : "forms"));
  const show = (v: "forms" | "details") => {
    setView(v);
    history.replaceState(null, "", v === "details" ? "/apply#details" : "/apply");
  };
  const q = useData<{ state: NonNullable<AppState["jev"]>; jobs: QueueJob[]; active: Task | null; hidden: boolean }>("/api/jev/queue", 10000);
  const toast = useToast();
  const hidden = q.data?.hidden ?? true;
  const switchBrowser = async () => {
    if (!confirm(hidden ? "Show jev's Chrome window from now on? The hidden browser closes, so forms already filled are prepared again." : "Run jev's Chrome out of sight from now on? Its window closes, so forms already filled are prepared again.")) return;
    try {
      await api("/api/jev/browser", { method: "POST", body: { hidden: !hidden } });
      toast(hidden ? "jev opens its window next time" : "jev runs out of sight from now on");
      void q.reload();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const [filter, setFilter] = useState<Filter>("prepared");
  const [search, setSearch] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const jev = q.data?.state ?? state?.jev;

  const jobs = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return (q.data?.jobs ?? [])
      .filter((j) => (filter === "prepared" ? j.prepared && j.status !== "applied" : filter === "queued" ? QUEUED.has(j.status) && !j.prepared : true))
      .filter((j) => words.every((w) => `${j.company} ${j.title}`.toLowerCase().includes(w)))
      .sort((a, b) => Number(b.prepared) - Number(a.prepared) || (b.score ?? 0) - (a.score ?? 0));
  }, [q.data, filter, search]);

  const counts = useMemo(() => {
    const all = q.data?.jobs ?? [];
    return { prepared: all.filter((j) => j.prepared && j.status !== "applied").length, queued: all.filter((j) => QUEUED.has(j.status) && !j.prepared).length, all: all.length };
  }, [q.data]);

  useEffect(() => {
    if (filter === "prepared" && q.data && counts.prepared === 0 && counts.queued > 0) setFilter("queued");
  }, [q.data, counts, filter]);

  const job = q.data?.jobs.find((j) => j.id === sel) ?? null;

  // The unattended run. It belongs to the server, so one started before this page was opened is picked up again.
  const [autoN, setAutoN] = useState(5);
  const auto = useTask();
  const active = q.data?.active ?? null;
  const autoTask = auto.task ?? (active?.step === "auto" ? active : null);
  const autoRunning = autoTask?.state === "running";
  const startAuto = () => {
    if (!confirm(`Let jev apply to up to ${autoN} job${autoN === 1 ? "" : "s"} from the top of the queue on its own?\n\nIt fills, answers and SENDS each form without showing it to you, inside your jev policy and daily limits. A sent application cannot be taken back. Forms it is not sure of are not sent; they wait under "To review".`)) return;
    void auto.run(
      () => api<Task>("/api/jev/auto", { method: "POST", body: { count: autoN } }),
      (t) => {
        const res = t.result as { applied?: number; forYou?: number } | null;
        if (t.state === "done") toast(`${res?.applied ?? 0} sent · ${res?.forYou ?? 0} waiting for your review`);
        void q.reload();
      },
    );
  };
  const stopAuto = async () => {
    try {
      const r = await api<{ asked: boolean }>("/api/jev/auto/stop", { method: "POST" });
      toast(r.asked ? "Asked. jev finishes the application it is on and opens no other." : "No unattended run is working right now.", !r.asked);
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  return (
    <>
    <section className="hero">
      <Scene variant="apply" height={520} />
      <div className="hero-inner">
        <h1 className="hero-title lk-up">
          Forms filled out of sight.
          <span className="second">Sent by you, or on their own.</span>
        </h1>
        <p className="hero-sub lk-up" style={{ animationDelay: "0.05s" }}>
          {hidden ? (
            <>
              jev fills forms in a Chrome <span className="mark">you never see</span>. Review and send them one at a time, or let jev apply on its own inside your policy.
            </>
          ) : (
            "jev opens its own Chrome window for each form. Review and send them one at a time, or let jev apply on its own inside your policy."
          )}
        </p>
        <div className="hero-actions lk-up" style={{ animationDelay: "0.1s" }}>
          <button className="btn-chip" onClick={startAuto} disabled={!!active || autoRunning || !jev?.found} title="jev fills, answers and sends without review, inside your policy and daily limits">
            Auto-apply to {autoN}
            <span className="chip-icon">{autoRunning ? <Loader2 className="spin" /> : <Wand2 />}</span>
          </button>
          <select className="select" aria-label="How many applications" style={{ width: "auto" }} value={autoN} disabled={autoRunning} onChange={(e) => setAutoN(Number(e.target.value))}>
            {[1, 3, 5, 10, 15].map((n) => (
              <option key={n} value={n}>
                {n} job{n === 1 ? "" : "s"}
              </option>
            ))}
          </select>
          <button className="link-arrow" onClick={() => (show("details"), document.getElementById("apply-tabs")?.scrollIntoView({ behavior: "smooth" }))} title="What jev writes into forms, and the rules the unattended run follows">
            Your details and rules <ArrowRight />
          </button>
          <button className="btn-chip" onClick={switchBrowser} disabled={!!q.data?.active} title="Where jev's Chrome runs">
            {hidden ? "Browser hidden" : "Browser window shown"}
            <span className="chip-icon">{hidden ? <EyeOff /> : <Eye />}</span>
          </button>
        </div>
      </div>
    </section>
    <div className="page">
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
      {jev?.found && !jev.amend && (
        <div className="banner warn" style={{ marginBottom: 16 }}>
          <AlertTriangle />
          <div className="grow">
            <b>Your jev checkout cannot take edits yet.</b> Without its <span className="code">amend</span> command, a corrected answer makes jev refuse to send the form. Update jev-job-search to a version that has it.
          </div>
        </div>
      )}
      {jev?.found && !jev.profile && (
        <div className="banner info" style={{ marginBottom: 16 }}>
          <CircleAlert />
          <div className="grow">jev has no profile yet. Run <span className="code">/setup</span> in Claude Code inside jev-job-search first.</div>
        </div>
      )}

      <div className="seg page-tabs" role="tablist" id="apply-tabs">
        <button role="tab" aria-selected={view === "forms"} className={view === "forms" ? "on" : ""} onClick={() => show("forms")}>
          Forms
        </button>
        <button role="tab" aria-selected={view === "details"} className={view === "details" ? "on" : ""} onClick={() => show("details")}>
          Your details and rules
        </button>
      </div>

      {view === "details" && <JevSetup state={state} reload={reload} />}

      {view === "forms" && autoTask && (
        <div className="stack" style={{ gap: 8, marginBottom: 16 }}>
          <TaskLog task={autoTask} />
          {autoRunning && (
            <div className="row">
              <button className="btn sm" onClick={stopAuto}>
                <X /> Stop after this application
              </button>
              <span className="faint" style={{ fontSize: 12.5 }}>
                jev sends one form at a time. Anything it is not sure of is left under "To review".
              </span>
            </div>
          )}
        </div>
      )}

      {view === "forms" && (
      <div className="apply">
        <div className="card jobs">
          <div style={{ padding: 12, borderBottom: "1px solid var(--line)" }} className="stack">
            <div className="seg" role="tablist">
              {(["prepared", "queued", "all"] as const).map((f) => (
                <button key={f} className={filter === f ? "on" : ""} onClick={() => setFilter(f)} role="tab" aria-selected={filter === f}>
                  {f === "prepared" ? "To review" : f === "queued" ? "Queue" : "All"} {q.data && <span className="num faint">{counts[f]}</span>}
                </button>
              ))}
            </div>
            <div className="search" style={{ width: "100%" }}>
              <Search />
              <input className="input" placeholder="Filter jobs" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          </div>
          <div className="jobs-list">
            {!q.data && <SkelRows n={6} logo={30} chip={false} className="skel-row job-skel" />}
            {q.data && jobs.length === 0 && (
              <div className="empty" style={{ padding: 28 }}>
                {filter === "prepared" ? "No filled forms waiting. Pick a job from the queue and prepare it." : jev?.queue ? "Nothing here." : "jev has no queue yet. Run /discover in jev."}
              </div>
            )}
            {jobs.map((j) => (
              <button key={j.id} className={`job ${sel === j.id ? "on" : ""}`} onClick={() => setSel(j.id)}>
                <div className="job-top">
                  <Monogram name={j.company} domain={domainOf(j.url)} size={30} />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="row" style={{ gap: 6 }}>
                      <b style={{ fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{j.company}</b>
                      {j.score !== null && <span className="score">{Math.round(j.score)}</span>}
                    </div>
                    <div className="job-title">{j.title}</div>
                  </div>
                </div>
                <div className="row" style={{ gap: 4, marginTop: 6, paddingLeft: 38 }}>
                  <span className="tag">{j.ats}</span>
                  {j.prepared ? j.ready ? <span className="tag good">jev: ready</span> : <span className="tag warn">needs you</span> : <span className="tag">{j.status.replace(/_/g, " ")}</span>}
                </div>
              </button>
            ))}
          </div>
        </div>

        <div>
          {!job && <HowItWorks brief={!!q.data?.jobs.some((j) => j.status === "applied")} />}
          {job && !job.prepared && <Prepare key={job.id} job={job} busy={!!q.data?.active} onDone={() => void q.reload()} />}
          {job && job.prepared && <ReviewPanel key={job.id} job={job} busy={!!q.data?.active} onChanged={() => void q.reload()} />}
        </div>
      </div>
      )}
    </div>
    </>
  );
}

/** The first time, how a form goes from filled to sent. After the first send, just a prompt. */
function HowItWorks({ brief }: { brief: boolean }) {
  if (brief)
    return (
      <div className="card">
        <div className="empty" style={{ padding: 40 }}>
          <Wand2 />
          <h3>Pick a job to start</h3>
          <div>Filled forms wait under "To review"; anything else can be prepared from the queue.</div>
        </div>
      </div>
    );
  const steps = [
    { icon: Play, title: "Prepare", text: "jev opens the form in Chrome, out of sight unless you ask for the window, and fills page one. Nothing is sent." },
    { icon: Eye, title: "Review", text: "Every answer is listed next to what the page shows. Identity and work questions are flagged and must be confirmed." },
    { icon: PenLine, title: "Correct", text: "Change any answer. Lookly writes it through jev, which reads the form back to prove it landed." },
    { icon: Send, title: "Send", text: "Only when jev says the form is ready and you have confirmed every flagged answer. It goes on your record." },
  ];
  return (
    <div className="card">
      <div className="card-body" style={{ padding: 28 }}>
        <div className="row" style={{ gap: 10, marginBottom: 6 }}>
          <Wand2 size={18} />
          <div className="card-title" style={{ fontSize: 16 }}>
            Pick a job to start
          </div>
        </div>
        <div className="muted" style={{ maxWidth: 560 }}>
          jev is fast, but it has put wrong answers on real forms. Lookly sits between the fill and the Send button so you see each one first.
        </div>
        <div className="grid" style={{ gridTemplateColumns: "repeat(4, 1fr)", marginTop: 22 }}>
          {steps.map((s, i) => (
            <div key={s.title} className="stack" style={{ gap: 6 }}>
              <div className="row" style={{ gap: 8 }}>
                <span className="mono-av" style={{ width: 26, height: 26 }}>
                  <s.icon size={13} />
                </span>
                <span className="faint num">0{i + 1}</span>
              </div>
              <div style={{ fontWeight: 500 }}>{s.title}</div>
              <div className="muted" style={{ fontSize: 12.5 }}>
                {s.text}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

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

function TaskLog({ task }: { task: Task }) {
  const [open, setOpen] = useState(task.state === "failed");
  useEffect(() => {
    if (task.state === "failed") setOpen(true);
  }, [task.state]);
  const label = { prepare: "Filling the form", amend: "Writing your answers", send: "Sending", close: "Closing the tab", skip: "Removing it from the queue", auto: "Applying on its own" }[task.step];
  return (
    <div className={`banner ${task.state === "failed" ? "bad" : task.state === "done" ? "good" : "info"}`} style={{ flexDirection: "column", gap: 8 }}>
      <div className="row" style={{ width: "100%" }}>
        {task.state === "running" ? <Loader2 className="spin" /> : task.state === "done" ? <Check /> : <X />}
        <b>
          {label} {task.state === "running" ? "…" : task.state === "done" ? "finished" : "failed"}
        </b>
        <button className="btn sm ghost" style={{ marginLeft: "auto", color: "inherit" }} onClick={() => setOpen(!open)}>
          <Terminal /> {open ? "Hide" : "Show"} jev output
        </button>
      </div>
      {open && <div className="log" style={{ width: "100%" }}>{task.output.trim() || "No output yet."}</div>}
    </div>
  );
}

function Prepare({ job, busy, onDone }: { job: QueueJob; busy: boolean; onDone: () => void }) {
  const { task, run } = useTask();
  return (
    <div className="card">
      <div className="review-head">
        <Monogram name={job.company} domain={domainOf(job.url)} size={44} />
        <div style={{ flex: 1 }}>
          <div className="review-co">{job.company}</div>
          <div className="muted">{job.title}</div>
          <div className="row wrap" style={{ marginTop: 8, gap: 6 }}>
            <span className="tag">{job.ats}</span>
            {job.location && <span className="tag">{job.location}</span>}
            {job.postedAt && <span className="tag">Posted {fmtDate(job.postedAt)}</span>}
            {job.score !== null && <span className="tag info">Fit {Math.round(job.score)}</span>}
          </div>
        </div>
        <a className="btn sm" href={job.url} target="_blank" rel="noreferrer noopener">
          Posting <ExternalLink />
        </a>
      </div>
      <div className="card-body stack" style={{ gap: 14 }}>
        {job.reasons.length > 0 && (
          <div>
            <div className="section-title">Why jev ranked it</div>
            <ul className="steps">
              {job.reasons.slice(0, 5).map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>
        )}
        {job.statusReason && <div className="banner">{job.statusReason}</div>}
        {job.blocked && job.status !== "skipped" && (
          <div className="banner warn">
            <CircleAlert />
            <div className="grow">
              {/closed/i.test(job.blocked) ? (
                <>
                  <b>This posting has closed.</b> The employer took it down, so there is no form to fill or send.
                </>
              ) : (
                <>
                  <b>jev could not fill this form.</b> {job.blocked}
                </>
              )}
            </div>
            <button
              className="btn sm"
              disabled={busy || task?.state === "running"}
              onClick={() => run(() => api<Task>(`/api/jev/skip/${job.id}`, { method: "POST", body: { reason: /closed/i.test(job.blocked ?? "") ? "the posting has closed" : "removed by you in Lookly" } }), onDone)}
            >
              <X /> Remove from queue
            </button>
          </div>
        )}
        {task && <TaskLog task={task} />}
        <div className="row">
          <button className="btn primary lg" disabled={busy || task?.state === "running"} onClick={() => run(() => api<Task>(`/api/jev/prepare/${job.id}`, { method: "POST" }), onDone)}>
            {task?.state === "running" ? <Loader2 className="spin" /> : <Play />}
            Prepare form
          </button>
          <span className="faint" style={{ fontSize: 12.5 }}>
            Fills every page and answers the open questions in jev's Chrome. Nothing is sent.
          </span>
        </div>
      </div>
    </div>
  );
}

const GROUP_ICON = { eyes: AlertTriangle, you: Fingerprint, rest: Check };

function ReviewPanel({ job, busy, onChanged }: { job: QueueJob; busy: boolean; onChanged: () => void }) {
  const toast = useToast();
  const r = useData<Review>(`/api/jev/review/${job.id}`);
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

  if (r.error) return <div className="banner bad">{r.error}</div>;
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
  const blocker = changed.length ? `Write your ${changed.length} change${changed.length === 1 ? "" : "s"} to the form first` : seen < must.length ? `Confirm ${must.length - seen} flagged answer${must.length - seen === 1 ? "" : "s"}` : !review.ready ? (review.reason ? `jev: ${review.reason}` : "jev has not finished this form: press Finish with jev") : review.hasNext ? "This form has more pages: press Finish with jev" : null;

  const write = () =>
    run(
      () => api<Task>(`/api/jev/amend/${job.id}`, { method: "POST", body: { edits: changed.map((s) => ({ selector: s, value: edits[s]! })) } }),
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
      () => api<Task>(`/api/jev/send/${job.id}`, { method: "POST", body: { confirmed: [...confirmed, ...changed] } }),
      (t) => {
        const res = t.result as { applied?: boolean; status?: string } | null;
        if (res?.applied) {
          sound.success();
          sound.whoosh();
          toast(`Sent to ${review.company}. It is on your record.`);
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
      () => api<Task>(`/api/jev/prepare/${job.id}`, { method: "POST" }),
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
            Finish with jev
          </button>
        )}
        <button className="btn" disabled={running || !changed.length} onClick={write}>
          {task?.step === "amend" && task.state === "running" ? <Loader2 className="spin" /> : <PenLine />}
          Write {changed.length || ""} change{changed.length === 1 ? "" : "s"} to form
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
  mismatch: { label: "Disagrees with your pinned answer", cls: "bad" },
  failed: { label: "Not on the page", cls: "bad" },
  empty: { label: "Required, empty", cls: "bad" },
  open: { label: "jev left it open", cls: "warn" },
  unsure: { label: "jev unsure", cls: "warn" },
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
        {f.section && f.section !== f.label && <div className="frow-section">{f.section}</div>}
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
          {f.flags
            .filter((x) => FLAG[x] && !(changed && x === "mismatch"))
            .map((x) => (
              <span key={x} className={`tag ${FLAG[x]!.cls}`}>
                {FLAG[x]!.label}
              </span>
            ))}
          {f.action !== "skip" && f.key !== "person" && (
            <span className="tag" title={`jev chose this from "${f.key}"`}>
              {f.action === "claude" ? "Claude" : f.action === "memory" ? "Remembered" : "jev"} {f.confidence < 1 ? `${Math.round(f.confidence * 100)}%` : ""}
            </span>
          )}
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
        {!f.locked && (
          <div className="frow-shown">
            The page shows <b>{f.shown || "nothing"}</b>
            {changed && " · will change when you write"}
          </div>
        )}
      </div>
    </div>
  );
}
