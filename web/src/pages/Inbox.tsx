import { useState } from "react";
import { Check, CheckCheck, ExternalLink, EyeOff, Sparkles } from "../icons";
import { api, sortInbox, useData, type Application, type InboxItem, type Kind } from "../api";
import { ago, EVENT, Monogram, SkelRows, useToast } from "../ui";
import { domainOf } from "../art";
import { sound } from "../sound";

const KINDS: Kind[] = ["confirmation", "action", "recruiter", "assessment", "assessment_reminder", "assessment_done", "assessment_expired", "interview", "interview_scheduled", "interview_rescheduled", "interview_done", "final_round", "offer", "offer_accepted", "offer_declined", "offer_expired", "rejection", "closed", "withdrawal"];

export function InboxPage({ onChange }: { onChange: () => void }) {
  const { data, reload } = useData<InboxItem[]>("/api/inbox");
  const apps = useData<Application[]>("/api/applications");
  const all = [...(apps.data ?? [])].sort((a, b) => a.company.localeCompare(b.company));
  const done = () => {
    void reload();
    onChange();
  };
  const toast = useToast();
  const [sorting, setSorting] = useState(false);
  const sort = async () => {
    setSorting(true);
    try {
      const r = await sortInbox((t) => t.more && toast(`${t.scanned} emails read so far…`));
      const filed = r.added + r.updated;
      toast(r.scanned ? `${filed} filed · ${r.ignored} not about a job · ${r.pending} still need you${r.failures ? ` · ${r.failures} could not be read` : ""}` : "Nothing new to sort: what is left here needs your decision.", r.failures > 0);
      done();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setSorting(false);
    }
  };
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="page-title">Inbox</div>
          <div className="page-sub">Emails the sync could not file on its own, and readings it was not sure of. Lookly never guesses: you decide, once.</div>
        </div>
        <div className="page-actions">
          <button className="btn primary" disabled={sorting || !data?.length} onClick={sort} title="Reads each waiting email again and files the ones it is sure of. Anything unclear stays here.">
            <Sparkles className={sorting ? "spin" : ""} />
            {sorting ? "Sorting" : "Sort automatically"}
          </button>
        </div>
      </div>
      <div className="card">
        {!data && <SkelRows n={5} logo={36} className="skel-row inbox-skel" />}
        {data && data.length === 0 && (
          <div className="empty">
            <CheckCheck />
            <h3>All caught up</h3>
            <div>Every job email Lookly read is filed. New ones appear here after the next sync.</div>
          </div>
        )}
        {data?.map((m) => <MailRow key={m.gmail_id} m={m} all={all} onDone={done} />)}
      </div>
    </div>
  );
}

function MailRow({ m, all, onDone }: { m: InboxItem; all: Application[]; onDone: () => void }) {
  const toast = useToast();
  const [kind, setKind] = useState<Kind>(m.kind ?? "confirmation");
  const [target, setTarget] = useState<string>(m.application_id ? String(m.application_id) : m.candidates.length === 1 ? String(m.candidates[0]!.id) : m.candidates.length ? "" : "new");
  const [company, setCompany] = useState(m.company ?? "");
  const [role, setRole] = useState(m.role ?? "");
  const [busy, setBusy] = useState(false);

  const settle = async (body: unknown) => {
    setBusy(true);
    try {
      await api(`/api/inbox/${encodeURIComponent(m.gmail_id)}`, { method: "POST", body });
      sound.done();
      toast("Filed");
      onDone();
    } catch (e) {
      toast((e as Error).message, true);
      setBusy(false);
    }
  };

  const file = () => (target === "new" ? settle({ action: "create", kind, company, role }) : settle({ action: "place", kind, applicationId: Number(target) }));

  return (
    <div className="mail">
      <div style={{ minWidth: 0 }}>
        <div className="mail-from">
          <Monogram name={m.company || m.sender_name || m.sender} domain={domainOf(m.sender)} size={36} />
          <span>
            <b style={{ color: "var(--text)", fontWeight: 500 }}>{m.sender_name || m.sender}</b> · {m.sender}
          </span>
          <span className="faint" style={{ marginLeft: "auto" }}>
            {ago(m.received_at)}
          </span>
        </div>
        <div className="mail-subject">{m.subject || "(no subject)"}</div>
        <div className="mail-snippet">{m.snippet}</div>
        {m.evidence && <div className="mail-snippet">The AI reader's evidence: “{m.evidence}”</div>}
        <div className="mail-why row wrap">
          <span className="tag warn">Not filed: {m.reason}</span>
          {m.ai === 1 && typeof m.confidence === "number" && <span className="tag">AI reading, {Math.round(m.confidence * 100)}% sure</span>}
          {m.ai === -1 && <span className="tag bad">The AI reader failed on this one</span>}
          <a className="btn sm ghost" href={`https://mail.google.com/mail/u/0/#all/${m.gmail_id}`} target="_blank" rel="noreferrer noopener">
            Open in Gmail <ExternalLink />
          </a>
        </div>
      </div>

      <div className="mail-form">
        <div className="field">
          <span className="label">What it says</span>
          <select className="select" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {EVENT[k]?.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <span className="label">Which application</span>
          <select className="select" value={target} onChange={(e) => setTarget(e.target.value)}>
            {target === "" && <option value="">Choose which one…</option>}
            {m.candidates.length > 0 && (
              <optgroup label="Likely">
                {m.candidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.company} · {c.role}
                  </option>
                ))}
              </optgroup>
            )}
            <option value="new">A new application…</option>
            <optgroup label="All applications">
              {all
                .filter((a) => !m.candidates.some((c) => c.id === a.id))
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.company} · {a.role}
                  </option>
                ))}
            </optgroup>
          </select>
        </div>
        {target === "new" && (
          <div className="row">
            <input className="input" placeholder="Company" value={company} onChange={(e) => setCompany(e.target.value)} />
            <input className="input" placeholder="Role" value={role} onChange={(e) => setRole(e.target.value)} />
          </div>
        )}
        <div className="row" style={{ marginTop: 2 }}>
          <button className="btn primary" style={{ flex: 1 }} disabled={busy || target === "" || (target === "new" && (!company.trim() || !role.trim()))} onClick={file}>
            <Check /> File it
          </button>
          <button className="btn" disabled={busy} onClick={() => settle({ action: "ignore" })}>
            <EyeOff /> Not about a job
          </button>
        </div>
      </div>
    </div>
  );
}
