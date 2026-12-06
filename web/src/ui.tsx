import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { CalendarCheck, CircleCheck, CircleX, ClipboardCheck, ClipboardList, FileCheck2, GitMerge, Mail, MessageSquare, PenLine, Send, Sparkles, StickyNote, Trophy, UserRound, Video, type Icon } from "./icons";
import type { Employment, Keep, Pay, Stage, Status } from "./api";
import { CoLogo } from "./art";
import { sound } from "./sound";

/* ── status & stage ────────────────────────────────────────── */

export const STATUS: Record<Status, { label: string; color: string }> = {
  applied: { label: "Applied", color: "var(--s-applied)" },
  action: { label: "Action needed", color: "var(--s-action)" },
  assessment: { label: "Assessment", color: "var(--s-assessment)" },
  interview: { label: "Interview", color: "var(--s-interview)" },
  offer: { label: "Offer received", color: "var(--s-offer)" },
  rejected: { label: "Rejected", color: "var(--s-rejected)" },
  closed: { label: "Position closed", color: "var(--s-closed)" },
  withdrawn: { label: "Withdrawn", color: "var(--s-withdrawn)" },
  review: { label: "Under review", color: "var(--s-applied)" },
  assessment_done: { label: "Assessment completed", color: "var(--s-assessment)" },
  assessment_expired: { label: "Assessment expired", color: "var(--s-closed)" },
  recruiter: { label: "Recruiter contact", color: "var(--s-action)" },
  interview_scheduled: { label: "Interview scheduled", color: "var(--s-interview)" },
  interview_done: { label: "Interview completed", color: "var(--s-interview)" },
  final_round: { label: "Final round", color: "var(--s-interview)" },
  offer_accepted: { label: "Offer accepted", color: "var(--s-offer)" },
  offer_declined: { label: "Offer declined", color: "var(--s-closed)" },
  offer_expired: { label: "Offer expired", color: "var(--s-closed)" },
};
export const STATUS_ORDER: Status[] = ["applied", "review", "action", "recruiter", "assessment", "assessment_done", "interview", "interview_scheduled", "interview_done", "final_round", "offer", "offer_accepted", "offer_declined", "offer_expired", "assessment_expired", "rejected", "withdrawn", "closed"];
/** Statuses that still wait on the employer or on you. */
export const OPEN: Status[] = ["applied", "review", "action", "recruiter", "assessment", "assessment_done", "interview", "interview_scheduled", "interview_done", "final_round", "offer"];
export const STAGES: Stage[] = ["application", "assessment", "interview", "final", "offer"];
export const STAGE_LABEL: Record<Stage, string> = { application: "Applied", assessment: "Assessment", interview: "Interview", final: "Final round", offer: "Offer" };
export const STAGE_COLOR: Record<Stage, string> = { application: "var(--s-applied)", assessment: "var(--s-assessment)", interview: "var(--s-interview)", final: "var(--s-interview)", offer: "var(--s-offer)" };
export const TYPE_LABEL: Record<Employment | "unknown", string> = { internship: "Internship", full_time: "Full-time", contract: "Contract", part_time: "Part-time", other: "Other", unknown: "Not stated" };

/** Historical pay as one short figure. Internships are hourly, full-time roles yearly; the two are never compared. */
export function fmtPay(p: Pay | null | undefined): string {
  if (!p) return "Not available";
  const n = p.unit === "year" && p.amount >= 1000 ? `${Math.round(p.amount / 1000)}k` : String(Math.round(p.amount * 100) / 100);
  return `${p.currency === "USD" ? "$" : `${p.currency} `}${n}${p.unit === "hour" ? "/hr" : "/yr"}`;
}
/** A difference in what two figures leave, as "+$4.10/hr" or "−$3k/yr". */
export function fmtGap(n: number, unit: "hour" | "year"): string {
  const sign = n > 0 ? "+" : n < 0 ? "−" : "";
  const a = Math.abs(n);
  return `${sign}$${unit === "year" ? `${Math.round(a / 1000)}k/yr` : `${a.toFixed(2)}/hr`}`;
}

