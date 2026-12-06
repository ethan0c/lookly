import { useState } from "react";
import { ChevronDown, CircleAlert, CircleCheck, ExternalLink, ScanSearch, Search, Undo2 } from "../icons";
import { api, useData, verifyAll, type AppState, type Audit } from "../api";
import { ago, fmtDate, navigate, Skel, SkelTable, useToast } from "../ui";

const full = { month: "short", day: "numeric", year: "numeric" } as const;
const PAGE = 15;

/** A run's error in a few words; the full text is on hover. */
export function shortError(e: string): string {
  if (/quota|rate ?limit|403|429/i.test(e)) return "Gmail's rate limit was hit; the next run carries on.";
  if (/stopped part way|restarted|cut off/i.test(e)) return "Stopped part way; the next run carries on.";
  if (/cancel/i.test(e)) return "Cancelled.";
  if (/token|auth|invalid_grant|unauthor/i.test(e)) return "Gmail access expired. Connect Gmail again.";
  return e.length > 70 ? `${e.slice(0, 67)}…` : e;
}

/**
 * What Lookly read from the mailbox, what it set aside, and whether it can honestly say it read
 * everything. Lives in Settings: a summary line, the key figures, and three tabs that show 15 rows at a
 * time, so it never runs to pages of mail.
 */
