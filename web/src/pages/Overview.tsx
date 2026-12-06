import { useState } from "react";
import { ArrowRight, Inbox, Mail } from "../icons";
import { useData, type AppState, type Application, type Stats } from "../api";
import { Glance, TodayHero, useToday } from "./Today";
import { ago, Bars, EVENT, Skel, SkelBars, SkelColumns, SkelRows, fmtDate, fmtPay, Monogram, MonthlyPairs, navigate, pct, STAGE_COLOR, STAGE_LABEL, STATUS, STATUS_ORDER, TYPE_LABEL, WeeklyBars } from "../ui";

type Filters = { from: string; to: string; company: string; type: string; cycle: string };
const NONE: Filters = { from: "", to: "", company: "", type: "", cycle: "" };

export function Overview({ state, onSync, syncing, reload }: { state: AppState | null; onSync: () => void; syncing: boolean; reload: () => void }) {
  const [f, setF] = useState<Filters>(NONE);
  const query = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const { data: s, loading } = useData<Stats>(`/api/stats${query ? `?${query}` : ""}`);
  const filtered = !!query;
  const set = (k: keyof Filters, v: string) => setF((x) => ({ ...x, [k]: v }));
  const m = s?.metrics;
  const apps = useData<Application[]>("/api/applications");
  const t = useToday(apps.data);

  return (
    <>
      <TodayHero t={t} onSync={onSync} syncing={syncing} canSync={!!state?.gmail} />
      <div className="page today">
      <Glance t={t} />

      <div className="today-notes">
      {state && !state.gmail && (
        <div className="banner info" style={{ marginBottom: 14 }}>
          <Mail />
          <div className="grow">
            <b>Connect Gmail to rebuild your application history.</b> Lookly searches your mailbox for job emails and files applications, assessments, interviews, rejections and offers for you.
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
      </div>

      <div className="insights-head">
        <h2 className="section-heading">
          Insights
          <span className="second">across every application.</span>
        </h2>
      </div>

      <div className="row wrap" style={{ gap: 8, marginBottom: 16 }}>
        <label className="row faint" style={{ gap: 6, fontSize: 13 }}>
          Applied from
          <input type="date" className="input" style={{ width: 150 }} value={f.from} onChange={(e) => set("from", e.target.value)} aria-label="Applied from" />
        </label>
        <label className="row faint" style={{ gap: 6, fontSize: 13 }}>
          to
          <input type="date" className="input" style={{ width: 150 }} value={f.to} onChange={(e) => set("to", e.target.value)} aria-label="Applied to" />
        </label>
        <select className="select" style={{ width: 170 }} value={f.company} onChange={(e) => set("company", e.target.value)} aria-label="Company">
          <option value="">Every company</option>
          {s?.options.companies.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <select className="select" style={{ width: 150 }} value={f.type} onChange={(e) => set("type", e.target.value)} aria-label="Employment type">
          <option value="">Every type</option>
          {s?.options.types.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABEL[t as keyof typeof TYPE_LABEL] ?? t}
            </option>
          ))}
        </select>
        <select className="select" style={{ width: 150 }} value={f.cycle} onChange={(e) => set("cycle", e.target.value)} aria-label="Recruiting cycle">
          <option value="">Every cycle</option>
          {s?.options.cycles.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        {filtered && (
          <button className="btn sm ghost" onClick={() => setF(NONE)}>
            Clear filters
          </button>
        )}
      </div>

      <div className={loading && s ? "refreshing" : ""} aria-busy={loading}>
      <div className="grid g-kpi">
        <Kpi label="Applications" value={s?.total} foot={s ? `${s.companies} companies · ${s.undated} undated` : ""} />
        <Kpi label="Outstanding" value={m?.outstanding} foot={m ? `${m.quiet} quiet for 45 days or more` : ""} />
        <Kpi label="Assessments" value={m?.assessmentInvites} foot={m ? `${m.assessmentsDone} confirmed completed · ${pct(m.assessmentRate)} of applications` : ""} />
        <Kpi label="Interviews" value={m?.interviewInvites} foot={m ? `${m.interviewsDone} confirmed completed · ${pct(m.interviewRate)} of applications` : ""} />
        <Kpi label="Final rounds" value={m?.finalRounds} foot={m ? `${pct(m.postInterviewRejectionRate)} rejected after an interview` : ""} />
      </div>
      <div className="grid g-kpi" style={{ marginTop: 14 }}>
        <Kpi label="Offers" value={m?.offers} foot={m ? `${pct(m.offerRate)} of applications` : ""} />
        <Kpi label="Interview to offer" value={m ? pct(m.interviewToOffer) : undefined} foot="Of applications that reached an interview" />
        <Kpi label="Confirmed rejections" value={m?.rejections} foot="An email said so; silence is not counted" />
        <Kpi label="Heard back" value={s ? pct(s.responseRate) : undefined} foot="Any reply beyond a receipt" />
        <Kpi label="Average response" value={m ? (m.avgResponseDays === null ? "–" : `${Math.round(m.avgResponseDays)}d`) : undefined} foot="From applying to the first real reply" />
      </div>

      <div className="grid g-2-1" style={{ marginTop: 14 }}>
        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">Applications sent per week</div>
              <div className="card-sub">By send date; applications without one are left out</div>
            </div>
          </div>
          <div className="card-body">{s ? <WeeklyBars data={s.weekly} /> : <SkelColumns />}</div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">Pipeline</div>
              <div className="card-sub">How far applications got</div>
            </div>
          </div>
          <div className="card-body">
            {!s && <SkelBars n={5} />}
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
        <Panel title="Applications and rejections by month" sub="By send date and by the date of the rejection email">
          {s ? <MonthlyPairs data={s.monthly} /> : <SkelColumns n={12} h={200} />}
        </Panel>
        <Panel title="Applications by company" sub="The companies you applied to most">
          {s ? <Bars rows={s.byCompany} onPick={(name) => set("company", name)} /> : <SkelBars n={6} />}
        </Panel>
      </div>

      <div className="grid g-1-1" style={{ marginTop: 14 }}>
        <Panel title="Highest-paying internships applied to" sub="Historical hourly pay. An estimate from the source on file, not an offer to you">
          {!s && <SkelBars n={5} />}
          {s && <Bars rows={s.topPay.internship.map((p) => ({ name: p.company, n: p.amount, sub: `${p.role}${p.source_name ? ` · ${p.source_name}` : ""}` }))} format={(n) => fmtPay({ amount: n, unit: "hour", currency: "USD", year: null, source_url: null, source_name: null, confidence: "" })} />}
        </Panel>
        <Panel title="Highest-paying full-time roles applied to" sub="Historical yearly total. Never ranked against hourly internship pay">
          {!s && <SkelBars n={5} />}
          {s && <Bars rows={s.topPay.full_time.map((p) => ({ name: p.company, n: p.amount, sub: `${p.role}${p.source_name ? ` · ${p.source_name}` : ""}` }))} format={(n) => fmtPay({ amount: n, unit: "year", currency: "USD", year: null, source_url: null, source_name: null, confidence: "" })} />}
          {s && s.topPay.contract.length > 0 && (
            <>
              <div className="section-title" style={{ marginTop: 16 }}>Contract roles, hourly</div>
              <Bars rows={s.topPay.contract.map((p) => ({ name: p.company, n: p.amount, sub: p.role }))} format={(n) => `$${Math.round(n)}/hr`} />
            </>
          )}
        </Panel>
      </div>

      <div className="grid g-1-1" style={{ marginTop: 14 }}>
        <Panel title="Applications by employment type" sub="As the email or the title states it">
          {!s && <SkelBars n={4} />}
          {s && <Bars rows={s.byType.map((t) => ({ name: TYPE_LABEL[t.name as keyof typeof TYPE_LABEL] ?? t.name, n: t.n }))} />}
        </Panel>
        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">Where everything stands</div>
              <div className="card-sub">Current status of every application</div>
            </div>
          </div>
          <div className="card-body">
            {!s && (
              <div className="stack" style={{ gap: 18 }}>
                <Skel h={14} r={99} />
                <div className="row wrap" style={{ gap: 14 }}>
                  {[70, 90, 60, 84, 66].map((w, i) => (
                    <Skel key={i} w={w} h={12} />
                  ))}
                </div>
              </div>
            )}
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

      </div>

      <div className="grid" style={{ marginTop: 14 }}>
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
            {!s && <SkelRows n={5} logo={32} chip={false} className="skel-row feed-skel" />}
            {s?.recent.length === 0 && <div className="faint">Nothing yet.</div>}
            {s?.recent.slice(0, 7).map((e, i) => {
              const ev = EVENT[e.kind] ?? EVENT.mail!;
              return (
                <div key={i} className="feed-item" onClick={() => navigate(`/applications?open=${e.application_id}`)}>
                  <Monogram name={e.company} />
                  <div style={{ minWidth: 0 }}>
                    <div className="row" style={{ gap: 6 }}>
                      <span className="feed-co" style={{ fontWeight: 500 }}>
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
      </div>
    </>
  );
}

function Panel({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <div className="card">
      <div className="card-head">
        <div>
          <div className="card-title">{title}</div>
          <div className="card-sub">{sub}</div>
        </div>
      </div>
      <div className="card-body">{children}</div>
    </div>
  );
}

function Kpi({ label, value, foot }: { label: string; value: number | string | undefined; foot?: string }) {
  return (
    <div className="card soft kpi">
      {value === undefined ? <Skel w={84} h={40} r={10} style={{ margin: "5px 0 7px" }} /> : <div className="kpi-value num">{value}</div>}
      <div className="kpi-label">{label}</div>
      {value === undefined ? <Skel w="80%" h={10} style={{ marginTop: 10 }} /> : foot && <div className="kpi-foot">{foot}</div>}
    </div>
  );
}
