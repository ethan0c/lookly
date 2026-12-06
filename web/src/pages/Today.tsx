import { useCallback, useMemo, useState, type ReactNode } from "react";
import { ArrowRight, Check, RefreshCw } from "../icons";
import type { Application } from "../api";
import { CoLogo, domainOf, Gem, gemOfStage, Scene, useCountUp, type GemKind } from "../art";
import { ago, fmtDate, navigate, Skel, SkelRows, STAGES, STAGE_LABEL, useToast } from "../ui";
import { sound } from "../sound";

const DAY = 86_400_000;
const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const word = (n: number) => WORDS[n] ?? String(n);
const parse = (d: string) => new Date(d.length === 10 ? `${d}T12:00:00` : d);
const hasTime = (d: string | null | undefined) => !!d && d.length > 10 && !/T00:00(:00)?(\.000)?Z?$/.test(d);
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const CLOSED = new Set(["rejected", "closed", "withdrawn", "offer_declined", "offer_expired"]);

type Todo = { key: string; app: Application; gem: GemKind; title: string; due: Date | null; chip: string; tone: "soon" | "late" | "" };

function when(due: Date): { chip: string; tone: Todo["tone"] } {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.floor((due.getTime() - today.getTime()) / DAY);
  if (days < 0) return { chip: "Overdue", tone: "late" };
  if (days === 0) return { chip: "Today", tone: "soon" };
  if (days === 1) return { chip: "Tomorrow", tone: "soon" };
  if (days < 7) return { chip: due.toLocaleDateString(undefined, { weekday: "long" }), tone: "" };
  return { chip: fmtDate(due.toISOString()), tone: "" };
}

/** A to-do with no date of its own is dropped once the email behind it is this old: it is no longer waiting on you. */
const STALE_DAYS = 30;

/**
 * What needs you: assessments to take, interviews to book or prepare, recruiters to answer, offers to
 * decide. A due date is shown only when an email stated it; otherwise the row says when the email came.
 */
function todosOf(apps: Application[], done: Set<string>): Todo[] {
  const now = Date.now();
  const startOfToday = new Date().setHours(0, 0, 0, 0);
  const out: Todo[] = [];
  for (const a of apps) {
    const key = `${a.id}:${a.status}`;
    if (done.has(key)) continue;
    const base = { key, app: a };
    const fresh = (d: string | null | undefined) => !!d && now - parse(d).getTime() < STALE_DAYS * DAY;
    const since = (verb: string, d: string | null | undefined) => (d ? `${verb} ${ago(d)}` : "");
    if (a.status === "assessment") {
      const due = a.assessment_due ? parse(a.assessment_due) : null;
      const invited = a.assessment_invited ?? a.last_event;
      if (due) out.push({ ...base, gem: "assessment", title: "Take the online assessment", due, ...when(due) });
      else if (fresh(invited)) out.push({ ...base, gem: "assessment", title: "Take the online assessment", due: null, chip: since("Invited", invited), tone: "" });
    } else if (a.status === "interview" || a.status === "interview_scheduled" || a.status === "final_round") {
      const on = a.interview_on ? parse(a.interview_on) : null;
      const invited = a.interview_invited ?? a.last_event;
      const final = a.status === "final_round";
      // An interview with a date that has passed has happened: nothing is left to do for it.
      if (on && on.getTime() < startOfToday) continue;
      if (on) out.push({ ...base, gem: "interview", title: final ? "Prepare for the final round" : "Prepare for the interview", due: on, ...when(on) });
      else if (fresh(invited)) out.push({ ...base, gem: "interview", title: a.status === "interview_scheduled" ? "Prepare for the interview" : final ? "Book the final round" : "Book the interview", due: null, chip: since("Invited", invited), tone: "" });
    } else if (a.status === "recruiter" || a.status === "action") {
      const wrote = a.last_event ?? a.updated_at;
      if (fresh(wrote)) out.push({ ...base, gem: "reply", title: a.status === "recruiter" ? "Reply to the recruiter" : "Do what they asked", due: null, chip: since("Wrote", wrote), tone: "" });
    } else if (a.status === "offer") {
      const due = a.offer_due ? parse(a.offer_due) : null;
      out.push({ ...base, gem: "offer", title: "Decide on the offer", due, ...(due ? when(due) : { chip: a.offer_comp ?? since("Offered", a.last_event), tone: "soon" as const }) });
    }
  }
  // Dated ones first, soonest first; then the undated, newest email first.
  return out.sort((x, y) => (x.due && y.due ? x.due.getTime() - y.due.getTime() : x.due ? -1 : y.due ? 1 : (y.app.last_event ?? "").localeCompare(x.app.last_event ?? "")));
}

