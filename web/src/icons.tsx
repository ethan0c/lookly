/**
 * Lookly's own icon set. Drawn on a 24px grid with a 1.6 stroke, round caps and joins, and one soft
 * fill on each icon's main shape, so they read as a family with the crystals and the eye in art.tsx.
 * Names match the icons they replaced, so pages import them the same way.
 *
 * Every icon takes size, className, style and the usual SVG props. Passing fill (anything but
 * "none") makes the soft shape solid, as on a starred row.
 */
import type { ComponentType, ReactNode, SVGProps } from "react";

export type IconProps = Omit<SVGProps<SVGSVGElement>, "ref"> & { size?: number | string; strokeWidth?: number | string };
export type Icon = ComponentType<IconProps>;

/** Props for the soft shape: a tint of the current colour, or solid when the icon is filled. */
type Soft = { fill: string; fillOpacity: number };
const dot = (cx: number, cy: number, r = 1.1) => <circle cx={cx} cy={cy} r={r} fill="currentColor" stroke="none" />;

function make(name: string, draw: (soft: Soft) => ReactNode): Icon {
  const I = ({ size = 24, className, fill, strokeWidth = 1.6, ...rest }: IconProps) => {
    const solid = !!fill && fill !== "none";
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden={rest["aria-label"] ? undefined : true}
        className={`i i-${name}${className ? ` ${className}` : ""}`}
        {...rest}
      >
        {draw({ fill: "currentColor", fillOpacity: solid ? 1 : 0.16 })}
      </svg>
    );
  };
  I.displayName = name;
  return I;
}

/* ── arrows and marks ─────────────────────────────────────── */

export const ArrowRight = make("arrow-right", () => (
  <>
    <path d="M4.5 12h14.5" />
    <path d="M13.5 6.5L19 12l-5.5 5.5" />
  </>
));
export const ChevronDown = make("chevron-down", () => <path d="M6.5 9.5l5.5 5.5 5.5-5.5" />);
export const ChevronRight = make("chevron-right", () => <path d="M9.5 6.5l5.5 5.5-5.5 5.5" />);
export const Check = make("check", () => <path d="M5 12.5l4.5 4.5L19 7.5" />);
export const CheckCheck = make("check-check", () => (
  <>
    <path d="M2.5 12.5l4.5 4.5 8.5-9" />
    <path d="M12.5 16.5l.5.5 8.5-9" />
  </>
));
export const X = make("x", () => <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />);
export const Plus = make("plus", () => <path d="M12 5v14M5 12h14" />);
export const Undo2 = make("undo", () => (
  <>
    <path d="M9 14.5L4.5 10 9 5.5" />
    <path d="M4.5 10H15a5 5 0 010 10h-3" />
  </>
));
export const RefreshCw = make("refresh-cw", () => (
  <>
    <path d="M19.5 10.5A7.8 7.8 0 005.6 7.2L4 9" />
    <path d="M4 4.5V9h4.5" />
    <path d="M4.5 13.5a7.8 7.8 0 0013.9 3.3L20 15" />
    <path d="M20 19.5V15h-4.5" />
  </>
));
export const Download = make("download", () => (
  <>
    <path d="M12 4v11" />
    <path d="M7 10.5l5 5 5-5" />
    <path d="M4.5 19.5h15" />
  </>
));
export const ExternalLink = make("external-link", () => (
  <>
    <path d="M18.5 13.5V17a2.5 2.5 0 01-2.5 2.5H7A2.5 2.5 0 014.5 17V8A2.5 2.5 0 017 5.5h3.5" />
    <path d="M14 4h6v6" />
    <path d="M20 4l-8.5 8.5" />
  </>
));
export const LogOut = make("log-out", () => (
  <>
    <path d="M10 4H7a2.5 2.5 0 00-2.5 2.5v11A2.5 2.5 0 007 20h3" />
    <path d="M15 7.5l4.5 4.5-4.5 4.5" />
    <path d="M19.5 12H9.5" />
  </>
));
/** A spinner: a faint ring with a bright arc that turns (give it className "spin"). */
export const Loader2 = make("loader", () => (
  <>
    <circle cx="12" cy="12" r="8.5" strokeOpacity="0.2" />
    <path d="M12 3.5a8.5 8.5 0 018.5 8.5" />
  </>
));

