import { ArrowRight, Inbox, Mail } from "../icons";
import { useData, type AppState, type Application, type Stats } from "../api";
import { Glance, TodayHero, useToday } from "./Today";
import {
  ago,
  EVENT,
  Skel,
  SkelRows,
  fmtDate,
  Monogram,
  navigate,
  pct,
} from "../ui";

export function Overview({
  state,
  onSync,
  syncing,
  reload,
}: {
  state: AppState | null;
  onSync: () => void;
  syncing: boolean;
  reload: () => void;
}) {
  const { data: s } = useData<Stats>("/api/stats");
  const m = s?.metrics;
  const apps = useData<Application[]>("/api/applications");
  const t = useToday(apps.data);

  return (
    <>
      <TodayHero
        t={t}
        onSync={onSync}
        syncing={syncing}
        canSync={!!state?.gmail}
      />
      <div className="page today">
        <Glance
          t={t}
          notes={
            <div className="today-notes">
              {state && !state.gmail && (
                <div className="banner info" style={{ marginBottom: 16 }}>
                  <Mail />
                  <div className="grow">
                    <b>Connect Gmail to rebuild your application history.</b>{" "}
                    Lookly searches your mailbox for job emails and files
                    applications, assessments, interviews, rejections and offers
                    for you.
                  </div>
                  <button
                    className="btn sm"
                    onClick={() => navigate("/settings")}
                  >
                    Set up
                  </button>
                </div>
              )}
              {s && s.pendingInbox > 0 && (
                <div className="banner warn" style={{ marginBottom: 16 }}>
                  <Inbox />
                  <div className="grow">
                    <b>
                      {s.pendingInbox} email{s.pendingInbox === 1 ? "" : "s"}{" "}
                      need{s.pendingInbox === 1 ? "s" : ""} you.
                    </b>{" "}
                    Lookly was not sure which application{" "}
                    {s.pendingInbox === 1 ? "it belongs" : "they belong"} to, or
                    what {s.pendingInbox === 1 ? "it says" : "they say"}.
                  </div>
                  <button className="btn sm" onClick={() => navigate("/inbox")}>
                    Review
                  </button>
                </div>
              )}
            </div>
          }
          left={
            <div className="card">
              <div className="card-head">
                <div>
                  <div className="card-title">Latest activity</div>
                  <div className="card-sub">
                    {state?.settings.lastGoodSync
                      ? `Last read from Gmail ${ago(state.settings.lastGoodSync)}`
                      : "From email, imports and your notes"}
                  </div>
                </div>
                <button
                  className="btn sm ghost"
                  onClick={() => navigate("/applications")}
                >
                  All <ArrowRight />
                </button>
              </div>
              <div className="card-body feed">
                {!s && (
                  <SkelRows
                    n={5}
                    logo={32}
                    chip={false}
                    className="skel-row feed-skel"
                  />
                )}
                {s?.recent.length === 0 && (
                  <div className="faint">Nothing yet.</div>
                )}
                {s?.recent.slice(0, 7).map((e, i) => {
                  const ev = EVENT[e.kind] ?? EVENT.mail!;
                  return (
                    <div
                      key={i}
                      className="feed-item"
                      onClick={() =>
                        navigate(`/applications?open=${e.application_id}`)
                      }
                    >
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
                        <div
                          className="faint"
                          style={{
                            fontSize: 12.5,
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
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
          }
          right={
            <div className="card soft insight-teaser">
              <div className="card-head">
                <div>
                  <div className="card-title">Insights</div>
                  <div className="card-sub">Across every application</div>
                </div>
              </div>
              <div className="card-body stack" style={{ gap: 14 }}>
                <Stat
                  label="Heard back"
                  value={s ? pct(s.responseRate) : undefined}
                />
                <Stat
                  label="Interview rate"
                  value={m ? pct(m.interviewRate) : undefined}
                />
                <Stat
                  label="Average response"
                  value={
                    m
                      ? m.avgResponseDays === null
                        ? "–"
                        : `${Math.round(m.avgResponseDays)} days`
                      : undefined
                  }
                />
                <button className="btn" onClick={() => navigate("/insights")}>
                  See all insights <ArrowRight />
                </button>
              </div>
            </div>
          }
        />
      </div>
    </>
  );
}

function Stat({ label, value }: { label: string; value: string | undefined }) {
  return (
    <div className="row between" style={{ alignItems: "baseline" }}>
      <span className="muted">{label}</span>
      {value === undefined ? (
        <Skel w={50} h={20} />
      ) : (
        <span className="teaser-value num">{value}</span>
      )}
    </div>
  );
}