function useDone() {
  const [done, setDone] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem("lookly-done") ?? "[]") as string[]);
    } catch {
      return new Set();
    }
  });
  const mark = useCallback(
    (key: string, on: boolean) =>
      setDone((d) => {
        const next = new Set(d);
        if (on) next.add(key);
        else next.delete(key);
        localStorage.setItem("lookly-done", JSON.stringify([...next].slice(-500)));
        return next;
      }),
    [],
  );
  return { done, mark };
}

/** Everything the Today page shows above the insights, worked out from the application list. */
export function useToday(apps: Application[] | null) {
  const { done, mark } = useDone();
  return useMemo(() => {
    const list = apps ?? [];
    const now = Date.now();
    const todos = todosOf(list, done);
    const upcoming = list
      .filter((a) => a.interview_on && !CLOSED.has(a.status) && parse(a.interview_on).getTime() > (hasTime(a.interview_on) ? now - 2 * 3_600_000 : new Date().setHours(0, 0, 0, 0)))
      .sort((x, y) => parse(x.interview_on!).getTime() - parse(y.interview_on!).getTime());
    const weekEnd = now + 7 * DAY;
    const interviewsThisWeek = upcoming.filter((a) => parse(a.interview_on!).getTime() < weekEnd).length;
    const sentThisWeek = list.filter((a) => a.applied_at && parse(a.applied_at).getTime() > now - 7 * DAY).length;
    const offers = list.filter((a) => a.status === "offer" || a.status === "offer_accepted").length;
    const reached = STAGES.map((s, i) => ({ stage: s, n: list.filter((a) => STAGES.indexOf(a.stage) >= i).length }));
    return { loaded: !!apps, total: list.length, todos, next: upcoming[0] ?? null, interviewsThisWeek, sentThisWeek, offers, reached, mark };
  }, [apps, done, mark]);
}
export type TodayData = ReturnType<typeof useToday>;

/* ── the hero ──────────────────────────────────────────────── */

export function TodayHero({ t, onSync, syncing, canSync }: { t: TodayData; onSync: () => void; syncing: boolean; canSync: boolean }) {
  const n = t.todos.length;
  const count = (g: GemKind, one: string, many: string) => {
    const k = t.todos.filter((x) => x.gem === g).length;
    return k ? `${word(k).toLowerCase()} ${k === 1 ? one : many}` : null;
  };
  const parts = [count("assessment", "assessment", "assessments"), count("interview", "interview", "interviews"), count("reply", "reply", "replies"), count("offer", "offer", "offers")].filter((x): x is string => !!x);
  const line = t.interviewsThisWeek ? `${word(t.interviewsThisWeek)} interview${t.interviewsThisWeek === 1 ? "" : "s"} this week.` : t.offers ? `${word(t.offers)} offer${t.offers === 1 ? "" : "s"} on the table.` : "Nothing booked this week.";
  return (
    <section className="hero">
      <Scene variant="today" height={560} />
      <div className="hero-inner">
        <h1 className="hero-title lk-up">
          {!t.loaded ? "Looking…" : n ? `${word(n)} thing${n === 1 ? "" : "s"} to do.` : "All clear today."}
          <span className="second">{t.loaded ? line : " "}</span>
        </h1>
        {parts.length > 0 && (
          <p className="hero-sub lk-up" style={{ animationDelay: "0.05s" }}>
            Waiting on you:{" "}
            {parts.map((p, i) => (
              <span key={p}>
                {i > 0 && (i === parts.length - 1 ? " and " : ", ")}
                <span className="mark">{p}</span>
              </span>
            ))}
            .
          </p>
        )}
        <div className="hero-actions lk-up" style={{ animationDelay: "0.1s" }}>
          <button className="btn-chip" onClick={onSync} disabled={syncing || !canSync}>
            {syncing ? "Reading Gmail" : "Sync Gmail"}
            <span className="chip-icon">{syncing ? <RefreshCw className="spin" /> : <ArrowRight />}</span>
          </button>
          <button className="link-arrow" onClick={() => navigate("/applications?new=1")}>
            Add an application <ArrowRight />
          </button>
        </div>
      </div>
    </section>
  );
}