/** The hover text on what a figure leaves after living costs, and how it compares with the person's offer. */
export function keepTitle(keep: Keep | null | undefined, vs: number | null | undefined): string {
  if (!keep) return "";
  const gap = vs === null || vs === undefined ? "" : vs > 0 ? `\n\n${fmtGap(vs, keep.unit)} more than your offer leaves, after living costs.` : `\n\n${fmtGap(vs, keep.unit)} against your offer, after living costs.`;
  return `After living in ${keep.place}: about $${keep.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}${keep.unit === "hour" ? " an hour" : " a year"} is left.\n${keep.lines.join("\n")}${gap}`;
}

/**
 * A pay figure as it should read. A projection (the figure on file was old, undated or thin) is
 * written in the accent colour with "≈" and "projected", and says why on hover; a figure the person
 * entered is marked as theirs. A figure that leaves more than the person's offer, once rent, everyday
 * spending and perks where the job is are counted, is green.
 */
export function PayValue({ pay, link = true }: { pay: Pay | null | undefined; link?: boolean }) {
  if (!pay) return <span className="faint">Not available</span>;
  const text = fmtPay(pay);
  const from = pay.projected && pay.projected.from !== pay.amount ? ` (${fmtPay({ ...pay, amount: pay.projected.from })} on file${pay.year ? ` from ${pay.year}` : ""})` : "";
  const what = pay.offer
    ? `Your offer${pay.year ? ` for ${pay.year}` : ""}.`
    : pay.projected
      ? `Projected for ${pay.projected.year}${from}. ${pay.projected.why} From ${pay.source_name ?? "the source on file"}. An estimate, not an offer.`
      : pay.origin === "manual"
        ? `Entered by you${pay.year ? ` for ${pay.year}` : ""}.`
        : `Historical pay${pay.year ? ` for ${pay.year}` : ""}, from ${pay.source_name ?? "the source on file"}. Not an offer to you.`;
  const title = `${what}${pay.keep ? `\n\n${keepTitle(pay.keep, pay.vs)}` : ""}`;
  const better = (pay.vs ?? 0) > 0;
  const body = (
    <span className={`pay-value${pay.projected ? " pay-projected" : ""}${better ? " pay-better" : ""}`}>
      {pay.projected ? "≈ " : ""}
      {text}
      {pay.offer ? <span className="pay-tag offer">your offer</span> : pay.projected ? <span className="pay-tag">projected</span> : null}
      {better && <span className="pay-tag better">{fmtGap(pay.vs!, pay.keep!.unit)}</span>}
    </span>
  );
  return (
    <span title={title}>
      {link && pay.source_url ? (
        <a href={pay.source_url} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()} className="pay-link">
          {body}
        </a>
      ) : (
        body
      )}
    </span>
  );
}

export const pct = (n: number) => `${n > 0 && n < 0.1 ? (n * 100).toFixed(1) : Math.round(n * 100)}%`;

export const EVENT: Record<string, { label: string; icon: Icon; color: string }> = {
  applied: { label: "Applied", icon: Send, color: "var(--text-2)" },
  confirmation: { label: "Application received", icon: FileCheck2, color: "var(--text-2)" },
  assessment: { label: "Assessment invite", icon: ClipboardList, color: "var(--s-assessment)" },
  interview: { label: "Interview invite", icon: Video, color: "var(--s-interview)" },
  offer: { label: "Offer", icon: Sparkles, color: "var(--s-offer)" },
  assessment_reminder: { label: "Assessment reminder", icon: ClipboardList, color: "var(--text-2)" },
  assessment_done: { label: "Assessment completed", icon: ClipboardCheck, color: "var(--s-assessment)" },
  assessment_expired: { label: "Assessment expired", icon: ClipboardList, color: "var(--text-2)" },
  recruiter: { label: "Recruiter wrote", icon: UserRound, color: "var(--s-action)" },
  interview_scheduled: { label: "Interview scheduled", icon: CalendarCheck, color: "var(--s-interview)" },
  interview_rescheduled: { label: "Interview rescheduled", icon: CalendarCheck, color: "var(--s-interview)" },
  interview_done: { label: "Interview completed", icon: Video, color: "var(--s-interview)" },
  final_round: { label: "Final round", icon: Trophy, color: "var(--s-interview)" },
  offer_accepted: { label: "Offer accepted", icon: Sparkles, color: "var(--s-offer)" },
  offer_declined: { label: "Offer declined", icon: Sparkles, color: "var(--text-2)" },
  offer_expired: { label: "Offer expired", icon: Sparkles, color: "var(--text-2)" },
  closed: { label: "Position closed", icon: CircleX, color: "var(--text-2)" },
  withdrawal: { label: "Withdrawn", icon: CircleX, color: "var(--text-2)" },
  merged: { label: "Merged", icon: GitMerge, color: "var(--text-2)" },
  rejection: { label: "Rejected", icon: CircleX, color: "var(--s-rejected)" },
  action: { label: "Action needed", icon: PenLine, color: "var(--s-action)" },
  note: { label: "Note", icon: StickyNote, color: "var(--text-2)" },
  status: { label: "Status changed", icon: CircleCheck, color: "var(--text-2)" },
  mail: { label: "Email", icon: Mail, color: "var(--text-2)" },
  message: { label: "Message", icon: MessageSquare, color: "var(--text-2)" },
};

