import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Layer } from "reicon-react";
import { EmptyState, Missing, Panel, Proportion, RuleNote, Segmented, SignalStrip } from "./marks";
import { Highlights } from "./highlights";
import { ImagePull } from "./stage/ImagePull";
import { Intro } from "./stage/Intro";
import { DatasetsEntry } from "./datasets";
import { Dial, dialQueries, dialShouldDraw } from "./stage/Dial";
import { SequencePlayer } from "./stage/JoinTree";
import { useUndo } from "./shell/undo";
import { bucketName, duration, methodName, times } from "./format";
import type { LiveRun, QueryRow, Snapshot } from "./types";

function ringSpec(host: Snapshot["host"]): string {
  const parallel = host.parallel === "关闭" ? "OFF" : host.parallel;
  return `${host.engine}   ·   shared buffers ${host.shared_buffers}   ·   work mem ${host.work_mem}   ·   parallel ${parallel}   ·   ${host.reads} reads   ·   ${host.steps} steps   ·   seed ${host.seed}`;
}

const WIDE = 900;

function useLeaders(ref: { current: HTMLElement | null }) {
  const [leaders, setLeaders] = useState<{ w: number; h: number; paths: string[] } | null>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const draw = () => {
      const box = root.getBoundingClientRect();
      if (box.width < WIDE) {
        setLeaders(null);
        return;
      }
      const dial = root.querySelector(".dial");
      if (!dial) return;
      const bounds = dial.getBoundingClientRect();
      const cx = bounds.left + bounds.width / 2 - box.left;
      const cy = bounds.top + bounds.height / 2 - box.top;
      const radius = (bounds.width * 268) / 560;
      const paths: string[] = [];
      root.querySelectorAll(".read-anchor").forEach((node) => {
        const num = node.querySelector("b");
        if (!num) return;
        const nb = num.getBoundingClientRect();
        const right = Boolean(node.closest(".side.right"));
        const y = nb.bottom - box.top;
        const x = (right ? nb.left : nb.right) - box.left;
        const xh = x + (right ? -16 : 16);
        const rimX = cx + (right ? radius : -radius);
        paths.push(`M ${x.toFixed(1)} ${y.toFixed(1)} H ${xh.toFixed(1)} L ${rimX.toFixed(1)} ${cy.toFixed(1)}`);
      });
      setLeaders({ w: box.width, h: box.height, paths });
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(root);
    window.addEventListener("resize", draw);
    root.addEventListener("animationend", draw);
    const fonts = document.fonts?.ready?.then(draw);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", draw);
      root.removeEventListener("animationend", draw);
      void fonts;
    };
  }, [ref]);
  return leaders;
}

function hitName(method: string, label: string): string {
  if (label === "goo") return "贪心";
  const name = methodName(method);
  if (method.includes("PRED")) return `${name} · 谓词`;
  return name;
}