/* ── at a glance ───────────────────────────────────────────── */

/** The glance row, then two columns that each carry on with what the page adds, so neither runs short. */
export function Glance({ t, notes, left, right }: { t: TodayData; notes?: ReactNode; left?: ReactNode; right?: ReactNode }) {
  return (
    <>
      <div className="glance">
        <NextInterview app={t.next} loaded={t.loaded} />
        <Stat label="Sent" value={t.loaded ? t.total : undefined} gem="applied" foot={`${t.sentThisWeek} this week`} to="/applications" delay={0.06} />
        <Stat label="Offers" value={t.loaded ? t.offers : undefined} gem="offer" foot={t.offers ? "Open the offer" : "None yet"} to="/applications?reached=offer" delay={0.12} />
      </div>
      {notes}
      <div className="today-grid">
        <div className="stack" style={{ gap: 16 }}>
          <TodoList t={t} />
          {left}
        </div>
        <div className="stack" style={{ gap: 16 }}>
          <Week t={t} />
          <Reached t={t} />
          {right}
        </div>
      </div>
    </>
  );
}

function NextInterview({ app, loaded }: { app: Application | null; loaded: boolean }) {
  const open = () => navigate(app ? `/applications?open=${app.id}` : "/applications?reached=interview");
  if (!loaded)
    return (
      <div className="next-card lk-up" role="status" aria-label="Loading">
        <Skel w={48} h={48} r={12} className="on-night" />
        <div className="grow stack" style={{ gap: 10 }}>
          <Skel w={110} h={11} className="on-night" />
          <Skel w="46%" h={26} className="on-night" />
          <Skel w="62%" h={12} className="on-night" />
        </div>
      </div>
    );
  if (!app)
    return (
      <button className="next-card lk-up lk-lift" onClick={open}>
        <Gem kind="interview" size={44} />
        <div className="grow">
          <div className="next-label">Next interview</div>
          <div className="next-co">None booked</div>
          <div className="next-sub">When an invite gives a date, it shows here.</div>
        </div>
      </button>
    );
  const at = parse(app.interview_on!);
  return (
    <button className="next-card lk-up lk-lift" onClick={open}>
      <CoLogo name={app.company} domain={domainOf(app.recruiter_email, app.url)} size={48} />
      <div className="grow">
        <div className="next-label">Next interview</div>
        <div className="next-co">{app.company}</div>
        <div className="next-sub">{app.role}</div>
      </div>
      <div className="next-when">
        <div className="next-time">{hasTime(app.interview_on) ? at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : at.toLocaleDateString(undefined, { day: "numeric" })}</div>
        <div className="next-day">{hasTime(app.interview_on) ? when(at).chip : at.toLocaleDateString(undefined, { weekday: "long", month: "short" })}</div>
      </div>
    </button>
  );
}

function Stat({ label, value, gem, foot, to, delay }: { label: string; value: number | undefined; gem: GemKind; foot: string; to: string; delay: number }) {
  const shown = useCountUp(value);
  return (
    <button className="card stat lk-up lk-lift" style={{ animationDelay: `${delay}s` }} onClick={() => navigate(to)}>
      <div className="row between" style={{ alignItems: "flex-start" }}>
        {shown === undefined ? <Skel w={132} h={58} r={12} style={{ margin: "6px 0" }} /> : <span className="stat-n num">{shown}</span>}
        <Gem kind={gem} size={36} />
      </div>
      <div className="row between">
        <span className="stat-label">{label}</span>
        {value === undefined ? <Skel w={70} h={22} r={99} /> : <span className="stat-foot">{foot}</span>}
      </div>
    </button>
  );
}