export function AuditPanel({ state, onChange }: { state: AppState | null; onChange: () => void }) {
  const { data: a, reload } = useData<Audit>("/api/audit");
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<"runs" | "failed" | "excluded">("runs");
  const [more, setMore] = useState(false);

  const verify = async () => {
    setBusy(true);
    try {
      const r = await verifyAll((t) => t.more && toast(`${t.scanned} emails checked so far…`));
      toast(r.scanned ? `${r.scanned} missed emails read · ${r.added} new applications · ${r.updated} updates · ${r.pending} for you to check` : "Nothing was missed: every assessment, interview and rejection email in range is already on file.");
      void reload();
      onChange();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };

  const restore = async (id: string) => {
    try {
      await api(`/api/audit/restore/${encodeURIComponent(id)}`, { method: "POST" });
      toast("Moved to the Inbox for you to file");
      void reload();
      onChange();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  const coverage = a ? (a.complete ? `Every email found between ${a.range.from ? fmtDate(a.range.from, full) : "the start of your mailbox"} and ${a.range.to ? fmtDate(a.range.to, full) : "now"} was read.` : a.gaps.join(" ")) : "";

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row between wrap" style={{ gap: 12 }}>
        {a ? (
          <div className={`pill-status ${a.complete ? "good" : "warn"}`} title={coverage}>
            {a.complete ? <CircleCheck /> : <CircleAlert />}
            {a.complete ? "Coverage is complete" : "Coverage is not complete"}
            {a.uncertain > 0 && (
              <button className="link-btn" onClick={() => navigate("/inbox")}>
                {a.uncertain} waiting in the Inbox
              </button>
            )}
          </div>
        ) : (
          <Skel w={220} h={30} r={99} />
        )}
        <button className="btn primary" onClick={verify} disabled={busy || !state?.gmail} title="Searches the whole range again for assessments, interviews and rejections a sync may have missed">
          <ScanSearch className={busy ? "spin" : ""} />
          {busy ? "Checking" : "Run verification pass"}
        </button>
      </div>

      <div className="mini-kpis">
        <Mini label="Emails read" value={a?.retrieved} />
        <Mini label="About an application" value={a?.relevant} />
        <Mini label="Set aside as unrelated" value={a?.excluded} />
        <Mini label="Last complete sync" value={a ? (a.lastGoodSync ? ago(a.lastGoodSync) : "Not yet") : undefined} />
        <Mini label="Last verification" value={a ? (a.verifiedAt ? ago(a.verifiedAt) : "Not yet") : undefined} />
      </div>
      {a && (
        <button className="link-btn faint" style={{ alignSelf: "flex-start", fontSize: 12.5 }} onClick={() => setMore(!more)}>
          {more ? "Fewer figures" : "More figures"} <ChevronDown size={12} style={{ transform: more ? "rotate(180deg)" : undefined }} />
        </button>
      )}
      {a && more && (
        <div className="mini-kpis">
          <Mini label="Waiting for you" value={a.uncertain} />
          <Mini label="AI reader failures" value={a.failures} />
          <Mini label="Applications from email" value={a.applicationsFromEmail} />
          <Mini label="Duplicates merged" value={a.merged} />
          <Mini label="Read by the AI reader" value={a.readByAi} />
        </div>
      )}

      <div>
        <div className="seg" role="tablist" style={{ marginBottom: 10 }}>
          <button className={tab === "runs" ? "on" : ""} onClick={() => setTab("runs")}>
            Runs
          </button>
          <button className={tab === "failed" ? "on" : ""} onClick={() => setTab("failed")}>
            AI failures{a ? ` ${a.failedMail.length}` : ""}
          </button>
          <button className={tab === "excluded" ? "on" : ""} onClick={() => setTab("excluded")}>
            Set aside{a ? ` ${a.excludedMail.length}` : ""}
          </button>
        </div>
        {tab === "runs" && <Runs a={a} />}
        {tab === "failed" && a && <MailList hint="The rules filed these instead. A verification pass reads the unfiled ones again." rows={a.failedMail.map((m) => ({ ...m, note: m.subject || "(not about an application)" }))} />}
        {tab === "excluded" && a && <MailList hint="Only the sender and the reason are kept. Put one back if it was about a job." rows={a.excludedMail.map((m) => ({ ...m, note: m.reason }))} onRestore={restore} />}
      </div>
    </div>
  );
}

function Mini({ label, value }: { label: string; value: number | string | undefined }) {
  return (
    <div className="mini-kpi">
      {value === undefined ? <Skel w={50} h={22} r={8} /> : <div className="mini-kpi-value num">{value}</div>}
      <div className="mini-kpi-label">{label}</div>
    </div>
  );
}

function Runs({ a }: { a: Audit | null }) {
  const [n, setN] = useState(8);
  return (
    <div className="table-wrap boxed">
      <table className="t" style={{ fontSize: 12.5 }}>
        <thead>
          <tr>
            <th>When</th>
            <th>Kind</th>
            <th>Read</th>
            <th>New</th>
            <th>Updated</th>
            <th>For you</th>
            <th>Set aside</th>
          </tr>
        </thead>
        <tbody>
          {!a && <SkelTable rows={4} cols={[150, 80, 40, 40, 40, 40, 40]} />}
          {a?.runs.slice(0, n).map((r) => (
            <tr key={r.id} style={{ cursor: "default" }} title={[r.error, (r.passes ?? []).map((p) => `${p.label} ${p.hits}${p.complete ? "" : "+"}`).join(" · ")].filter(Boolean).join("\n\n")}>
              <td>
                {ago(r.started_at)} <span className="faint">· {r.trigger}</span>
                {r.error && <div className="run-error">{shortError(r.error)}</div>}
              </td>
              <td className="muted">{r.mode === "verify" ? "Verification" : "Sync"}</td>
              <td className="num">{r.scanned}</td>
              <td className="num">{r.added}</td>
              <td className="num">{r.updated}</td>
              <td className="num">{r.pending}</td>
              <td className="num">{r.ignored ?? 0}</td>
            </tr>
          ))}
          {a && !a.runs.length && (
            <tr style={{ cursor: "default" }}>
              <td colSpan={7} className="faint">
                No run yet. Connect Gmail and sync.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {a && a.runs.length > n && (
        <button className="show-more" onClick={() => setN(n + 15)}>
          Show {Math.min(15, a.runs.length - n)} more of {a.runs.length - n}
        </button>
      )}
    </div>
  );
}

function MailList({ hint, rows, onRestore }: { hint: string; rows: { gmail_id: string; sender: string; sender_name: string; received_at: string; note: string }[]; onRestore?: (id: string) => void }) {
  const [n, setN] = useState(PAGE);
  const [q, setQ] = useState("");
  const shown = q.trim() ? rows.filter((m) => `${m.sender_name} ${m.sender} ${m.note}`.toLowerCase().includes(q.toLowerCase())) : rows;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="row between wrap" style={{ gap: 8 }}>
        <span className="faint" style={{ fontSize: 12.5 }}>
          {hint}
        </span>
        {rows.length > PAGE && (
          <div className="search">
            <Search />
            <input className="input" placeholder="Search sender or reason" value={q} onChange={(e) => (setQ(e.target.value), setN(PAGE))} />
          </div>
        )}
      </div>
      <div className="table-wrap boxed">
        <table className="t" style={{ fontSize: 12.5 }}>
          <tbody>
            {shown.slice(0, n).map((m) => (
              <tr key={m.gmail_id} style={{ cursor: "default" }} className="hover-actions">
                <td>
                  {m.sender_name || m.sender} <span className="faint">{m.sender_name ? m.sender : ""}</span>
                </td>
                <td className="num muted">{fmtDate(m.received_at, full)}</td>
                <td className="muted">{m.note}</td>
                <td>
                  <span className="row actions" style={{ justifyContent: "flex-end", gap: 6 }}>
                    <a className="btn sm ghost" href={`https://mail.google.com/mail/u/0/#all/${m.gmail_id}`} target="_blank" rel="noreferrer noopener" aria-label="Open in Gmail">
                      <ExternalLink />
                    </a>
                    {onRestore && (
                      <button className="btn sm" onClick={() => onRestore(m.gmail_id)}>
                        <Undo2 /> It was about a job
                      </button>
                    )}
                  </span>
                </td>
              </tr>
            ))}
            {!shown.length && (
              <tr style={{ cursor: "default" }}>
                <td colSpan={4} className="faint">
                  None.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {shown.length > n && (
          <button className="show-more" onClick={() => setN(n + PAGE)}>
            Show {Math.min(PAGE, shown.length - n)} more of {shown.length - n}
          </button>
        )}
      </div>
    </div>
  );
}
