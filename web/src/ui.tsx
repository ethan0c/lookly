import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { CircleCheck, CircleX, ClipboardList, FileCheck2, Mail, MessageSquare, PenLine, Send, Sparkles, StickyNote, Video, type LucideIcon } from "lucide-react";
import type { Stage, Status } from "./api";

/* ── status & stage ────────────────────────────────────────── */

export const STATUS: Record<Status, { label: string; color: string }> = {
  applied: { label: "Applied", color: "var(--s-applied)" },
  action: { label: "Action needed", color: "var(--s-action)" },
  assessment: { label: "Assessment", color: "var(--s-assessment)" },
  interview: { label: "Interview", color: "var(--s-interview)" },
  offer: { label: "Offer", color: "var(--s-offer)" },
  rejected: { label: "Rejected", color: "var(--s-rejected)" },
  closed: { label: "Closed", color: "var(--s-closed)" },
  withdrawn: { label: "Withdrawn", color: "var(--s-withdrawn)" },
};
export const STATUS_ORDER: Status[] = ["applied", "action", "assessment", "interview", "offer", "rejected", "closed", "withdrawn"];
export const STAGES: Stage[] = ["application", "assessment", "interview", "offer"];
export const STAGE_LABEL: Record<Stage, string> = { application: "Applied", assessment: "Assessment", interview: "Interview", offer: "Offer" };
export const STAGE_COLOR: Record<Stage, string> = { application: "var(--s-applied)", assessment: "var(--s-assessment)", interview: "var(--s-interview)", offer: "var(--s-offer)" };

export const EVENT: Record<string, { label: string; icon: LucideIcon; color: string }> = {
  applied: { label: "Applied", icon: Send, color: "var(--text-2)" },
  confirmation: { label: "Application received", icon: FileCheck2, color: "var(--text-2)" },
  assessment: { label: "Assessment invite", icon: ClipboardList, color: "var(--s-assessment)" },
  interview: { label: "Interview invite", icon: Video, color: "var(--s-interview)" },
  offer: { label: "Offer", icon: Sparkles, color: "var(--s-offer)" },
  rejection: { label: "Rejected", icon: CircleX, color: "var(--s-rejected)" },
  action: { label: "Action needed", icon: PenLine, color: "var(--s-action)" },
  note: { label: "Note", icon: StickyNote, color: "var(--text-2)" },
  status: { label: "Status changed", icon: CircleCheck, color: "var(--text-2)" },
  mail: { label: "Email", icon: Mail, color: "var(--text-2)" },
  message: { label: "Message", icon: MessageSquare, color: "var(--text-2)" },
};

/** The mark: two eyes on an ink tile, looking up and ahead. */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="9" fill="var(--logo-bg)" />
      <circle cx="10.6" cy="17" r="5.3" fill="var(--accent)" />
      <circle cx="21.4" cy="17" r="5.3" fill="var(--accent)" />
      <circle cx="12.4" cy="15.3" r="2.4" fill="var(--logo-bg)" />
      <circle cx="23.2" cy="15.3" r="2.4" fill="var(--logo-bg)" />
    </svg>
  );
}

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
  const color = status === "rejected" ? "var(--s-rejected)" : status === "closed" || status === "withdrawn" ? "var(--s-closed)" : STAGE_COLOR[stage];
  return (
    <span className="stage-track" title={`Furthest stage: ${STAGE_LABEL[stage]}`} aria-label={`Furthest stage: ${STAGE_LABEL[stage]}`} style={{ ["--c" as string]: color }}>
      {STAGES.map((s, i) => (
        <span key={s} className={i <= at ? "hit" : ""} />
      ))}
    </span>
  );
}

export function Monogram({ name }: { name: string }) {
  const letters = name
    .replace(/[^A-Za-z0-9 ]/g, "")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
  return <span className="mono-av">{letters || "?"}</span>;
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
  const show = useCallback((text: string, bad?: boolean) => setT({ text, bad }), []);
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
