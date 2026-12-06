import { useEffect, useRef, useState } from "react";
import type { Stage, Status } from "./api";

/* ── colour ──────────────────────────────────────────────── */

// Every colour in the artwork is a CSS variable, set by the palette (styles.css), so a palette
// change repaints the sky, the land, the eye and the crystals at once. SVG attributes cannot read
// variables, so the colours go in style.
const F = (v: string) => ({ fill: `var(--${v})` });
const FS = (fill: string, stroke: string) => ({ fill: `var(--${fill})`, stroke: `var(--${stroke})` });
const S = (v: string) => ({ stroke: `var(--${v})` });
const STOP = (v: string) => ({ stopColor: `var(--${v})` });

/* ── the mark ──────────────────────────────────────────────── */

/** An eye on an accent tile, looking ahead. */
export function Logo({ size = 28, tone = "accent" }: { size?: number; tone?: "accent" | "night" }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="9" style={F(tone === "night" ? "night" : "accent")} />
      <path d="M4.5 16c4-6.6 19-6.6 23 0-4 6.6-19 6.6-23 0z" fill="#FFFFFF" />
      <circle cx="17.6" cy="14.9" r="3.9" style={F("pop")} />
      <circle cx="17.6" cy="14.9" r="1.7" style={F("night")} />
    </svg>
  );
}

/* ── stage crystals ────────────────────────────────────────── */

export type GemKind = "applied" | "assessment" | "interview" | "offer" | "reply" | "rejected";

export const gemOfStage = (stage: Stage): GemKind => (stage === "application" ? "applied" : stage === "final" ? "interview" : stage);
export function gemOfStatus(status: Status, stage: Stage): GemKind {
  if (status === "rejected" || status === "closed" || status === "withdrawn" || status === "offer_declined" || status === "offer_expired") return "rejected";
  if (status === "recruiter" || status === "action") return "reply";
  return gemOfStage(stage);
}

