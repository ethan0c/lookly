import { useEffect, useState } from "react";
import { Inbox, LayoutGrid, ListChecks, Moon, RefreshCw, Settings as Cog, Sun, Wand2 } from "lucide-react";
import { api, useData, type AppState } from "./api";
import { ago, navigate, ToastHost, useLocation, useToast } from "./ui";
import { Overview } from "./pages/Overview";
import { Applications } from "./pages/Applications";
import { InboxPage } from "./pages/Inbox";
import { AutoApply } from "./pages/AutoApply";
import { Settings } from "./pages/Settings";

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
  const state = useData<AppState>("/api/state", 15000);
  const toast = useToast();
  const [theme, setTheme] = useState(document.documentElement.dataset.theme ?? "light");
  const [syncing, setSyncing] = useState(false);
  const [bump, setBump] = useState(0);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("lookly-theme", theme);
  }, [theme]);

  const runSync = async () => {
    setSyncing(true);
    try {
      const r = await api<{ scanned: number; added: number; updated: number; pending: number }>("/api/sync", { method: "POST" });
      toast(`${r.scanned} emails read · ${r.added} new · ${r.updated} updated · ${r.pending} to check`);
      setBump((b) => b + 1);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setSyncing(false);
      void state.reload();
    }
  };

  const s = state.data;
  const live = syncing || !!s?.syncing;
  const nav = [
    { to: "/", label: "Overview", icon: LayoutGrid },
    { to: "/applications", label: "Applications", icon: ListChecks },
    { to: "/inbox", label: "Inbox", icon: Inbox, count: s?.pendingInbox ?? 0 },
    { to: "/apply", label: "Auto-apply", icon: Wand2 },
  ];

  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">
          <div className="brand-mark" aria-hidden />
          <div>
            <div className="brand-name">Lookly</div>
            <div className="brand-sub">Job search, on record</div>
          </div>
        </div>
        {nav.map((n) => (
          <button key={n.to} className={`nav-item ${path === n.to ? "on" : ""}`} onClick={() => navigate(n.to)}>
            <n.icon />
            {n.label}
            {n.count ? <span className="nav-count">{n.count}</span> : null}
          </button>
        ))}
        <div className="nav-label">Workspace</div>
        <button className={`nav-item ${path === "/settings" ? "on" : ""}`} onClick={() => navigate("/settings")}>
          <Cog />
          Settings
        </button>

        <div className="side-foot">
          <div className="sync-line">
            <span className={`pulse ${live ? "live" : s?.gmail ? "" : "off"}`} />
            <span>{live ? "Reading Gmail…" : s?.gmail ? `Synced ${ago(s.settings.lastGoodSync)}` : "Gmail not connected"}</span>
          </div>
          <div className="row">
            <button className="btn sm" style={{ flex: 1 }} disabled={live || !s?.gmail} onClick={runSync}>
              <RefreshCw className={live ? "spin" : ""} />
              Sync now
            </button>
            <button className="btn sm icon" aria-label="Switch theme" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
              {theme === "dark" ? <Sun /> : <Moon />}
            </button>
          </div>
          {s?.gmail && s.settings.autoSync && <div className="faint">Daily at {s.settings.syncTime} while Lookly runs</div>}
        </div>
      </aside>
      <main className="main">
        {path === "/" && <Overview key={bump} state={s} onSync={runSync} syncing={live} />}
        {path === "/applications" && <Applications key={bump} />}
        {path === "/inbox" && <InboxPage key={bump} onChange={() => void state.reload()} />}
        {path === "/apply" && <AutoApply state={s} />}
        {path === "/settings" && <Settings state={s} reload={() => void state.reload()} />}
      </main>
    </div>
  );
}