export { Logo } from "./art";

export function Pill({ status }: { status: Status }) {
  const s = STATUS[status];
  return (
    <span className="pill" style={{ ["--c" as string]: s.color }}>
      <i />
      {s.label}
    </span>
  );
}

export function StageTrack({ stage, status }: { stage: Stage; status: Status }) {
  const at = STAGES.indexOf(stage);
  const color = status === "rejected" ? "var(--s-rejected)" : ["closed", "withdrawn", "offer_declined", "offer_expired", "assessment_expired"].includes(status) ? "var(--s-closed)" : STAGE_COLOR[stage];
  return (
    <span className="stage-track" title={`Furthest stage: ${STAGE_LABEL[stage]}`} aria-label={`Furthest stage: ${STAGE_LABEL[stage]}`} style={{ ["--c" as string]: color }}>
      {STAGES.map((s, i) => (
        <span key={s} className={i <= at ? "hit" : ""} />
      ))}
    </span>
  );
}

/** The company's logo, or its initials on a tile. */
/* ── skeletons: the shape of what is loading, shimmering ─── */

export function Skel({ w = "100%", h = 12, r, className = "", style }: { w?: number | string; h?: number | string; r?: number | string; className?: string; style?: CSSProperties }) {
  return <span className={`skel ${className}`} style={{ width: w, height: h, borderRadius: r, ...style }} aria-hidden />;
}

/** Placeholder list rows: a logo, two lines of text and a chip. */
export function SkelRows({ n = 5, logo = 36, chip = true, className = "skel-row" }: { n?: number; logo?: number | false; chip?: boolean; className?: string }) {
  return (
    <div className="skel-rows" role="status" aria-label="Loading">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className={className} style={{ animationDelay: `${i * 0.06}s` }}>
          {logo !== false && <Skel w={logo} h={logo} r={10} />}
          <span className="grow stack" style={{ gap: 8 }}>
            <Skel w={`${46 + ((i * 17) % 30)}%`} h={13} />
            <Skel w={`${28 + ((i * 23) % 26)}%`} h={10} />
          </span>
          {chip && <Skel w={76} h={22} r={99} />}
        </div>
      ))}
    </div>
  );
}

/** A placeholder column chart. */
export function SkelColumns({ n = 16, h = 180 }: { n?: number; h?: number }) {
  return (
    <div className="skel-cols" style={{ height: h }} role="status" aria-label="Loading">
      {Array.from({ length: n }, (_, i) => (
        <Skel key={i} h={`${28 + ((i * 37) % 60)}%`} r={6} style={{ animationDelay: `${i * 0.03}s` }} />
      ))}
    </div>
  );
}

/** Placeholder horizontal bars with a label and a number, as in a ranked list or a funnel. */
export function SkelBars({ n = 5 }: { n?: number }) {
  return (
    <div className="stack" style={{ gap: 14 }} role="status" aria-label="Loading">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="skel-bar-row">
          <Skel w={`${60 + ((i * 29) % 35)}%`} h={11} />
          <Skel w={`${92 - i * 14}%`} h={12} r={99} />
          <Skel w={28} h={14} />
        </div>
      ))}
    </div>
  );
}