/** A small crystal for each stage: what the page uses instead of a coloured dot where there is room. */
export function Gem({ kind, size = 24, title }: { kind: GemKind; size?: number; title?: string }) {
  const s = { width: size, height: size, viewBox: "0 0 32 32", className: "gem", role: title ? "img" : undefined, "aria-label": title, "aria-hidden": title ? undefined : true } as const;
  const k = { strokeOpacity: 0.55, strokeLinejoin: "round" as const };
  switch (kind) {
    case "applied":
      return (
        <svg {...s}>
          <path d="M6 19c0-6 5-11 11-11 5 0 9 3.5 9 9 0 6-5 9-11 9-5.5 0-9-2.5-9-7z" fill="#D4D2C8" stroke="#2A2730" strokeOpacity="0.45" />
          <path d="M10 15c2-3.5 5-5 9-5" fill="none" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeOpacity="0.8" />
          <path d="M8 22c3 2.5 9 3 14 0" fill="none" stroke="#A9A69B" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case "assessment":
      return (
        <svg {...s}>
          <path d="M16 4l11 6-11 6-11-6z" {...k} style={FS("gem-a-1", "gem-a-line")} />
          <path d="M5 10l11 6v12L5 22z" {...k} style={FS("gem-a-2", "gem-a-line")} />
          <path d="M16 16l11-6v12l-11 6z" {...k} style={FS("gem-a-3", "gem-a-line")} />
        </svg>
      );
    case "interview":
      return (
        <svg {...s}>
          <path d="M16 2l8 6v16l-8 6-8-6V8z" {...k} style={FS("gem-i-3", "gem-i-line")} />
          <path d="M16 2L8 8v16l8 6z" {...k} style={FS("gem-i-2", "gem-i-line")} />
          <path d="M16 2l8 6-8 5-8-5z" {...k} style={FS("gem-i-1", "gem-i-line")} />
        </svg>
      );
    case "offer":
      return (
        <svg {...s}>
          <path d="M9 7h14l6 7H3z" {...k} style={FS("gem-o-1", "gem-o-line")} />
          <path d="M3 14h26L16 29z" {...k} style={FS("gem-o-2", "gem-o-line")} />
          <path d="M11 14l5 15 5-15" {...k} style={FS("gem-o-3", "gem-o-line")} />
          <path d="M9 7l2 7M23 7l-2 7M16 7v7" strokeOpacity="0.45" style={S("gem-o-line")} />
        </svg>
      );
    case "reply":
      return (
        <svg {...s}>
          <path d="M16 3l12 13-12 13L4 16z" {...k} fill="#B9C2D6" stroke="#1F2A44" />
          <path d="M16 3L4 16h24z" {...k} fill="#E3E8F2" stroke="#1F2A44" />
          <path d="M4 16l12 13V16z" {...k} fill="#7D8BAA" stroke="#1F2A44" />
        </svg>
      );
    default:
      return (
        <svg {...s}>
          <path d="M7 20l5-11 6 3 7-2-1 12-9 5z" fill="#EEEDE7" stroke="#2A2730" strokeOpacity="0.4" strokeLinejoin="round" />
          <path d="M12 9l3 9 9 4M15 18l-8 2" fill="none" stroke="#2A2730" strokeOpacity="0.35" />
        </svg>
      );
  }
}

/* ── company logos ─────────────────────────────────────────── */

// Hosts that belong to mail providers and applicant-tracking systems, never to the employer.
const NOT_EMPLOYER = /(^|\.)(gmail|googlemail|outlook|hotmail|yahoo|icloud|proton|greenhouse|greenhouse-mail|lever|hire\.lever|ashbyhq|myworkday|myworkdayjobs|workday|smartrecruiters|icims|jobvite|taleo|successfactors|bamboohr|recruitee|workable|rippling|teamtailor|jazzhr|breezy|pinpointhq|gem|linkedin|indeed|handshake|joinhandshake|wellfound|ziprecruiter|glassdoor|oraclecloud|eightfold|avature|phenom|paradox|hirevue|codesignal|hackerrank|karat|mail|email|notifications?)\./i;

/** The employer's own web domain, from a recruiter address or a posting link, if either is the employer's. */
export function domainOf(...sources: (string | null | undefined)[]): string | null {
  for (const src of sources) {
    if (!src) continue;
    const host = (src.includes("@") ? src.split("@").pop() : (() => { try { return new URL(src).hostname; } catch { return null; } })())?.toLowerCase().replace(/^www\./, "");
    if (!host || NOT_EMPLOYER.test(`${host}.`)) continue;
    // careers.acme.com and jobs.acme.com belong to acme.com
    const parts = host.split(".");
    return parts.length > 2 && /^(careers|jobs|talent|recruiting|hr|apply|mail|email|e|em|team|people)$/.test(parts[0]!) ? parts.slice(1).join(".") : host;
  }
  return null;
}

const TILES = ["#3D4F7A", "#7A4E2D", "#2F6B6B", "#6B3A5B", "#4A5A2F", "#8A3B2E", "#3E3A52", "#5C6B7A"];
const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7);
const initials = (name: string) =>
  name
    .replace(/[^A-Za-z0-9 ]/g, "")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase() || "?";

const failed = new Set<string>();

/**
 * The company's own icon, from its web domain, or a lettered tile when there is no domain or no icon.
 * The icon comes from Google's favicon service, which sees the domain and nothing else.
 */
