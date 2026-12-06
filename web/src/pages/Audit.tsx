import { useState } from "react";
import { CircleAlert, CircleCheck, ExternalLink, ScanSearch, Undo2 } from "../icons";
import { api, useData, verifyAll, type AppState, type Audit } from "../api";
import { ago, fmtDate, navigate, Skel, SkelTable, useToast } from "../ui";

const full = { month: "short", day: "numeric", year: "numeric" } as const;

/** What Lookly read from the mailbox, what it set aside, and whether it can honestly say it read everything. */
export function AuditPage({ state, onChange }: { state: AppState | null; onChange: () => void }) {
  const { data: a, reload } = useData<Audit>("/api/audit");
  const toast = useToast();
  const [busy, setBusy] = useState(false);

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

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="page-title">Email audit</div>
          <div className="page-sub">What was read from your mailbox, what was set aside, and what still needs a look.</div>
        </div>
        <div className="page-actions">
          <button className="btn primary" onClick={verify} disabled={busy || !state?.gmail}>
            <ScanSearch className={busy ? "spin" : ""} />
            {busy ? "Checking" : "Run verification pass"}
          </button>
        </div>
      </div>

      {a && (
        <div className={`banner ${a.complete ? "good" : "warn"}`} style={{ marginBottom: 16 }}>
          {a.complete ? <CircleCheck /> : <CircleAlert />}
          <div className="grow">
            <b>{a.complete ? "Coverage is complete as of the last sync." : "Coverage is not complete."}</b>{" "}
            {a.complete ? `Every search finished and every email found between ${a.range.from ? fmtDate(a.range.from, full) : "the start of your mailbox"} and ${a.range.to ? fmtDate(a.range.to, full) : "now"} was read. Mail that none of the searches match is not covered.` : a.gaps.join(" ")}
          </div>
        </div>
      )}

      <div className="grid g-kpi">
        <Figure label="Emails retrieved" value={a?.retrieved} foot="Unique messages across every search" />
        <Figure label="About an application" value={a?.relevant} foot={a ? `${a.filed} filed on an application` : ""} />
        <Figure label="Excluded as unrelated" value={a?.excluded} foot="Alerts, newsletters, account mail" />
        <Figure label="Waiting for you" value={a?.uncertain} foot="Uncertain readings and unclear matches" />
        <Figure label="Extraction failures" value={a?.failures} foot={a?.ai ? "The rules filed these instead" : "The AI reader is off"} />
      </div>
      <div className="grid g-kpi" style={{ marginTop: 16 }}>
        <Figure label="Applications identified" value={a?.applicationsFromEmail} foot={a ? `${a.applications} on record in all` : ""} />
        <Figure label="Duplicates merged" value={a?.merged} foot="By you, or automatically when identical" />
        <Figure label="Read by the AI reader" value={a?.readByAi} foot={a?.model ?? "Rules only"} />
        <Figure label="Last complete sync" value={a ? (a.lastGoodSync ? ago(a.lastGoodSync) : "Not yet") : undefined} foot={a ? `From ${a.range.from ? fmtDate(a.range.from, full) : "the start of the mailbox"}` : ""} />
        <Figure label="Last verification" value={a ? (a.verifiedAt ? ago(a.verifiedAt) : "Not yet") : undefined} foot="Assessments, interviews, rejections" />
      </div>

      {a && a.uncertain > 0 && (
        <div className="banner info" style={{ marginTop: 16 }}>
          <CircleAlert />
          <div className="grow">
            <b>{a.uncertain} email{a.uncertain === 1 ? "" : "s"} could not be filed with confidence.</b> Each shows Lookly's reading and its evidence; you confirm or correct it.
          </div>
          <button className="btn sm" onClick={() => navigate("/inbox")}>
            Open the Inbox
          </button>
        </div>
      )}

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-head">
          <div>
            <div className="card-title">Runs</div>
            <div className="card-sub">Each run searches the mailbox {a?.passes.length ?? 6} times, once per kind of news, and reads every message once</div>
          </div>
        </div>
        <div className="table-wrap">
          <table className="t" style={{ fontSize: 12.5 }}>
            <thead>
              <tr>
                <th>When</th>
                <th>Kind</th>
                <th>Found</th>
                <th>Read</th>
                <th>New</th>
                <th>Updated</th>
                <th>For you</th>
                <th>Excluded</th>
                <th>Failures</th>
                <th>Searches</th>
              </tr>
            </thead>
            <tbody>
              {!a && <SkelTable rows={5} cols={[90, 60, 40, 40, 40, 40, 40, 40, 40, 40]} />}
              {a?.runs.map((r) => (
                <tr key={r.id} style={{ cursor: "default" }}>
                  <td>
                    {ago(r.started_at)} <span className="faint">· {r.trigger}</span>
                    {r.error && <div style={{ color: "var(--s-rejected)" }}>{r.error}</div>}
                  </td>
                  <td>
                    {r.mode === "verify" ? "Verification" : "Sync"}
                    <span className="faint"> · {r.ai ? "AI reader" : "rules"}</span>
                  </td>
                  <td className="num">{r.found ?? 0}</td>
                  <td className="num">{r.scanned}</td>
                  <td className="num">{r.added}</td>
                  <td className="num">{r.updated}</td>
                  <td className="num">{r.pending}</td>
                  <td className="num">{r.ignored ?? 0}</td>
                  <td className="num">{r.failures ?? 0}</td>
                  <td className="faint">
                    {r.more ? "Stopped early, more to read. " : ""}
                    {(r.passes ?? []).map((p) => `${p.label} ${p.hits}${p.complete ? "" : "+"}`).join(" · ")}
                  </td>
                </tr>
              ))}
              {a && !a.runs.length && (
                <tr style={{ cursor: "default" }}>
                  <td colSpan={10} className="faint">
                    No run yet. Connect Gmail in Settings and sync.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {a && a.failedMail.length > 0 && (
        <MailList title="Emails the AI reader failed on" sub="The rules filed these. A verification pass reads the unfiled ones again." rows={a.failedMail.map((m) => ({ ...m, note: m.subject || "(not about an application)" }))} />
      )}
      {a && <MailList title="Excluded as unrelated" sub="The latest 150. Only the sender and the reason are kept, never the subject or text. Put one back if it was about a job." rows={a.excludedMail.map((m) => ({ ...m, note: m.reason }))} onRestore={restore} />}
    </div>
  );
}

function Figure({ label, value, foot }: { label: string; value: number | string | undefined; foot?: string }) {
  return (
    <div className="card soft kpi">
      {value === undefined ? <Skel w={84} h={40} r={10} style={{ margin: "5px 0 7px" }} /> : <div className="kpi-value num">{value}</div>}
      <div className="kpi-label">{label}</div>
      {value === undefined ? <Skel w="80%" h={10} style={{ marginTop: 10 }} /> : foot && <div className="kpi-foot">{foot}</div>}
    </div>
  );
}

function MailList({ title, sub, rows, onRestore }: { title: string; sub: string; rows: { gmail_id: string; sender: string; sender_name: string; received_at: string; note: string }[]; onRestore?: (id: string) => void }) {
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-head">
        <div>
          <div className="card-title">{title}</div>
          <div className="card-sub">{sub}</div>
        </div>
      </div>
      <div className="table-wrap">
        <table className="t" style={{ fontSize: 12.5 }}>
          <thead>
            <tr>
              <th>From</th>
              <th>Received</th>
              <th>Why</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.gmail_id} style={{ cursor: "default" }}>
                <td>
                  {m.sender_name || m.sender} <span className="faint">{m.sender_name ? m.sender : ""}</span>
                </td>
                <td className="num muted">{fmtDate(m.received_at, full)}</td>
                <td className="muted">{m.note}</td>
                <td>
                  <span className="row" style={{ justifyContent: "flex-end", gap: 6 }}>
                    <a className="btn sm ghost" href={`https://mail.google.com/mail/u/0/#all/${m.gmail_id}`} target="_blank" rel="noreferrer noopener">
                      Open <ExternalLink />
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
            {!rows.length && (
              <tr style={{ cursor: "default" }}>
                <td colSpan={4} className="faint">
                  None.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
