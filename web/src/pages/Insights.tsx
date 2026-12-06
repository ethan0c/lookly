import { useState } from "react";
import { ArrowRight } from "../icons";
import { useData, type Stats } from "../api";
import { Bars, MonthlyPairs, navigate, pct, Skel, SkelBars, SkelColumns, STAGE_COLOR, STAGE_LABEL, STATUS, STATUS_ORDER, TYPE_LABEL, WeeklyBars } from "../ui";

type Filters = { from: string; to: string; company: string; type: string; cycle: string };
const NONE: Filters = { from: "", to: "", company: "", type: "", cycle: "" };

/**
 * Every application in figures and charts, filterable. Reached from Today; kept off it so Today stays
 * about today.
 */
export function InsightsPage() {
  const [f, setF] = useState<Filters>(NONE);
  const [more, setMore] = useState(false);
  const query = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const { data: s, loading } = useData<Stats>(`/api/stats${query ? `?${query}` : ""}`);
  const filtered = !!query;
  const set = (k: keyof Filters, v: string) => setF((x) => ({ ...x, [k]: v }));
  const m = s?.metrics;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <button className="link-arrow back" onClick={() => navigate("/")}>
            <ArrowRight style={{ transform: "rotate(180deg)" }} /> Today
          </button>
          <div className="page-title">Insights</div>
          <div className="page-sub">How your applications are going, across every one of them.</div>
        </div>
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
        <Kpi label="Applications" value={s?.total} foot={s ? `${s.companies} companies` : ""} />
        <Kpi label="Heard back" value={s ? pct(s.responseRate) : undefined} foot="Any reply beyond a receipt" />
        <Kpi label="Assessments" value={m?.assessmentInvites} foot={m ? `${pct(m.assessmentRate)} of applications` : ""} />
        <Kpi label="Interviews" value={m?.interviewInvites} foot={m ? `${pct(m.interviewRate)} of applications` : ""} />
        <Kpi label="Offers" value={m?.offers} foot={m ? `${pct(m.offerRate)} of applications` : ""} />
      </div>
      {more && (
        <div className="grid g-kpi" style={{ marginTop: 16 }}>
          <Kpi label="Outstanding" value={m?.outstanding} foot={m ? `${m.quiet} quiet for 45 days or more` : ""} />
          <Kpi label="Final rounds" value={m?.finalRounds} foot={m ? `${pct(m.postInterviewRejectionRate)} rejected after an interview` : ""} />
          <Kpi label="Interview to offer" value={m ? pct(m.interviewToOffer) : undefined} foot="Of those that reached an interview" />
          <Kpi label="Confirmed rejections" value={m?.rejections} foot="Silence is not counted" />
          <Kpi label="Average response" value={m ? (m.avgResponseDays === null ? "–" : `${Math.round(m.avgResponseDays)}d`) : undefined} foot="From applying to the first real reply" />
        </div>
      )}
      <button className="link-btn faint" style={{ marginTop: 10, fontSize: 12.5 }} onClick={() => setMore(!more)}>
        {more ? "Fewer figures" : "More figures"}
      </button>

      <div className="grid g-2-1" style={{ marginTop: 16 }}>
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

      <div className="grid g-1-1" style={{ marginTop: 16 }}>
        <Panel title="Applications and rejections by month" sub="By send date and by the date of the rejection email">
          {s ? <MonthlyPairs data={s.monthly} /> : <SkelColumns n={12} h={200} />}
        </Panel>
        <Panel title="Applications by company" sub="The companies you applied to most">
          {s ? <Bars rows={s.byCompany} onPick={(name) => set("company", name)} /> : <SkelBars n={6} />}
        </Panel>
      </div>

        <div className="card" style={{ marginTop: 16 }}>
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
    </div>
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