/** Placeholder table rows, one block per column. */
export function SkelTable({ rows = 8, cols }: { rows?: number; cols: (number | string)[] }) {
  return (
    <>
      {Array.from({ length: rows }, (_, i) => (
        <tr key={i} className="skel-tr" aria-hidden>
          {cols.map((w, j) => (
            <td key={j}>{j === 0 ? <span className="row" style={{ gap: 12 }}><Skel w={32} h={32} r={9} /><Skel w={w} h={12} /></span> : <Skel w={w} h={12} />}</td>
          ))}
        </tr>
      ))}
    </>
  );
}

export function Monogram({ name, domain, size = 32 }: { name: string; domain?: string | null; size?: number }) {
  return <CoLogo name={name} domain={domain} size={size} />;
}

/* ── dates ─────────────────────────────────────────────────── */

export function fmtDate(d: string | null | undefined, opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }) {
  if (!d) return "";
  const t = new Date(d.length === 10 ? `${d}T12:00:00` : d);
  if (Number.isNaN(t.getTime())) return d;
  const sameYear = t.getFullYear() === new Date().getFullYear();
  return t.toLocaleDateString(undefined, sameYear ? opts : { ...opts, year: "numeric" });
}

export function ago(d: string | null | undefined) {
  if (!d) return "never";
  const t = new Date(d.length === 10 ? `${d}T12:00:00` : d).getTime();
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  const days = Math.round(s / 86400);
  if (days < 30) return `${days}d ago`;
  return fmtDate(d);
}

/* ── router ────────────────────────────────────────────────── */

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  window.addEventListener("popstate", fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("popstate", fn);
  };
};
export function navigate(to: string) {
  if (to === location.pathname + location.search) return;
  history.pushState(null, "", to);
  listeners.forEach((l) => l());
}
export function useLocation() {
  return useSyncExternalStore(subscribe, () => location.pathname + location.search);
}

/* ── toast ─────────────────────────────────────────────────── */

type Toast = { text: string; bad?: boolean } | null;
const ToastCtx = createContext<(text: string, bad?: boolean) => void>(() => undefined);
export const useToast = () => useContext(ToastCtx);

export function ToastHost({ children }: { children: ReactNode }) {
  const [t, setT] = useState<Toast>(null);
  const show = useCallback((text: string, bad?: boolean) => {
    if (bad) sound.error();
    setT({ text, bad });
  }, []);
  useEffect(() => {
    if (!t) return;
    const id = setTimeout(() => setT(null), t.bad ? 6000 : 3200);
    return () => clearTimeout(id);
  }, [t]);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {t && (
        <div className={`toast ${t.bad ? "bad" : ""}`} role="status">
          {t.text}
        </div>
      )}
    </ToastCtx.Provider>
  );
}

/* ── charts ────────────────────────────────────────────────── */

/** Applications per week. One series, so no legend: the card's title names it. */
export function WeeklyBars({ data, height = 180 }: { data: { start: string; n: number }[]; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const [width, setWidth] = useState(600);
  const ref = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
  }, []);
  const weeks = fillWeeks(data);
  if (!weeks.length) return <div className="empty" style={{ padding: 40 }}>No dated applications yet.</div>;
  const max = Math.max(4, ...weeks.map((w) => w.n));
  const nice = Math.ceil(max / 4) * 4;
  const left = 28;
  const bottom = 22;
  const plotH = height - bottom - 6;
  const step = (width - left) / weeks.length;
  const bw = Math.max(3, Math.min(28, step - 4));
  const y = (v: number) => 6 + plotH - (v / nice) * plotH;
  const ticks = [0, nice / 2, nice];
  const labelEvery = Math.ceil(weeks.length / Math.max(1, Math.floor((width - left) / 70)));
  return (
    <div className="chart" ref={ref} onMouseLeave={() => setHover(null)}>
      <svg width={width} height={height} role="img" aria-label="Applications sent per week">
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid-line" x1={left} x2={width} y1={y(t)} y2={y(t)} />
            <text className="axis-text" x={left - 8} y={y(t) + 4} textAnchor="end">
              {t}
            </text>
          </g>
        ))}
        {weeks.map((w, i) => {
          const x = left + i * step + (step - bw) / 2;
          const h = Math.max(w.n ? 3 : 0, y(0) - y(w.n));
          const r = Math.min(4, bw / 2, h);
          return (
            <g key={w.start}>
              {w.n > 0 && <path className={`bar ${hover !== null && hover !== i ? "dim" : ""}`} d={`M${x},${y(0)} v${-(h - r)} q0,${-r} ${r},${-r} h${bw - 2 * r} q${r},0 ${r},${r} v${h - r} z`} />}
              {i % labelEvery === 0 && (
                <text className="axis-text" x={x + bw / 2} y={height - 4} textAnchor="middle">
                  {fmtDate(w.start, { month: "short", day: "numeric" })}
                </text>
              )}
              <rect className="hit" x={left + i * step} y={0} width={step} height={height - bottom} onMouseEnter={() => setHover(i)} />
            </g>
          );
        })}
      </svg>
      {hover !== null && weeks[hover] && (
        <div className="tip" style={{ left: left + hover * step + step / 2, top: y(weeks[hover].n) }}>
          Week of {fmtDate(weeks[hover].start)} · <b>{weeks[hover].n}</b> sent
        </div>
      )}
    </div>
  );
}