function TodoList({ t }: { t: TodayData }) {
  const toast = useToast();
  const [leaving, setLeaving] = useState<string | null>(null);
  const by = (g: GemKind) => t.todos.filter((x) => x.gem === g).length;
  const tick = (key: string) => {
    sound.done();
    setLeaving(key);
    setTimeout(() => {
      t.mark(key, true);
      setLeaving(null);
      toast("Done. It comes back if the application moves on.");
    }, 420);
  };
  return (
    <div className="card lk-up" style={{ animationDelay: "0.1s" }}>
      <div className="card-head">
        <div className="card-title">To do</div>
        <div className="row" style={{ gap: 6 }}>
          {(["assessment", "interview", "reply", "offer"] as const).map((g) =>
            by(g) ? (
              <span key={g} className="todo-count" title={{ assessment: "Assessments", interview: "Interviews", reply: "Replies", offer: "Offers" }[g]}>
                <Gem kind={g} size={16} />
                {by(g)}
              </span>
            ) : null,
          )}
        </div>
      </div>
      <div className="todo-list">
        {!t.loaded && <SkelRows n={6} className="skel-row todo-skel" />}
        {t.loaded && !t.todos.length && (
          <div className="empty" style={{ padding: "36px 20px" }}>
            <h3>Nothing waiting on you</h3>
            <div>Assessments, interviews, recruiter emails and offers show up here.</div>
          </div>
        )}
        {t.todos.slice(0, 9).map((x, i) => (
          <div key={x.key} className={`todo lk-up ${leaving === x.key ? "leaving" : ""}`} style={{ animationDelay: `${0.14 + i * 0.04}s` }}>
            <button className="todo-check" aria-label={`Mark done: ${x.title}, ${x.app.company}`} title="Mark done" onClick={() => tick(x.key)}>
              <Check />
            </button>
            <button className="todo-main" onClick={() => navigate(`/applications?open=${x.app.id}`)}>
              <span className="todo-logo">
                <CoLogo name={x.app.company} domain={domainOf(x.app.recruiter_email, x.app.url)} size={36} />
                <span className="todo-gem">
                  <Gem kind={x.gem} size={16} />
                </span>
              </span>
              <span className="todo-text">
                <span className="todo-title">{x.title}</span>
                <span className="todo-sub">
                  {x.app.company} · {x.app.role}
                </span>
              </span>
              {x.chip && <span className={`due ${x.tone}`}>{x.chip}</span>}
              <ArrowRight className="todo-arrow" />
            </button>
          </div>
        ))}
        {t.todos.length > 9 && (
          <button className="btn ghost sm" style={{ margin: "4px 0 0 52px" }} onClick={() => navigate("/applications?status=active")}>
            {t.todos.length - 9} more in Applications <ArrowRight />
          </button>
        )}
      </div>
    </div>
  );
}

function Week({ t }: { t: TodayData }) {
  const days = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const by = new Map<string, { gem: GemKind; text: string }[]>();
    for (const x of t.todos) {
      if (!x.due) continue;
      const k = dayKey(x.due);
      by.set(k, [...(by.get(k) ?? []), { gem: x.gem, text: `${x.app.company}: ${x.title.toLowerCase()}` }]);
    }
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start.getTime() + i * DAY);
      return { d, items: by.get(dayKey(d)) ?? [] };
    });
  }, [t.todos]);
  return (
    <div className="card soft lk-up" style={{ animationDelay: "0.14s" }}>
      <div className="card-head">
        <div className="card-title">This week</div>
      </div>
      <div className="card-body week">
        {days.map(({ d, items }, i) => (
          <div key={i} className={`week-day ${i === 0 ? "now" : ""}`} title={items.map((x) => x.text).join("\n") || "Nothing due"}>
            <span className="week-name">{d.toLocaleDateString(undefined, { weekday: "short" })}</span>
            <span className="week-date num">{d.getDate()}</span>
            <span className="week-gems">
              {items.slice(0, 3).map((x, j) => (
                <Gem key={j} kind={x.gem} size={14} />
              ))}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Reached({ t }: { t: TodayData }) {
  const max = Math.max(1, t.reached[0]?.n ?? 1);
  return (
    <div className="card soft lk-up" style={{ animationDelay: "0.18s" }}>
      <div className="card-head">
        <div className="card-title">How far they got</div>
      </div>
      <div className="card-body reach">
        {!t.loaded &&
          STAGES.slice(0, 5).map((st, i) => (
            <div key={st} className="reach-row" aria-hidden>
              <Skel w={22} h={22} r={7} />
              <Skel w={70 + ((i * 13) % 20)} h={11} />
              <Skel h={10} r={99} />
              <Skel w={24} h={16} />
            </div>
          ))}
        {t.loaded && t.reached.map((r) => (
          <button key={r.stage} className="reach-row" onClick={() => navigate(`/applications?reached=${r.stage}`)}>
            <Gem kind={gemOfStage(r.stage)} size={22} />
            <span className="reach-label">{STAGE_LABEL[r.stage]}</span>
            <span className="reach-bar">
              <span style={{ width: `${(r.n / max) * 100}%` }} />
            </span>
            <span className="reach-n num">{r.n}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