export function Overview({
  snapshot,
  live,
  onOpen,
}: {
  snapshot: Snapshot;
  live: LiveRun | null;
  onOpen: (hash: string) => void;
}) {
  const job = snapshot.job;
  const ceb = snapshot.ceb;
  const stageRef = useRef<HTMLElement>(null);
  const [draw] = useState(dialShouldDraw);
  const [enter] = useState(() => sessionStorage.getItem("qaia-dial-drawn") !== "1");
  useEffect(() => {
    if (!draw && enter) sessionStorage.setItem("qaia-dial-drawn", "1");
  }, [draw, enter]);
  const leaders = useLeaders(stageRef);
  const queries = dialQueries(job.queries);
  const strip = [...queries].map((item) => ({ id: item.id, speedup: item.speedup }));

  const biggest = job.waterfall[0];
  const regress = job.queries.filter((row) => row.bucket === "slower").sort((a, b) => a.speedup - b.speedup)[0];
  const q80 = ceb.queries.find((row) => row.query === "q80");

  return (
    <div className={enter ? "instrument enter" : "instrument"}>
      <Intro onOpen={onOpen} />
      <Panel
        title="JOB 速度比信号带"
        desc="每个字符是一条 JOB 查询，从 q1 排到 q113。字符越密越快，▾ 表示比默认慢。点一个字符打开那条查询。"
        className="strip-panel"
        actions={
          <span className="legend" aria-hidden="true">
            <i className="cell bad">▾</i>更慢 <i className="cell flat">·</i>持平 <i className="cell mid">+</i>快 <i className="cell peak">@</i>很快
          </span>
        }
      >
        <SignalStrip rows={strip} onOpen={(id) => onOpen(`query/JOB/${id}`)} />
      </Panel>
      <section className="instrument-stage panel" ref={stageRef}>
        {leaders && (
          <svg className="leaders" viewBox={`0 0 ${leaders.w} ${leaders.h}`} preserveAspectRatio="none">
            {leaders.paths.map((path) => (
              <path key={path} d={path} fill="none" stroke="currentColor" strokeWidth="1" />
            ))}
          </svg>
        )}
        <div className="side">
          <div className="read-anchor high">
            <button className="read" type="button" onClick={() => onOpen("result")} title="每条查询速度比排序后的中间那条。去结果看分布。">
              <span className="kicker">中位数</span>
              <b>
                {times(job.median_speedup)}
                <small>×</small>
              </b>
            </button>
            <p className="caption">单条速度比的中点。总时间比不是它。</p>
          </div>
          <div className="read-anchor low">
            <button className="read" type="button" onClick={() => onOpen("stats/JOB")} title="默认执行时间之和减去路由后执行时间之和。去统计看逐条贡献。">
              <span className="kicker">少掉的时间</span>
              <b>{duration(job.saved_ms)}</b>
            </button>
            <p className="caption">
              {duration(job.default_ms)} 收到 {duration(job.routed_ms)}。
            </p>
          </div>
        </div>
        <div className="dial-slot">
          <Dial queries={queries} spec={ringSpec(snapshot.host)} draw={draw} onOpen={(id) => onOpen(`query/JOB/${id}`)} />
          <span className="core">
            <span className="kicker">JOB · 总时间</span>
            <span className="figure">
              {times(job.speedup)}
              <small>×</small>
            </span>
            <span className="sub">
              {job.counts.participating} / {job.catalog_size} 进入路由
            </span>
          </span>
        </div>
        <div className="side right">
          <div className="read-anchor high">
            <button className="read" type="button" onClick={() => onOpen("stats/CEB")} title="CEB 默认时间之和 ÷ 路由后时间之和。">
              <span className="kicker">CEB · 总时间</span>
              <b>
                {times(ceb.speedup)}
                <small>×</small>
              </b>
            </button>
            <p className="caption">
              {ceb.counts.participating} / {ceb.catalog_size} 进入路由。去掉 q80 为 {times(snapshot.ceb_without_q80)}×。
            </p>
          </div>
          <div className="read-anchor low">
            <button className="read" type="button" onClick={() => onOpen("query/JOB/q7")} title="冻结的六条查询，速度比的中位数。">
              <span className="kicker">冻结六条</span>
              <b>
                {times(snapshot.frozen_six_median, 3)}
                <small>×</small>
              </b>
            </button>
            <p className="caption">q7 记在贪心名下。</p>
          </div>
        </div>
      </section>
      <ImagePull />
      <Highlights snapshot={snapshot} onOpen={onOpen} />
      <DatasetsEntry snapshot={snapshot} onOpen={onOpen} />
      <Panel title="冻结六条" desc="这六条的顺序在这次实验里固定下来。每格是速度比，下面是默认和执行时间，细条是执行占默认的比例。" bodyClass="flush">
        <div className="strip">
          {snapshot.frozen_six.map((row) => (
            <button key={row.query} type="button" className={row.label === "goo" ? "goo" : ""} onClick={() => onOpen(`query/JOB/${row.query}`)}>
              <div className="kicker">
                {row.query} · {hitName(row.method, row.label)}
              </div>
              <strong>
                {times(row.speedup, 3)}
                <small>×</small>
              </strong>
              <em>
                {duration(row.default_ms)} → {duration(row.exec_ms)}
              </em>
              <Proportion ratio={row.default_ms > 0 ? row.exec_ms / row.default_ms : 0} />
            </button>
          ))}
        </div>
      </Panel>
      <Panel title="下一步看哪里" desc="由这份快照里的数据推出，不是固定建议。">
        <ul className="next-list">
          {biggest && (
            <li>
              <span className="badge faster">省时最多</span>
              <span>
                {biggest.query} 单条少 {duration(biggest.saved_ms)}，速度比 {times(biggest.speedup)}×。
              </span>
              <button type="button" className="key" onClick={() => onOpen(`flow/JOB/${biggest.query}`)}>
                回放 {biggest.query}
              </button>
            </li>
          )}
          {regress && (
            <li>
              <span className="badge slower">最慢的回退</span>
              <span>
                {regress.query} 比默认慢，速度比 {times(regress.speedup)}×。
              </span>
              <button type="button" className="key" onClick={() => onOpen(`query/JOB/${regress.query}`)}>
                打开 {regress.query}
              </button>
            </li>
          )}
          {q80 && (
            <li>
              <span className="badge short">CEB 的 q80</span>
              <span>
                CEB 总时间比 {times(ceb.speedup)}×，去掉 q80 是 {times(snapshot.ceb_without_q80)}×。
              </span>
              <button type="button" className="key" onClick={() => onOpen("stats/CEB")}>
                去统计看
              </button>
            </li>
          )}
        </ul>
        <RuleNote text={snapshot.rule} />
      </Panel>
      {live && live.rows.length > 0 && (
        <Panel title="本机重跑" desc="这台机器上重跑的读数。绝对毫秒数会随 CPU 变化，和冻结记录是两套读数。" bodyClass="flush">
          <div className="table-wrap flat" style={{ maxHeight: 320 }}>
            <table>
              <thead>
                <tr>
                  <th>集</th>
                  <th>查询</th>
                  <th>方法</th>
                  <th>执行</th>
                  <th>倍数</th>
                  <th>提示</th>
                </tr>
              </thead>
              <tbody>
                {live.rows.map((row) => (
                  <tr key={`${row.benchmark}-${row.query}-${row.method}`}>
                    <td>{row.benchmark}</td>
                    <td>{row.query}</td>
                    <td>{methodName(row.method)}</td>
                    <td>{row.exec_ms == null ? <Missing why="这次重跑没有执行读数" /> : duration(row.exec_ms)}</td>
                    <td>{row.speedup == null ? <Missing why="没有执行读数，算不出倍数" /> : times(row.speedup)}</td>
                    <td>{row.hint_ok == null ? <Missing why="这次重跑没有检查提示" /> : row.hint_ok ? "生效" : "未生效"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}

export function Literature({ snapshot }: { snapshot: Snapshot }) {
  return (
    <div className="reading">
      <div className="section-head">
        <div>
          <h2>文献</h2>
          <RuleNote text={snapshot.rule} />
        </div>
      </div>
      <div className="papers">
        {snapshot.literature.map((paper) => (
          <Panel
            key={paper.id}
            title={<a href={paper.href}>{paper.title}</a>}
            desc={
              <>
                {paper.authors} · {paper.venue}
              </>
            }
            actions={
              <span className="badge">
                <Layer size={12} weight="Outline" />
                {paper.scope} · {paper.year}
              </span>
            }
          >
            <p className="prose">{paper.claim}</p>
          </Panel>
        ))}
      </div>
    </div>
  );
}

export function Paths({ snapshot }: { snapshot: Snapshot }) {
  return (
    <div className="reading">
      <div className="section-head">
        <div>
          <h2>路径</h2>
          <RuleNote text={snapshot.rule} />
        </div>
      </div>
      <div className="paths">
        {snapshot.pathways.map((path) => (
          <Panel
            key={path.id}
            className="path"
            title={
              <>
                <span className="path-id mono">{path.id}</span> {path.title}
              </>
            }
            actions={<span className="badge">{path.status}</span>}
          >
            <p className="prose">{path.text}</p>
            {path.rows && path.rows.length > 0 && (
              <div className="table-wrap flat" style={{ maxHeight: 280, marginTop: 12 }}>
                <table>
                  <thead>
                    <tr>
                      <th>查询</th>
                      <th>方法</th>
                      <th>默认</th>
                      <th>执行</th>
                      <th>倍数</th>
                    </tr>
                  </thead>
                  <tbody>
                    {path.rows.map((row) => (
                      <tr key={`${path.id}-${row.query}-${row.method}`}>
                        <td>{row.query}</td>
                        <td>{methodName(row.method)}</td>
                        <td>{row.default_ms == null ? <Missing /> : duration(row.default_ms)}</td>
                        <td>{row.exec_ms == null ? <Missing /> : duration(row.exec_ms)}</td>
                        <td>{row.speedup == null ? <Missing /> : times(row.speedup, 3)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        ))}
      </div>
    </div>
  );
}

type SortKey = "query" | "n" | "default_ms" | "routed_ms" | "speedup";

function SortButton({ label, active, dir, onClick }: { label: string; active: boolean; dir: 1 | -1; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick}>
      {label}
      {active && <i className={dir > 0 ? "up" : "down"} />}
    </button>
  );
}

const FILTERS = [
  ["all", "全部"],
  ["faster", "更快"],
  ["slower", "更慢"],
  ["short", "短查询"],
  ["out", "未参与"],
] as const;

export function Results({
  snapshot,
  onOpen,
}: {
  snapshot: Snapshot;
  onOpen: (benchmark: "JOB" | "CEB", id: string) => void;
}) {
  const undo = useUndo();
  const [which, setWhichState] = useState<"JOB" | "CEB">("JOB");
  const [only, setOnlyState] = useState<"all" | "participating">("all");
  const [filter, setFilterState] = useState<"all" | QueryRow["bucket"]>("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "speedup", dir: -1 });
  const [binFocus, setBinFocus] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const workload = which === "JOB" ? snapshot.job : snapshot.ceb;
  const bins = only === "all" ? workload.bins_all : workload.bins_participating;
  const maxBin = Math.max(...bins.map((bin) => bin.count), 1);
  const rows = useMemo(() => {
    const visible = workload.queries.filter((row) => filter === "all" || row.bucket === filter);
    return [...visible].sort((a, b) => {
      const dir = sort.dir;
      if (sort.key === "query") return dir * a.query.localeCompare(b.query, "en", { numeric: true });
      const left = a[sort.key] ?? 0;
      const right = b[sort.key] ?? 0;
      return dir * ((left as number) - (right as number));
    });
  }, [workload, filter, sort]);
  const maxSave = Math.max(...workload.queries.map((row) => Math.abs(row.default_ms - row.routed_ms)), 1);

  function setWhich(next: "JOB" | "CEB") {
    const prev = which;
    if (prev === next) return;
    setWhichState(next);
    setExpanded(null);
    undo.push(`已改看 ${next} 结果`, () => setWhichState(prev));
  }
  function setOnly(next: "all" | "participating") {
    const prev = only;
    if (prev === next) return;
    setOnlyState(next);
    undo.push(next === "all" ? "分布改看全部" : "分布改看参与", () => setOnlyState(prev));
  }
  function setFilter(next: "all" | QueryRow["bucket"]) {
    const prev = filter;
    if (prev === next) return;
    setFilterState(next);
    undo.push("已改筛选", () => setFilterState(prev));
  }
  function toggleSort(key: SortKey) {
    setSort((current) => (current.key === key ? { key, dir: current.dir === 1 ? -1 : 1 } : { key, dir: key === "query" ? 1 : -1 }));
  }

  return (
    <div className="grid">
      <div className="section-head">
        <div>
          <h2>结果</h2>
          <RuleNote text={snapshot.rule} />
        </div>
        <Segmented
          label="基准集"
          options={[
            ["JOB", "JOB"],
            ["CEB", "CEB"],
          ]}
          value={which}
          onChange={setWhich}
        />
      </div>
      <section className="grid two">
        <Panel
          title="速度比分布"
          desc="每根竖条是一档速度比，高度是这一档的查询条数。点一根只强调这一档。"
          actions={
            <Segmented
              label="范围"
              options={[
                ["all", "全部"],
                ["participating", "参与"],
              ]}
              value={only}
              onChange={setOnly}
            />
          }
        >
          <div className="hist">
            {bins.map((bin) => (
              <button
                key={bin.label}
                type="button"
                className="hist-col"
                aria-pressed={binFocus === bin.label}
                onClick={() => setBinFocus((current) => (current === bin.label ? null : bin.label))}
                data-dim={binFocus != null && binFocus !== bin.label}
              >
                <span className="hist-plot">
                  <i style={{ height: `${Math.max(2, (bin.count / maxBin) * 96)}px` }} />
                </span>
                <span className="hist-label">{bin.label}</span>
                <span className="num">{bin.count}</span>
              </button>
            ))}
          </div>
        </Panel>
        <Panel title="省下的时间" desc="单条查询省下的毫秒数，细条是路由后占默认的比例。">
          <div className="bars">
            {workload.waterfall.map((item) => (
              <div className="bar-row" key={item.query}>
                <span>{item.query}</span>
                <Proportion ratio={item.default_ms > 0 ? item.routed_ms / item.default_ms : 0} />
                <span className="num">{duration(item.saved_ms)}</span>
              </div>
            ))}
          </div>
          <p className="caption" style={{ marginTop: 12 }}>
            严格更快时总时间 {times(workload.strict_speedup)}×，少 {duration(workload.strict_saved_ms)}。
          </p>
        </Panel>
      </section>
      <section>
        <div className="filters" role="group" aria-label="按类别筛选">
          {FILTERS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>
              {label}
            </button>
          ))}
          <span className="caption filter-count">{rows.length} 条</span>
        </div>
        {rows.length === 0 ? (
          <EmptyState title={`${which} 里没有「${FILTERS.find((item) => item[0] === filter)?.[1]}」的查询。`} detail="换一个类别，或者回到全部。" action="回到全部" onAction={() => setFilter("all")} />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>
                    <SortButton label="查询" active={sort.key === "query"} dir={sort.dir} onClick={() => toggleSort("query")} />
                  </th>
                  <th>
                    <SortButton label="关系" active={sort.key === "n"} dir={sort.dir} onClick={() => toggleSort("n")} />
                  </th>
                  <th>
                    <SortButton label="默认" active={sort.key === "default_ms"} dir={sort.dir} onClick={() => toggleSort("default_ms")} />
                  </th>
                  <th>
                    <SortButton label="路由" active={sort.key === "routed_ms"} dir={sort.dir} onClick={() => toggleSort("routed_ms")} />
                  </th>
                  <th>方法</th>
                  <th>
                    <SortButton label="倍数" active={sort.key === "speedup"} dir={sort.dir} onClick={() => toggleSort("speedup")} />
                  </th>
                  <th>类别</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const open = expanded === row.query;
                  const saved = row.default_ms - row.routed_ms;
                  return (
                    <RowGroup key={row.query}>
                      <tr className={`${row.bucket} clickable${open ? " expanded" : ""}`} onClick={() => setExpanded(open ? null : row.query)}>
                        <td>
                          <button type="button" className="row-btn" aria-expanded={open} onClick={(event) => { event.stopPropagation(); setExpanded(open ? null : row.query); }}>
                            <span className="chev">›</span>
                            {row.query}
                          </button>
                        </td>
                        <td>{row.n ?? <Missing why="这条查询没有记录关系数" />}</td>
                        <td>{duration(row.default_ms)}</td>
                        <td>{duration(row.routed_ms)}</td>
                        <td>{row.method ? methodName(row.method) : <Missing why="这条查询没有走改写，留在默认计划" />}</td>
                        <td className="ratio">{times(row.speedup)}</td>
                        <td>
                          <span className={`badge ${row.bucket}`}>{bucketName(row.bucket)}</span>
                        </td>
                      </tr>
                      {open && (
                        <tr className="detail">
                          <td colSpan={7}>
                            <div className="detail-grid">
                              <span>
                                <b>{duration(Math.abs(saved))}</b>
                                {saved >= 0 ? "省下" : "多花"}
                              </span>
                              <span>
                                <i className="diverge" aria-hidden="true">
                                  <i className={saved < 0 ? "neg" : ""} style={saved >= 0 ? { left: "50%", width: `${(saved / maxSave) * 50}%` } : { right: "50%", width: `${(-saved / maxSave) * 50}%` }} />
                                </i>
                                <br />
                                相对本集最大差额
                              </span>
                              <span>
                                <b>{times(row.speedup, 3)}×</b>速度比
                              </span>
                              <button type="button" className="key primary" onClick={() => onOpen(which, row.query)}>
                                打开 {which} {row.query}
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}
                    </RowGroup>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function RowGroup({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

const HORIZON_TITLES = ["参与面", "代价里的相关", "索引成为一块变量", "求解移出关键路径"];

export function Boundary({ snapshot }: { snapshot: Snapshot }) {
  const index = snapshot.index;
  const sqlite = snapshot.sqlite;
  const corr = snapshot.correlation;
  const job = snapshot.job;
  const ceb = snapshot.ceb;
  return (
    <div className="reading outlook">
      <div className="section-head">
        <div>
          <h2>边界</h2>
          <RuleNote text={snapshot.rule} />
        </div>
      </div>
      <p className="outlook-lead">
        总时间比还要继续离开 1，中位数也要跟着离开 1。这一版把起点留在 JOB {times(job.speedup)}× 与 CEB {times(ceb.speedup)}×。冻结六条的中位数 {times(snapshot.frozen_six_median, 3)}×，说明顺序本身可以更快。后面四段，是要加长的技术。
      </p>
      <ol className="horizon" aria-label={HORIZON_TITLES.join("，")}>
        <li>
          <span className="tick-no mono">01</span>
          <div>
            <h3>参与面</h3>
            <p>
              JOB {job.counts.participating}/{job.catalog_size} 进入路由，CEB {ceb.counts.participating}/{ceb.catalog_size}。总时间比由这一面拉动。提示未生效和慢于 80% 的查询还留在默认计划上。把这些顺序稳定写进去，中位数才会离开 1。
            </p>
          </div>
        </li>
        <li>
          <span className="tick-no mono">02</span>
          <div>
            <h3>代价里的相关</h3>
            <p>
              同一张真值矩阵上，动态规划写回 {times(corr.dp_true, 3)}×，SimCIM {times(corr.simcim_true, 3)}×，去掉相关后动态规划是 {times(corr.control_dp, 3)}×。现在的 C_out 用独立选择率。下一步把过滤列相关放进矩阵，让采样去解动态规划已经看见的那些顺序。
            </p>
          </div>
        </li>
        <li>
          <span className="tick-no mono">03</span>
          <div>
            <h3>索引成为一块变量</h3>
            <div className="pair">
              {index.indexes.map((name) => (
                <span key={name} className="mono">
                  {name}
                </span>
              ))}
            </div>
            <p>
              {index.same_indexes ? "这一对与贪心相同。" : "索引集合与贪心不同。"}
              相对动态规划 {(index.gap_s * 1000).toFixed(3)} 毫秒，求解 {(index.solver_s * 1000).toFixed(1)} 毫秒。连接顺序站住以后，二级索引可以单独成块，不再只是同一次求解的附带结果。
            </p>
          </div>
        </li>
        <li>
          <span className="tick-no mono">04</span>
          <div>
            <h3>求解移出关键路径</h3>
            <p>
              SQLite 六表的执行是 {times(sqlite.speedup)}×，{duration(sqlite.default_ms)} 到 {duration(sqlite.qaia_ms)}，顺序 {sqlite.order}。求解 {duration(sqlite.solver_ms)}，端到端 {duration(sqlite.e2e_ms)}。执行侧已经更快。下一步按查询形状缓存 Leading，同形查询只采样一次。
            </p>
            <SequencePlayer names={sqlite.order.split(",")} />
          </div>
        </li>
      </ol>
      <p className="caption outlook-note">
        采样仍在 {snapshot.host.sampler}，{snapshot.host.reads}×{snapshot.host.steps}，种子 {snapshot.host.seed}。文献里 D-Wave 在 CEB 上出现过 49.36×，那是另一套采样和时间口径。同一套 QUBO 交到退火硬件时单独记，不并进这一版的总时间。
      </p>
    </div>
  );
}
