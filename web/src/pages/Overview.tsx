import { ArrowRight, Inbox, Mail, RefreshCw } from "lucide-react";
import { useData, type AppState, type Stats } from "../api";
import { ago, EVENT, fmtDate, Monogram, navigate, STAGE_COLOR, STAGE_LABEL, STATUS, STATUS_ORDER, WeeklyBars } from "../ui";

export function Overview({ state, onSync, syncing }: { state: AppState | null; onSync: () => void; syncing: boolean }) {
  const { data: s } = useData<Stats>("/api/stats");
  const hour = new Date().getHours();
  const hello = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="page-title">{hello}</div>
          <div className="page-sub">{new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })} · {s ? `${s.active} applications in motion` : "Loading"}</div>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={() => navigate("/applications?new=1")}>
            Add application
          </button>
          <button className="btn primary" onClick={onSync} disabled={syncing || !state?.gmail}>
            <RefreshCw className={syncing ? "spin" : ""} />
            {syncing ? "Reading Gmail" : "Sync Gmail"}
          </button>
        </div>
      </div>

      {state && !state.gmail && (
        <div className="banner info" style={{ marginBottom: 14 }}>
          <Mail />
          <div className="grow">
            <b>Connect Gmail to keep this up to date.</b> Lookly reads the sender, subject and preview of job emails once a day and files applications, rejections and invitations for you.
          </div>
          <button className="btn sm" onClick={() => navigate("/settings")}>
            Set up
          </button>
        </div>
      )}
      {s && s.pendingInbox > 0 && (
        <div className="banner warn" style={{ marginBottom: 14 }}>
          <Inbox />
          <div className="grow">
            <b>{s.pendingInbox} email{s.pendingInbox === 1 ? "" : "s"} need{s.pendingInbox === 1 ? "s" : ""} you.</b> Lookly was not sure which application {s.pendingInbox === 1 ? "it belongs" : "they belong"} to, or what {s.pendingInbox === 1 ? "it says" : "they say"}.
          </div>
          <button className="btn sm" onClick={() => navigate("/inbox")}>
            Review
          </button>
        </div>
      )}

      <div className="grid g-kpi">
        <Kpi label="Applications" value={s?.total} foot={s ? `${s.undated} without a known send date` : ""} />
        <Kpi label="In motion" value={s?.active} foot="Applied, assessment, interview" />
        <Kpi label="Heard back" value={s ? `${Math.round(s.responseRate * 100)}%` : undefined} foot="Any reply beyond a receipt" />
        <Kpi label="Reached interview" value={s?.funnel.find((f) => f.stage === "interview")?.n} foot={s ? `${s.funnel.find((f) => f.stage === "assessment")?.n ?? 0} reached an assessment` : ""} />
        <Kpi label="Offers" value={s?.funnel.find((f) => f.stage === "offer")?.n} foot={s ? `${s.byStatus.rejected} rejections so far` : ""} />
      </div>

      <div className="grid g-2-1" style={{ marginTop: 14 }}>
        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">Applications sent per week</div>
              <div className="card-sub">By send date; applications without one are left out</div>
            </div>
          </div>
          <div className="card-body">{s ? <WeeklyBars data={s.weekly} /> : <div style={{ height: 180 }} />}</div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">Pipeline</div>
              <div className="card-sub">How far applications got</div>
            </div>
          </div>
          <div className="card-body">
            {s?.funnel.map((f, i) => {
              const prev = i ? s.funnel[i - 1]!.n : 0;
              const pct = s.total ? (f.n / s.total) * 100 : 0;
              return (
                <div key={f.stage}>
                  {i > 0 && <div className="funnel-conv">{prev ? `${f.n && f.n / prev < 0.1 ? ((f.n / prev) * 100).toFixed(1) : Math.round((f.n / prev) * 100)}% moved on` : "None to move on"}</div>}
                  <div className="funnel-row" style={{ ["--c" as string]: STAGE_COLOR[f.stage] }}>
                    <span className="muted">{STAGE_LABEL[f.stage]}</span>
                    <div className="funnel-bar" title={`${f.n} of ${s.total}`}>
                      <span style={{ width: `${pct}%` }} />
                    </div>
                    <span className="funnel-n num">{f.n}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="grid g-1-1" style={{ marginTop: 14 }}>
        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">Where everything stands</div>
              <div className="card-sub">Current status of every application</div>
            </div>
          </div>
          <div className="card-body">
            {s && s.total > 0 && (
              <>
                <div className="stackbar" role="img" aria-label="Applications by status">
                  {STATUS_ORDER.filter((k) => s.byStatus[k]).map((k) => (
                    <span key={k} title={`${STATUS[k].label}: ${s.byStatus[k]}`} style={{ flex: s.byStatus[k], ["--c" as string]: STATUS[k].color }} />
                  ))}
                </div>
                <div className="legend">
                  {STATUS_ORDER.filter((k) => s.byStatus[k]).map((k) => (
                    <button key={k} className="row" style={{ border: 0, background: "none", cursor: "pointer", textAlign: "left", ["--c" as string]: STATUS[k].color }} onClick={() => navigate(`/applications?status=${k}`)}>
                      <i />
                      {STATUS[k].label}
                      <span className="num">{s.byStatus[k]}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">Latest activity</div>
              <div className="card-sub">{state?.settings.lastGoodSync ? `Last read from Gmail ${ago(state.settings.lastGoodSync)}` : "From email, imports and your notes"}</div>
            </div>
            <button className="btn sm ghost" onClick={() => navigate("/applications")}>
              All <ArrowRight />
            </button>
          </div>
          <div className="card-body feed">
            {s?.recent.length === 0 && <div className="faint">Nothing yet.</div>}
            {s?.recent.slice(0, 7).map((e, i) => {
              const ev = EVENT[e.kind] ?? EVENT.mail!;
              return (
                <div key={i} className="feed-item" onClick={() => navigate(`/applications?open=${e.application_id}`)}>
                  <Monogram name={e.company} />
                  <div style={{ minWidth: 0 }}>
                    <div className="row" style={{ gap: 6 }}>
                      <span className="feed-co" style={{ fontWeight: 550 }}>
                        {e.company}
                      </span>
                      <span className="tag" style={{ color: ev.color }}>
                        <ev.icon />
                        {ev.label}
                      </span>
                    </div>
                    <div className="faint" style={{ fontSize: 12.5, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {e.role}
                    </div>
                  </div>
                  <span className="faint num" style={{ fontSize: 12 }}>
                    {fmtDate(e.at)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function Kpi({ label, value, foot }: { label: string; value: number | string | undefined; foot?: string }) {
  return (
    <div className="card kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value num">{value ?? "–"}</div>
      {foot && <div className="kpi-foot">{foot}</div>}
    </div>
  );
}
