import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ArrowRight, Check, LogOut, Moon, Music, RefreshCw, Settings as Cog, Sun, Volume2, VolumeX } from "./icons";
import { api, syncAll, useData, type AppState } from "./api";
import { ago, EVENT, navigate, Skel, ToastHost, useLocation, useToast } from "./ui";
import { Gem, Logo, Scene, type GemKind } from "./art";
import { installSounds, setSound, sound, useSound } from "./sound";
import { Overview } from "./pages/Overview";
import { Applications } from "./pages/Applications";
import { InboxPage } from "./pages/Inbox";
import { AutoApply } from "./pages/AutoApply";
import { Settings } from "./pages/Settings";
import { PayPage } from "./pages/Pay";
import { InsightsPage } from "./pages/Insights";

export function App() {
  return (
    <ToastHost>
      <Shell />
    </ToastHost>
  );
}

function Shell() {
  const loc = useLocation();
  const path = loc.split("?")[0] ?? "/";
  // Pages that moved: the email audit is in Settings, Compare is a tab of Pay.
  useEffect(() => {
    if (path === "/audit") history.replaceState(null, "", "/settings#audit");
    else if (path === "/compare") history.replaceState(null, "", "/pay#compare");
    else return;
    dispatchEvent(new PopStateEvent("popstate"));
  }, [path]);
  const state = useData<AppState>("/api/state", 15000);
  const toast = useToast();
  const [theme, setTheme] = useState(document.documentElement.dataset.theme ?? "light");
  const [syncing, setSyncing] = useState(false);
  const [bump, setBump] = useState(0);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("lookly-theme", theme);
  }, [theme]);
  const [palette, setPalette] = useState(document.documentElement.dataset.palette ?? "dusk");
  useEffect(() => {
    document.documentElement.dataset.palette = palette;
    localStorage.setItem("lookly-palette", palette);
  }, [palette]);
  useEffect(() => installSounds(), []);

  // One underline that slides to the current page.
  const navRef = useRef<HTMLElement>(null);
  const [ink, setInk] = useState<{ x: number; w: number } | null>(null);
  const inboxCount = state.data?.pendingInbox ?? 0;
  useLayoutEffect(() => {
    const place = () => {
      const el = navRef.current?.querySelector<HTMLElement>(".nav-item.on");
      setInk(el ? { x: el.offsetLeft + 14, w: el.offsetWidth - 28 } : null);
    };
    place();
    addEventListener("resize", place);
    return () => removeEventListener("resize", place);
  }, [path, inboxCount, state.data === null]);

  const runSync = async () => {
    setSyncing(true);
    try {
      const r = await syncAll((t) => t.more && toast(`${t.scanned} emails read so far…`));
      toast(`${r.cancelled ? "Sync cancelled · " : ""}${r.scanned} emails read · ${r.added} new · ${r.updated} updated · ${r.pending} to check${r.failures ? ` · ${r.failures} the AI reader could not read` : ""}`, r.failures > 0);
      if (!r.failures && !r.cancelled) sound.success();
      setBump((b) => b + 1);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setSyncing(false);
      void state.reload();
    }
  };

  const [cancelling, setCancelling] = useState(false);
  const cancelSync = async () => {
    setCancelling(true);
    try {
      const r = await api<{ stopping: boolean; cleared: boolean }>("/api/sync/cancel", { method: "POST" });
      toast(r.stopping ? "Stopping. It finishes the few emails it is on; everything read so far is kept." : r.cleared ? "Nothing was actually running: that was left over from a restart. Cleared." : "Nothing is running.");
      void state.reload();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  const s = state.data;
  if (state.signIn) return <SignIn palette={palette} setPalette={(p) => smoothly(() => setPalette(p))} theme={theme} setTheme={(t) => smoothly(() => setTheme(t))} />;
  const hosted = s?.mode === "hosted";
  const live = syncing || !!s?.syncing;
  // The stop request is spent once nothing is running.
  if (!live && cancelling) setCancelling(false);
  const nav = [
    { to: "/", label: "Today" },
    { to: "/applications", label: "Applications" },
    { to: "/inbox", label: "Inbox", count: s?.pendingInbox ?? 0 },
    { to: "/pay", label: "Pay" },
    { to: "/apply", label: "Auto-apply", mac: hosted },
  ];

  return (
    <div className="shell">
      {s && s.news.length > 0 && <Announce news={s.news} onSeen={() => void api("/api/news/seen", { method: "POST" }).then(state.reload)} />}
      <header className="top">
        <button className="brand" onClick={() => navigate("/")} aria-label="Lookly, today">
          <Logo size={30} />
          <span className="brand-name">lookly</span>
        </button>
        <nav className="top-nav" aria-label="Pages" ref={navRef}>
          {ink && <span className="nav-ink" style={{ transform: `translateX(${ink.x}px)`, width: ink.w }} aria-hidden />}
          {nav.map((n) => (
            <button key={n.to} className={`nav-item ${(path === "/insights" ? "/" : path) === n.to ? "on" : ""}`} aria-current={(path === "/insights" ? "/" : path) === n.to ? "page" : undefined} onClick={() => navigate(n.to)}>
              {n.label}
              {n.count ? <span className="nav-count">{n.count}</span> : null}
              {"mac" in n && n.mac ? <span className="nav-count quiet">Mac</span> : null}
            </button>
          ))}
        </nav>
        <div className="top-right">
          <span
            className="sync-line"
            title={
              s
                ? [live ? "Reading Gmail…" : s.gmail ? syncNote(s).text : "Gmail not connected", s.gmail && syncNote(s).why ? syncNote(s).why : s.gmail && s.settings.autoSync ? (s.settings.syncEvery === "weekly" ? "Synced once a week" : hosted ? "Synced daily by Vercel Cron" : `Daily at ${s.settings.syncTime} while Lookly runs`) : ""].filter(Boolean).join(". ")
                : undefined
            }
          >
            {s ? (
              <>
                <span className={`pulse ${live ? "live" : s.gmail ? "" : "off"}`} />
                <span>{live ? "Reading Gmail…" : s.gmail ? syncNote(s).text : "Gmail not connected"}</span>
              </>
            ) : (
              <Skel w={110} h={10} />
            )}
          </span>
          <SoundMenu />
          <PalettePicker value={palette} onChange={(p) => smoothly(() => setPalette(p))} />
          <button className="btn icon ghost" aria-label="Switch theme" title="Switch theme" onClick={() => smoothly(() => setTheme(theme === "dark" ? "light" : "dark"))}>
            {theme === "dark" ? <Sun /> : <Moon />}
          </button>
          <button className={`btn icon ${path === "/settings" ? "" : "ghost"}`} aria-label="Settings" title="Settings" onClick={() => navigate("/settings")}>
            <Cog />
          </button>
          {hosted && (
            <a className="btn icon ghost" href="/auth/logout" aria-label={`Sign out ${s?.owner ?? ""}`} title={`Sign out ${s?.owner ?? ""}`}>
              <LogOut />
            </a>
          )}
          {live ? (
            <button className="btn" disabled={cancelling} onClick={cancelSync} title="Stop reading Gmail. Everything read so far is kept.">
              <RefreshCw className="spin" />
              {cancelling ? "Stopping" : "Cancel sync"}
            </button>
          ) : (
            <button className="btn primary" disabled={live || !s?.gmail} onClick={runSync}>
            <RefreshCw className={live ? "spin" : ""} />
            Sync now
          </button>
          )}
        </div>
        <span className={`top-progress ${live ? "on" : ""}`} aria-hidden />
      </header>
      <main className="main page-in" key={path}>
        {path === "/" && <Overview key={bump} state={s} onSync={runSync} syncing={live} reload={() => void state.reload()} />}
        {path === "/applications" && <Applications key={bump} />}
        {path === "/inbox" && <InboxPage key={bump} onChange={() => void state.reload()} />}
        {path === "/pay" && <PayPage key={bump} />}
        {path === "/insights" && <InsightsPage key={bump} />}
        {path === "/apply" && <AutoApply state={s} reload={() => void state.reload()} />}
        {path === "/settings" && <Settings state={s} reload={() => void state.reload()} />}
      </main>
    </div>
  );
}

/** Runs a change that repaints the whole page as one cross-fade, where the browser can. */
function smoothly(change: () => void) {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (!doc.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return change();
  doc.startViewTransition(() => flushSync(change));
}

/**
 * What the last read of Gmail amounts to. "Synced" is said only of a run that read everything; a run
 * that failed or stopped early is named as that, with the last complete one beside it.
 */
function syncNote(s: AppState): { text: string; why?: string } {
  const good = s.settings.lastGoodSync;
  const last = s.runs.find((r) => r.finished_at && r.mode !== "verify");
  const complete = good ? `Synced ${ago(good)}` : null;
  // A run newer than the last complete one that did not finish the job.
  if (last && (!good || last.started_at > good)) {
    // A run you cancelled, or one cut off by a restart, did not fail: it stopped, and the next one carries on.
    const stopped = /^Cancelled by you/.test(last.error ?? "") ? "cancelled" : /^Stopped part way/.test(last.error ?? "") ? "interrupted" : null;
    if (stopped) return { text: complete ? `${complete} · last run ${stopped}` : `Sync ${stopped} ${ago(last.finished_at)}`, why: last.error ?? undefined };
    if (last.error) return { text: complete ? `${complete} · last try failed` : `Sync failed ${ago(last.finished_at)}`, why: last.error };
    if (last.more) return { text: complete ? `${complete} · more to read` : `Partly synced ${ago(last.finished_at)}`, why: "The last run stopped with mail still unread. Sync again to continue." };
  }
  return { text: complete ?? "Not synced yet" };
}

/** Sound effects and the soundtrack, each on its own switch. */
function SoundMenu() {
  const prefs = useSound();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as Element).closest(".palette")) && setOpen(false);
    addEventListener("mousedown", close);
    addEventListener("keydown", close);
    return () => (removeEventListener("mousedown", close), removeEventListener("keydown", close));
  }, [open]);
  const flip = (k: "effects" | "music") => {
    const next = !prefs[k];
    setSound({ [k]: next });
    if (k === "effects" ? next : prefs.effects) sound.toggle(next);
  };
  return (
    <div className="palette">
      <button className={`btn icon ghost ${prefs.music ? "playing" : ""}`} aria-label="Sound" title="Sound" aria-expanded={open} onClick={() => setOpen(!open)}>
        {prefs.music ? <Music /> : prefs.effects ? <Volume2 /> : <VolumeX />}
      </button>
      {open && (
        <div className="palette-menu sound-menu" role="menu">
          <label className="sound-row">
            <span className="grow">
              <span style={{ display: "block" }}>Sound effects</span>
              <span className="faint">Clicks, chimes when things get done</span>
            </span>
            <button type="button" role="switch" aria-checked={prefs.effects} className={`switch ${prefs.effects ? "on" : ""}`} onClick={() => flip("effects")} />
          </label>
          <label className="sound-row">
            <span className="grow">
              <span style={{ display: "block" }}>Ambient music</span>
              <span className="faint">A lounge track, on a loop</span>
            </span>
            <button type="button" role="switch" aria-checked={prefs.music} className={`switch ${prefs.music ? "on" : ""}`} onClick={() => flip("music")} />
          </label>
          <label className="sound-row">
            <span className="faint" style={{ width: 54 }}>Volume</span>
            <input type="range" className="range" min={0} max={1} step={0.05} value={prefs.volume} onChange={(e) => setSound({ volume: Number(e.target.value) })} aria-label="Volume" />
          </label>
        </div>
      )}
    </div>
  );
}