/* ── status ───────────────────────────────────────────────── */

export const CircleAlert = make("circle-alert", (s) => (
  <>
    <circle cx="12" cy="12" r="8.75" {...s} />
    <path d="M12 7.75v5" />
    {dot(12, 16.25)}
  </>
));
export const CircleCheck = make("circle-check", (s) => (
  <>
    <circle cx="12" cy="12" r="8.75" {...s} />
    <path d="M8.25 12.25l2.6 2.6 4.9-5.1" />
  </>
));
export const CircleX = make("circle-x", (s) => (
  <>
    <circle cx="12" cy="12" r="8.75" {...s} />
    <path d="M9.25 9.25l5.5 5.5M14.75 9.25l-5.5 5.5" />
  </>
));
export const AlertTriangle = make("alert-triangle", (s) => (
  <>
    <path d="M10.3 4.6a2 2 0 013.4 0l7.1 12.4a2 2 0 01-1.7 3H4.9a2 2 0 01-1.7-3z" {...s} />
    <path d="M12 9.5v4" />
    {dot(12, 16.6)}
  </>
));
export const ShieldCheck = make("shield-check", (s) => (
  <>
    <path d="M12 3.25l7.25 2.9v5.4c0 4.4-3.1 8-7.25 9.2-4.15-1.2-7.25-4.8-7.25-9.2v-5.4z" {...s} />
    <path d="M9 12l2.1 2.1L15.2 10" />
  </>
));
export const Star = make("star", (s) => <path d="M12 3.75l2.55 5.2 5.7.85-4.13 4 1 5.65L12 16.75l-5.12 2.7 1-5.65-4.13-4 5.7-.85z" {...s} />);
export const Trophy = make("trophy", (s) => (
  <>
    <path d="M7.25 4h9.5v5a4.75 4.75 0 01-9.5 0z" {...s} />
    <path d="M7.25 6H4.5v1.25a3 3 0 002.9 3M16.75 6h2.75v1.25a3 3 0 01-2.9 3" />
    <path d="M12 13.75v3.5" />
    <path d="M8.5 20.25h7" />
    <path d="M9.5 20.25c0-1.7 1.1-3 2.5-3s2.5 1.3 2.5 3" />
  </>
));

/* ── things ───────────────────────────────────────────────── */