/** Weeks with nothing sent are shown as weeks with nothing sent, not left out. */
function fillWeeks(data: { start: string; n: number }[]) {
  if (!data.length) return [];
  const by = new Map(data.map((d) => [d.start, d.n]));
  const out: { start: string; n: number }[] = [];
  const first = new Date(`${data[0]!.start}T12:00:00`);
  const today = new Date();
  for (let d = first; d <= today; d = new Date(d.getTime() + 7 * 86400000)) {
    const k = d.toISOString().slice(0, 10);
    out.push({ start: k, n: by.get(k) ?? 0 });
  }
  return out.slice(-30);
}

/** Horizontal bars for a short ranked list: applications by company, by type, pay by company. */
export function Bars({ rows, format = String, onPick }: { rows: { name: string; n: number; sub?: string }[]; format?: (n: number) => string; onPick?: (name: string) => void }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  if (!rows.length) return <div className="faint">Nothing to show yet.</div>;
  return (
    <div>
      {rows.map((r) => (
        <div key={r.name} className="funnel-row" style={{ cursor: onPick ? "pointer" : undefined, gridTemplateColumns: "140px 1fr 72px", ["--c" as string]: "var(--s-applied)" }} onClick={() => onPick?.(r.name)} title={r.sub}>
          <span className="muted" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {r.name}
          </span>
          <div className="funnel-bar">
            <span style={{ width: `${(r.n / max) * 100}%` }} />
          </div>
          <span className="funnel-n num">{format(r.n)}</span>
        </div>
      ))}
    </div>
  );
}

/** Two series by month, as a small table of paired bars: applications sent and rejections received. */
export function MonthlyPairs({ data }: { data: { month: string; applied: number; rejected: number }[] }) {
  const rows = data.slice(-12);
  const max = Math.max(1, ...rows.flatMap((r) => [r.applied, r.rejected]));
  if (!rows.length) return <div className="faint">No dated applications yet.</div>;
  return (
    <div role="img" aria-label="Applications sent and rejections received per month">
      <div className="legend" style={{ marginBottom: 10 }}>
        <span className="row" style={{ ["--c" as string]: "var(--s-applied)" }}>
          <i /> Applied
        </span>
        <span className="row" style={{ ["--c" as string]: "var(--s-rejected)" }}>
          <i /> Rejected
        </span>
      </div>
      {rows.map((r) => (
        <div key={r.month} className="funnel-row" title={`${r.applied} applied, ${r.rejected} rejected`}>
          <span className="muted num">{fmtDate(`${r.month}-15`, { month: "short", year: "2-digit" })}</span>
          <div style={{ display: "grid", gap: 3 }}>
            <div className="funnel-bar" style={{ height: 9, ["--c" as string]: "var(--s-applied)" }}>
              <span style={{ width: `${(r.applied / max) * 100}%` }} />
            </div>
            <div className="funnel-bar" style={{ height: 9, ["--c" as string]: "var(--s-rejected)" }}>
              <span style={{ width: `${(r.rejected / max) * 100}%` }} />
            </div>
          </div>
          <span className="funnel-n num">
            {r.applied} · {r.rejected}
          </span>
        </div>
      ))}
    </div>
  );
}