export function CoLogo({ name, domain, size = 32 }: { name: string; domain?: string | null; size?: number }) {
  const guess = domain ?? (/^[a-z0-9&.\- ]+$/i.test(name) && name.trim().split(/\s+/).length <= 2 ? `${name.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "")}.com` : null);
  const [ok, setOk] = useState(() => !!guess && !failed.has(guess));
  const style = { width: size, height: size, borderRadius: Math.round(size * 0.28) };
  if (guess && ok)
    return (
      <span className="co-logo" style={style}>
        <img
          src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(guess)}&sz=64`}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          referrerPolicy="no-referrer"
          // The service answers an unknown domain with a 16px globe: that counts as no icon.
          onLoad={(e) => e.currentTarget.naturalWidth < 32 && (failed.add(guess), setOk(false))}
          onError={() => (failed.add(guess), setOk(false))}
        />
      </span>
    );
  return (
    <span className="co-logo mono" style={{ ...style, background: TILES[Math.abs(hash(name)) % TILES.length], fontSize: Math.round(size * 0.38) }} aria-hidden>
      {initials(name)}
    </span>
  );
}

/* ── the landscape ─────────────────────────────────────────── */

/**
 * The hero: a night sky fading to a warm horizon, an eye for a moon that follows the pointer, and mesas
 * in the opposite temperature. On Today the eye beams down on a crystal: Lookly looking at an application.
 * Still when motion is reduced.
 */
export function Scene({ variant = "today", height = 380 }: { variant?: "today" | "apply" | "signin"; height?: number | string }) {
  // x and y place the pointer in the window, for the parallax; ax and ay aim the iris from the eye itself.
  const [look, setLook] = useState({ x: -0.3, y: 0.1, ax: -0.6, ay: 0.2 });
  const frame = useRef(0);
  const lens = useRef<SVGPathElement>(null);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const onMove = (e: PointerEvent) => {
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => {
        const x = e.clientX / innerWidth - 0.5;
        const y = e.clientY / innerHeight - 0.5;
        const box = lens.current?.getBoundingClientRect();
        if (!box || !box.width) return setLook((was) => ({ ...was, x, y }));
        // Straight ahead when the pointer is on the eye, turning fully once it is an eye and a half away.
        const dx = e.clientX - (box.left + box.width / 2);
        const dy = e.clientY - (box.top + box.height / 2);
        const far = Math.hypot(dx, dy);
        const turn = far ? Math.min(1, far / (box.width * 1.5)) / far : 0;
        setLook({ x, y, ax: dx * turn, ay: dy * turn });
      });
    };
    addEventListener("pointermove", onMove);
    return () => (removeEventListener("pointermove", onMove), cancelAnimationFrame(frame.current));
  }, []);
  const apply = variant === "apply";
  // Sign-in fills the window, so the scene is cropped from the left and the eye sits further right, clear of the words.
  const signin = variant === "signin";
  const mx = apply ? 1160 : signin ? 1250 : 1090;
  const ix = look.ax * 44;
  const iy = look.ay * 22;
  const px = mx - 190;
  const line = { strokeOpacity: 0.45, ...S("land-line") };
  // Parallax: nearer layers drift further against the pointer. Each layer is scaled up a touch so its
  // edges never show, and the CSS transition gives the drift some weight.
  const par = (depth: number) => ({ className: "scene-par", style: { transform: `translateX(${(-look.x * depth).toFixed(1)}px) scale(${1 + depth / 700})` } });
  return (
    <div className="scene" style={{ height }} aria-hidden>
      <svg width="100%" height="100%" viewBox="0 0 1440 460" preserveAspectRatio={signin ? "xMaxYMax slice" : "xMidYMax slice"}>
        <defs>
          <linearGradient id="lk-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={STOP("sky-0")} />
            <stop offset="0.42" style={STOP("sky-1")} />
            <stop offset="0.74" style={STOP("sky-2")} />
            <stop offset="1" style={STOP("sky-3")} />
          </linearGradient>
          <radialGradient id="lk-glow" cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" style={{ ...STOP("glow"), stopOpacity: 0.5 }} />
            <stop offset="1" style={{ ...STOP("glow"), stopOpacity: 0 }} />
          </radialGradient>
          <linearGradient id="lk-beam" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={{ ...STOP("tint"), stopOpacity: 0.55 }} />
            <stop offset="1" style={{ ...STOP("tint"), stopOpacity: 0.12 }} />
          </linearGradient>
          <clipPath id="lk-lens">
            <path d="M0 170C62 66 238 66 300 170 238 274 62 274 0 170z" />
          </clipPath>
          <filter id="lk-grain" x="0" y="0" width="100%" height="100%">
            <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" stitchTiles="stitch" />
            <feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.55 0" />
          </filter>
        </defs>
        <rect width="1440" height="460" fill="url(#lk-sky)" />
        <g fill="#FFFFFF" opacity="0.7" {...par(-6)}>
          {[[120, 60, 1.5], [340, 120, 1], [610, 48, 1.5], [820, 96, 1], [1320, 70, 1.5], [1390, 210, 1], [720, 190, 1], [250, 230, 1]].map(([x, y, r]) => (
            <circle key={`${x}-${y}`} cx={x} cy={y} r={r} />
          ))}
        </g>
        <circle cx={mx} cy="170" r="230" fill="url(#lk-glow)" />
        <ellipse cx={mx} cy="175" rx={signin ? 220 : 290} ry="92" fill="none" strokeOpacity="0.4" strokeDasharray="3 9" transform={`rotate(-8 ${mx} 175)`} style={S("tint")} />
        {!apply && <path d={`M${mx - 26} 236L${mx + 26} 236 ${mx + 120} 352 ${mx - 120} 352z`} fill="url(#lk-beam)" />}
        <g transform={`translate(${mx - 150} 0)`}>
          <g className="scene-blink">
            <path ref={lens} d="M0 170C62 66 238 66 300 170 238 274 62 274 0 170z" strokeOpacity="0.5" strokeWidth="1.5" style={FS("lens", "night")} />
            <path d="M22 178C84 250 216 250 278 178" fill="none" strokeWidth="2" strokeOpacity="0.7" style={S("lens-line")} />
            <g clipPath="url(#lk-lens)">
              <g className="scene-iris" style={{ transform: `translate(${ix.toFixed(1)}px, ${iy.toFixed(1)}px)` }}>
                <circle cx="150" cy="168" r="56" strokeOpacity="0.6" strokeWidth="1.5" style={FS("iris", "iris-line")} />
                <circle cx="150" cy="168" r="40" fill="none" strokeWidth="2" style={S("iris-ring")} />
                <circle cx="152" cy="166" r="23" style={F("night")} />
                <circle cx="162" cy="156" r="7" fill="#FFFFFF" />
              </g>
            </g>
          </g>
        </g>
        {signin && (
          <g className="scene-float">
            <g transform="translate(880 -58)">
              <path d="M180 120l26-10 18 20-12 26-30 0z" strokeOpacity="0.6" style={FS("gem-o-2", "gem-o-line")} />
              <path d="M180 120l26-10-2 24z" style={F("gem-o-1")} />
            </g>
            <path d="M1052 226l12 8v20l-12 8-12-8v-20z" strokeOpacity="0.5" style={FS("gem-i-3", "gem-i-line")} />
            <path d="M1052 226l-12 8v20l12 8z" style={F("gem-i-2")} />
          </g>
        )}
        {!apply && !signin && (
          <g className="scene-float">
            <path d={`M800 112L860 250 ${mx} 170 1380 70`} fill="none" strokeOpacity="0.5" strokeDasharray="2 7" style={S("tint")} />
            <g transform="translate(600 -10)">
              <path d="M180 120l26-10 18 20-12 26-30 0z" strokeOpacity="0.6" style={FS("gem-o-2", "gem-o-line")} />
              <path d="M180 120l26-10-2 24z" style={F("gem-o-1")} />
            </g>
            <g transform="translate(960 -10)">
              <path d="M420 70l14 10v26l-14 10-14-10V80z" strokeOpacity="0.5" style={FS("gem-i-3", "gem-i-line")} />
              <path d="M420 70l-14 10v26l14 10z" style={F("gem-i-2")} />
            </g>
            <path d="M1310 260l12 8v20l-12 8-12-8v-20z" strokeOpacity="0.5" style={FS("gem-i-3", "gem-i-line")} />
            <path d="M1310 260l-12 8v20l12 8z" style={F("gem-i-2")} />
          </g>
        )}
        {apply && (
          <g className="scene-float slow">
            <path d={`M380 250C520 170 700 150 ${px} 120`} fill="none" stroke="#FFFFFF" strokeOpacity="0.55" strokeDasharray="2 8" strokeWidth="1.5" />
            <g transform={`translate(${px} 120) rotate(-14)`}>
              <path d="M0 0l-46 -14 10 14-10 14z" fill="#FFFFFF" strokeOpacity="0.5" style={S("night")} />
              <path d="M0 0l-36 0-10 14z" style={F("tint")} />
            </g>
          </g>
        )}
        <g {...par(6)}>
        <path d="M0 330L90 300 210 312 300 286 430 300 540 280 700 304 860 284 1010 300 1160 282 1300 298 1440 286V460H0z" {...line} style={{ ...F("land-1"), ...S("land-line") }} />
        </g>
        <g {...par(12)}>
        <path d="M0 360L140 346 180 330 330 334 380 352 560 346 640 322 790 326 840 348 1040 344 1100 318 1260 322 1310 346 1440 340V460H0z" {...line} style={{ ...F("land-2"), ...S("land-line") }} />
        <path d="M180 330l150 4 50 18-140 0zM640 322l150 4 50 22-150-2zM1100 318l160 4 50 24-160-2z" {...line} style={{ ...F("land-3"), ...S("land-line") }} />
        {!apply && (
          <g>
            <ellipse cx={mx} cy="344" rx="70" ry="16" fill="none" strokeWidth="1.5" strokeDasharray="4 6" strokeOpacity="0.9" style={S("tint")} />
            {/* The float animation sets transform, so the position sits on a parent. */}
            <g transform={`translate(${mx - 16} 312)`}>
              <g className="scene-float slow">
              <path d="M16 4l11 6-11 6-11-6z" strokeOpacity="0.6" strokeLinejoin="round" style={FS("gem-o-1", "gem-o-line")} />
              <path d="M5 10l11 6v12L5 22z" strokeOpacity="0.6" strokeLinejoin="round" style={FS("gem-o-3", "gem-o-line")} />
              <path d="M16 16l11-6v12l-11 6z" strokeOpacity="0.6" strokeLinejoin="round" style={FS("gem-o-2", "gem-o-line")} />
              </g>
            </g>
          </g>
        )}
        </g>
        <g {...par(18)}>
        <path d="M0 404L260 392 300 372 520 376 560 398 900 390 960 368 1200 372 1240 394 1440 388V460H0z" {...line} style={{ ...F("land-4"), ...S("land-line") }} />
        </g>
        <g {...par(24)}>
          <path d="M0 440L380 430 700 438 1060 428 1440 436V460H0z" style={F("land-5")} />
          <g strokeOpacity="0.25" style={S("land-line")}>
            {[446, 452].map((y) => (
              <path key={y} d={`M0 ${y}H1440`} />
            ))}
          </g>
        </g>
        <rect width="1440" height="460" filter="url(#lk-grain)" opacity="0.35" />
      </svg>
    </div>
  );
}

/* ── motion ────────────────────────────────────────────────── */

/** Counts up to a number once, quickly. Shows the number at once when motion is reduced. */
export function useCountUp(to: number | undefined, ms = 700) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (to === undefined) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || to === 0) return setN(to);
    const t0 = performance.now();
    let id = 0;
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / ms);
      setN(Math.round(to * (1 - (1 - p) ** 3)));
      if (p < 1) id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [to, ms]);
  return to === undefined ? undefined : n;
}