export const Mail = make("mail", (s) => (
  <>
    <rect x="3.25" y="5.25" width="17.5" height="13.5" rx="3" {...s} />
    <path d="M4.5 7.75l7.5 5.5 7.5-5.5" />
  </>
));
export const Inbox = make("inbox", (s) => (
  <>
    <path d="M3.25 13.25h5l1.5 2.5h4.5l1.5-2.5h5V17a2.5 2.5 0 01-2.5 2.5H5.75A2.5 2.5 0 013.25 17z" {...s} />
    <path d="M3.25 13.25L5.7 6.6a2.5 2.5 0 012.35-1.6h7.9a2.5 2.5 0 012.35 1.6l2.45 6.65V17a2.5 2.5 0 01-2.5 2.5H5.75A2.5 2.5 0 013.25 17z" />
  </>
));
export const Send = make("send", (s) => (
  <>
    <path d="M20.5 3.5l-6.25 17-3.75-7.25-7.25-3.75z" {...s} />
    <path d="M20.5 3.5l-10 9.75" />
  </>
));
export const MessageSquare = make("message", (s) => (
  <>
    <path d="M4 6.75A2.75 2.75 0 016.75 4h10.5A2.75 2.75 0 0120 6.75v7.5A2.75 2.75 0 0117.25 17H9.5L4 20.75z" {...s} />
    <path d="M8.25 9h7.5M8.25 12.5h4.5" />
  </>
));
export const Briefcase = make("briefcase", (s) => (
  <>
    <rect x="3.25" y="7" width="17.5" height="13" rx="2.75" {...s} />
    <path d="M9 7V5.5A1.5 1.5 0 0110.5 4h3A1.5 1.5 0 0115 5.5V7" />
    <path d="M3.25 12.5h17.5" />
    <path d="M10.5 12.5v1.5h3v-1.5" />
  </>
));
export const Sheet = make("sheet", (s) => (
  <>
    <rect x="4" y="4" width="16" height="16" rx="2.75" {...s} />
    <path d="M4 9.5h16M4 14.75h16M10 9.5V20" />
  </>
));
export const StickyNote = make("sticky-note", (s) => (
  <>
    <path d="M4.75 6.75A2.75 2.75 0 017.5 4h9a2.75 2.75 0 012.75 2.75V14l-6 6.25H7.5a2.75 2.75 0 01-2.75-2.75z" {...s} />
    <path d="M13.25 20.25V16.5a2.5 2.5 0 012.5-2.5h3.5" />
  </>
));
export const FileUp = make("file-up", (s) => (
  <>
    <path d="M13.75 3.25H7.5A2.5 2.5 0 005 5.75v12.5a2.5 2.5 0 002.5 2.5h9a2.5 2.5 0 002.5-2.5V8.5z" {...s} />
    <path d="M13.75 3.25V8.5H19" />
    <path d="M12 17.5v-6M9.5 14l2.5-2.5 2.5 2.5" />
  </>
));
export const FileCheck2 = make("file-check", (s) => (
  <>
    <path d="M13.75 3.25H7.5A2.5 2.5 0 005 5.75v12.5a2.5 2.5 0 002.5 2.5h9a2.5 2.5 0 002.5-2.5V8.5z" {...s} />
    <path d="M13.75 3.25V8.5H19" />
    <path d="M9 14.75l2 2 4-4" />
  </>
));
const board = (s: Soft) => (
  <>
    <path d="M8.75 5H7.25a2.5 2.5 0 00-2.5 2.5v11a2.5 2.5 0 002.5 2.5h9.5a2.5 2.5 0 002.5-2.5v-11a2.5 2.5 0 00-2.5-2.5h-1.5" {...s} />
    <rect x="8.75" y="3" width="6.5" height="4" rx="1.25" />
  </>
);
export const ClipboardCheck = make("clipboard-check", (s) => (
  <>
    {board(s)}
    <path d="M9 13.75l2 2 4-4" />
  </>
));
export const ClipboardList = make("clipboard-list", (s) => (
  <>
    {board(s)}
    <path d="M9 11.5h6M9 15.5h4" />
  </>
));
const cal = (s: Soft) => (
  <>
    <rect x="3.5" y="5" width="17" height="15.5" rx="2.75" {...s} />
    <path d="M8 3v3.75M16 3v3.75M3.5 10h17" />
  </>
);
export const CalendarCheck = make("calendar-check", (s) => (
  <>
    {cal(s)}
    <path d="M9 15l2 2 4-4" />
  </>
));
export const CalendarRange = make("calendar-range", (s) => (
  <>
    {cal(s)}
    <path d="M7.5 14h4.5M12 17h4.5" />
  </>
));
export const Lock = make("lock", (s) => (
  <>
    <rect x="5" y="10.5" width="14" height="10" rx="2.75" {...s} />
    <path d="M8 10.5V8a4 4 0 018 0v2.5" />
    <path d="M12 14.5v2" />
  </>
));
export const Unlock = make("unlock", (s) => (
  <>
    <rect x="5" y="10.5" width="14" height="10" rx="2.75" {...s} />
    <path d="M8 10.5V8a4 4 0 017.6-1.75" />
    <path d="M12 14.5v2" />
  </>
));
export const Trash2 = make("trash", (s) => (
  <>
    <path d="M6 6.75l.85 11.6a2.25 2.25 0 002.25 2.15h5.8a2.25 2.25 0 002.25-2.15L18 6.75" {...s} />
    <path d="M4 6.75h16" />
    <path d="M9.5 6.75V5a1.5 1.5 0 011.5-1.5h2A1.5 1.5 0 0114.5 5v1.75" />
    <path d="M10.25 10.75v5.5M13.75 10.75v5.5" />
  </>
));
export const Video = make("video", (s) => (
  <>
    <rect x="3" y="6" width="12.5" height="12" rx="2.75" {...s} />
    <path d="M15.5 10.25l5-3v9.5l-5-3" />
  </>
));
export const Terminal = make("terminal", (s) => (
  <>
    <rect x="3" y="4.5" width="18" height="15" rx="2.75" {...s} />
    <path d="M7 9.5l3 2.5-3 2.5M12.5 15h4.5" />
  </>
));
export const PenLine = make("pen", (s) => (
  <>
    <path d="M15.25 4.75l4 4L9 19l-5 1 1-5z" {...s} />
    <path d="M13 7l4 4" />
    <path d="M13.5 20h6.5" />
  </>
));
export const GitMerge = make("merge", (s) => (
  <>
    <circle cx="6.5" cy="5.5" r="2.25" {...s} />
    <circle cx="6.5" cy="18.5" r="2.25" {...s} />
    <circle cx="17.5" cy="12" r="2.25" {...s} />
    <path d="M6.5 7.75v8.5" />
    <path d="M6.5 7.75c0 3 2.5 4.25 8.75 4.25" />
  </>
));
export const Play = make("play", (s) => <path d="M7.5 5.6v12.8a1 1 0 001.5.86l10.4-6.4a1 1 0 000-1.72L9 4.74a1 1 0 00-1.5.86z" {...s} />);