const PALETTES = [
  { id: "dusk", name: "Dusk", sub: "Cobalt night, apricot horizon" },
  { id: "tide", name: "Tide", sub: "Petrol teal, coral horizon" },
  { id: "ember", name: "Ember", sub: "Espresso and ember, slate hills" },
];

/** Three palettes built the same way; the page repaints the moment one is picked. */
function PalettePicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as Element).closest(".palette")) && setOpen(false);
    addEventListener("mousedown", close);
    addEventListener("keydown", close);
    return () => (removeEventListener("mousedown", close), removeEventListener("keydown", close));
  }, [open]);
  return (
    <div className="palette">
      <button className="btn icon ghost" aria-label="Colours" title="Colours" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="swatch-dot" />
      </button>
      {open && (
        <div className="palette-menu" role="menu">
          {PALETTES.map((p) => (
            <button key={p.id} role="menuitemradio" aria-checked={value === p.id} className={`palette-item ${value === p.id ? "on" : ""}`} onClick={() => (onChange(p.id), setOpen(false))}>
              <span className="swatch" data-palette={p.id}>
                <span style={{ background: "linear-gradient(180deg, var(--sky-1), var(--sky-3))" }} />
                <span style={{ background: "var(--land-1)" }} />
              </span>
              <span style={{ flex: 1 }}>
                <span style={{ display: "block" }}>{p.name}</span>
                <span className="faint" style={{ fontSize: 12.5 }}>
                  {p.sub}
                </span>
              </span>
              {value === p.id && <Check size={16} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** News since the last visit, as a strip across the top of every page. */
function Announce({ news, onSeen }: { news: AppState["news"]; onSeen: () => void }) {
  const open = (id: number) => navigate(`/applications?open=${id}`);
  return (
    <div className="announce" role="status">
      <span>
        New since you last looked:{" "}
        {news.slice(0, 3).map((n, i) => (
          <span key={n.id}>
            {i > 0 && " · "}
            <a href={`/applications?open=${n.application_id}`} onClick={(e) => (e.preventDefault(), open(n.application_id))}>
              {n.company}
            </a>{" "}
            {(EVENT[n.kind]?.label ?? n.kind).toLowerCase()}
          </span>
        ))}
        {news.length > 3 && ` and ${news.length - 3} more`}
      </span>
      <button onClick={() => (sound.whoosh(), onSeen())}>
        Mark seen <ArrowRight size={16} />
      </button>
    </div>
  );
}

const STAGES: { gem: GemKind; name: string; line: string }[] = [
  { gem: "applied", name: "Applied", line: "Every one you sent" },
  { gem: "assessment", name: "Assessment", line: "Tests and tasks" },
  { gem: "interview", name: "Interview", line: "Dates and rounds" },
  { gem: "offer", name: "Offer", line: "Pay, side by side" },
];

/** The front door: the landscape at full height, the pop strip, and one thing to press. */
function SignIn({ palette, setPalette, theme, setTheme }: { palette: string; setPalette: (p: string) => void; theme: string; setTheme: (t: string) => void }) {
  return (
    <div className="shell signin">
      <div className="announce">
        <span>Only the owner's Google account can sign in.</span>
      </div>
      <header className="top">
        <span className="brand">
          <Logo size={30} />
          <span className="brand-name">lookly</span>
        </span>
        <div className="top-right" style={{ marginLeft: "auto" }}>
          <PalettePicker value={palette} onChange={setPalette} />
          <button className="btn icon ghost" aria-label="Switch theme" title="Switch theme" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
            {theme === "dark" ? <Sun /> : <Moon />}
          </button>
          <a className="btn primary signin-top" href="/auth/login">
            Sign in
          </a>
        </div>
      </header>
      <section className="hero signin-hero">
        <Scene variant="signin" height="100%" />
        <div className="hero-inner">
          <h1 className="hero-title">
            Your job search,
            <span className="second">on record.</span>
          </h1>
          <p className="hero-sub">
            Lookly reads your Gmail and keeps every <span className="mark">application</span>, <span className="mark">interview</span> and <span className="mark">offer</span> in one place.
          </p>
          <div className="hero-actions">
            <a className="btn-chip" href="/auth/login">
              Sign in with Google
              <span className="chip-icon">
                <ArrowRight />
              </span>
            </a>
          </div>
          <ul className="signin-stages" aria-label="What Lookly keeps track of">
            {STAGES.map((st, i) => (
              <li key={st.gem} className={`signin-stage ${st.gem}`} style={{ animationDelay: `${0.42 + i * 0.07}s` }}>
                <Gem kind={st.gem} size={30} />
                <span className="signin-stage-name">{st.name}</span>
                <span className="signin-stage-line">{st.line}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}