/* ── people, places, senses ──────────────────────────────── */

export const UserRound = make("user", (s) => (
  <>
    <circle cx="12" cy="8.5" r="4" {...s} />
    <path d="M4.5 20.25a7.5 7.5 0 0115 0" />
  </>
));
export const Bot = make("bot", (s) => (
  <>
    <rect x="4.25" y="8" width="15.5" height="11.5" rx="3.75" {...s} />
    <path d="M12 5v3" />
    {dot(12, 4.25, 1.25)}
    {dot(9.25, 13.5, 1.3)}
    {dot(14.75, 13.5, 1.3)}
    <path d="M2.5 12.5v2.5M21.5 12.5v2.5" />
  </>
));
/** The lens from Lookly's logo. */
const lens = "M2.75 12C5.2 7.7 8.4 5.75 12 5.75S18.8 7.7 21.25 12C18.8 16.3 15.6 18.25 12 18.25S5.2 16.3 2.75 12z";
export const Eye = make("eye", (s) => (
  <>
    <path d={lens} {...s} />
    <circle cx="12" cy="12" r="3" />
    {dot(12.9, 11.1, 0.9)}
  </>
));
export const EyeOff = make("eye-off", (s) => (
  <>
    <path d={lens} {...s} strokeOpacity="0.55" />
    <circle cx="12" cy="12" r="3" strokeOpacity="0.55" />
    <path d="M4 4l16 16" />
  </>
));
export const Search = make("search", (s) => (
  <>
    <circle cx="10.75" cy="10.75" r="6.5" {...s} />
    <path d="M15.75 15.75l4.5 4.5" />
  </>
));
/** The eye inside a viewfinder: Lookly reading something closely. */
export const ScanSearch = make("scan", (s) => (
  <>
    <path d="M4 8.25V6.5A2.5 2.5 0 016.5 4h1.75M15.75 4h1.75A2.5 2.5 0 0120 6.5v1.75M20 15.75v1.75a2.5 2.5 0 01-2.5 2.5h-1.75M8.25 20H6.5A2.5 2.5 0 014 17.5v-1.75" />
    <path d="M7 12c1.5-2.4 3.1-3.5 5-3.5s3.5 1.1 5 3.5c-1.5 2.4-3.1 3.5-5 3.5S8.5 14.4 7 12z" {...s} />
    {dot(12, 12, 1.4)}
  </>
));
export const Fingerprint = make("fingerprint", () => (
  <>
    <path d="M5.25 14.5V12a6.75 6.75 0 0111.6-4.7" />
    <path d="M18.6 9.75c.1.7.15 1.45.15 2.25v1.5" />
    <path d="M8.5 19.25c-.4-1.5-.5-3.75-.5-7.25a4 4 0 018 0c0 2.6-.25 4.85-.8 7" />
    <path d="M12 12.25c0 3.25-.35 5.9-1.4 8.25" />
  </>
));
export const Moon = make("moon", (s) => <path d="M19.75 14.6A8 8 0 019.4 4.25a8 8 0 1010.35 10.35z" {...s} />);
export const Sun = make("sun", (s) => (
  <>
    <circle cx="12" cy="12" r="4" {...s} />
    <path d="M12 2.75v1.75M12 19.5v1.75M2.75 12H4.5M19.5 12h1.75M5.45 5.45l1.25 1.25M17.3 17.3l1.25 1.25M5.45 18.55l1.25-1.25M17.3 6.7l1.25-1.25" />
  </>
));
/** Settings as tuning sliders, two knobs set at different points. */
export const Settings = make("settings", (s) => (
  <>
    <path d="M4 7.5h8.5M18.5 7.5H20M4 16.5h2M12 16.5h8" />
    <circle cx="15.5" cy="7.5" r="2.5" {...s} />
    <circle cx="9" cy="16.5" r="2.5" {...s} />
  </>
));
export const Music = make("music", (s) => (
  <>
    <path d="M9 18V6.25L20 4.25V16" />
    <path d="M9 10l11-2" />
    <circle cx="6.5" cy="18" r="2.5" {...s} />
    <circle cx="17.5" cy="16" r="2.5" {...s} />
  </>
));
const speaker = (s: Soft) => <path d="M3.75 9.75v4.5a1 1 0 001 1h3l4.75 4V4.75l-4.75 4h-3a1 1 0 00-1 1z" {...s} />;
export const Volume2 = make("volume", (s) => (
  <>
    {speaker(s)}
    <path d="M16 9.25a4 4 0 010 5.5M18.75 6.5a8 8 0 010 11" />
  </>
));
export const VolumeX = make("volume-x", (s) => (
  <>
    {speaker(s)}
    <path d="M16.5 9.75l4.5 4.5M21 9.75l-4.5 4.5" />
  </>
));

/* ── magic ────────────────────────────────────────────────── */

export const Sparkles = make("sparkles", (s) => (
  <>
    <path d="M10.5 3.75l1.55 4.4a3 3 0 001.8 1.8l4.4 1.55-4.4 1.55a3 3 0 00-1.8 1.8l-1.55 4.4-1.55-4.4a3 3 0 00-1.8-1.8l-4.4-1.55 4.4-1.55a3 3 0 001.8-1.8z" {...s} />
    <path d="M18.5 2.75v3.5M16.75 4.5h3.5" />
    <path d="M18.5 16.75v3M17 18.25h3" />
  </>
));
export const Wand2 = make("wand", (s) => (
  <>
    <path d="M14.25 6.4l3.35 3.35 1.9-1.9a1 1 0 000-1.4l-1.95-1.95a1 1 0 00-1.4 0z" {...s} />
    <path d="M14.25 6.4L3.9 16.75a1 1 0 000 1.4l1.95 1.95a1 1 0 001.4 0L17.6 9.75" />
    <path d="M9 2.75v2.5M7.75 4h2.5M20 13.25v2.5M18.75 14.5h2.5" />
  </>
));
