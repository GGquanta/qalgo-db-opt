import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Cpu, Database, Diagram, Filter, Layer, Server } from "reicon-react";
import { Proportion } from "./marks";
import { Dial, dialQueries, dialShouldDraw } from "./stage/Dial";
import { SequencePlayer } from "./stage/JoinTree";
import { bucketName, duration, methodName, times } from "./format";
import type { LiveRun, QueryRow, Snapshot } from "./types";

function ringSpec(host: Snapshot["host"]): string {
  const parallel = host.parallel === "关闭" ? "OFF" : host.parallel;
  return `${host.engine}   ·   shared buffers ${host.shared_buffers}   ·   work mem ${host.work_mem}   ·   parallel ${parallel}   ·   ${host.reads} reads   ·   ${host.steps} steps   ·   seed ${host.seed}`;
}

function useLeaders(ref: { current: HTMLElement | null }) {
  const [leaders, setLeaders] = useState<{ w: number; h: number; paths: string[] } | null>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const draw = () => {
      const box = root.getBoundingClientRect();
      if (box.width < 8 || window.innerWidth < 1024) {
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
  return (
    <div className={enter ? "instrument enter" : "instrument"}>
      <p className="rule-line">{snapshot.rule}</p>
      <section className="instrument-stage" ref={stageRef}>
        <i className="reg tl" />
        <i className="reg tr" />
        <i className="reg bl" />
        <i className="reg br" />
        {leaders && (
          <svg className="leaders" viewBox={`0 0 ${leaders.w} ${leaders.h}`} preserveAspectRatio="none">
            {leaders.paths.map((path) => (
              <path key={path} d={path} fill="none" stroke="currentColor" strokeWidth="1" />
            ))}
          </svg>
        )}
        <div className="side">
          <div className="read-anchor high">
            <button className="read" type="button" onClick={() => onOpen("result")}>
              <span className="kicker">中位数</span>
              <b>
                {times(job.median_speedup)}
                <small>×</small>
              </b>
            </button>
            <p className="caption">单条速度比的中点。总时间比不是它。</p>
          </div>
          <div className="read-anchor low">
            <button className="read" type="button" onClick={() => onOpen("stats/JOB")}>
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
            <button className="read" type="button" onClick={() => onOpen("stats/CEB")}>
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
            <button className="read" type="button" onClick={() => onOpen("query/JOB/q7")}>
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
      <section className="strip">
        {snapshot.frozen_six.map((row) => (
          <button
            key={row.query}
            type="button"
            className={row.label === "goo" ? "goo" : ""}
            onClick={() => onOpen(`query/JOB/${row.query}`)}
          >
            <div className="kicker">
              {row.query} · {hitName(row.method, row.label)}
            </div>
            <strong>{times(row.speedup, 3)}</strong>
            <em>
              {duration(row.default_ms)} → {duration(row.exec_ms)}
            </em>
            <Proportion ratio={row.default_ms > 0 ? row.exec_ms / row.default_ms : 0} />
          </button>
        ))}
      </section>
      {live && live.rows.length > 0 && (
        <section className="plate live">
          <div className="kicker">本机</div>
          <div className="table-wrap" style={{ maxHeight: 320, marginTop: 12 }}>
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
                    <td>{row.exec_ms == null ? "—" : duration(row.exec_ms)}</td>
                    <td>{row.speedup == null ? "—" : times(row.speedup)}</td>
                    <td>{row.hint_ok == null ? "—" : row.hint_ok ? "生效" : "未生效"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

export function Literature({ snapshot }: { snapshot: Snapshot }) {
  return (
    <div>
      <div className="section-head">
        <div>
          <h2>文献</h2>
          <p className="rule-line">{snapshot.rule}</p>
        </div>
      </div>
      <div className="papers">
        {snapshot.literature.map((paper) => (
          <article className="plate paper" key={paper.id}>
            <div className="kicker">
              <BookMark />
              {paper.scope} · {paper.year}
            </div>
            <h3>
              <a href={paper.href}>{paper.title}</a>
            </h3>
            <div className="meta">
              {paper.authors} · {paper.venue}
            </div>
            <p>{paper.claim}</p>
          </article>
        ))}
      </div>
    </div>
  );
}

function BookMark() {
  return <Layer size={14} weight="Outline" />;
}

export function DataSets({ snapshot }: { snapshot: Snapshot }) {
  const icons = [Database, Server, Diagram];
  return (
    <div>
      <div className="section-head">
        <h2>数据</h2>
      </div>
      <div className="grid three">
        {snapshot.datasets.map((item, index) => {
          const Icon = icons[index] ?? Database;
          return (
            <article className="plate" key={item.id}>
              <div className="kicker">
                <Icon size={14} weight="Outline" />
                {item.id}
              </div>
              <h3 style={{ margin: "12px 0 4px", fontWeight: 520 }}>{item.title}</h3>
              <div className="figure" style={{ fontSize: 36 }}>
                {item.count}
              </div>
              <p className="caption">{item.body}</p>
              <p className="caption">{item.source}</p>
            </article>
          );
        })}
      </div>
    </div>
  );
}

const STEPS = [
  ["统计", "基数与选择率进入代价模型。变量不随 IMDb 行数增长。"],
  ["QUBO", "左深、保持连通的连接顺序写成伊辛问题。"],
  ["采样", "SimCIM、bSB、dSB。读数 64，步数 80，种子 0。"],
  ["写回", "pg_hint_plan 的 Leading。扫描和连接算法仍由 PostgreSQL 决定。"],
  ["验收", "提示必须出现在计划里，结果签名与默认一致，才进入缓存。"],
];

export function Method({ snapshot }: { snapshot: Snapshot }) {
  return (
    <div>
      <div className="section-head">
        <h2>方法</h2>
        <span className="caption">{snapshot.host.sampler}</span>
      </div>
      <div className="flow">
        {STEPS.map(([title, body], index) => (
          <article className="step" key={title}>
            <div className="kicker">
              <Cpu size={14} weight="Outline" />
              0{index + 1}
            </div>
            <strong>{title}</strong>
            <p>{body}</p>
          </article>
        ))}
      </div>
    </div>
  );
}

export function Paths({ snapshot }: { snapshot: Snapshot }) {
  return (
    <div>
      <div className="section-head">
        <div>
          <h2>路径</h2>
          <p className="rule-line">{snapshot.rule}</p>
        </div>
      </div>
      <div className="paths">
        {snapshot.pathways.map((path) => (
          <article className="path" key={path.id}>
            <div className="id">{path.id}</div>
            <div>
              <header>
                <h3>{path.title}</h3>
                <span className="status">{path.status}</span>
              </header>
              <p>{path.text}</p>
              {path.rows && path.rows.length > 0 && (
                <div className="table-wrap" style={{ maxHeight: 280, marginTop: 10 }}>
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
                          <td>{row.default_ms == null ? "—" : duration(row.default_ms)}</td>
                          <td>{row.exec_ms == null ? "—" : duration(row.exec_ms)}</td>
                          <td>{row.speedup == null ? "—" : times(row.speedup, 3)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

type SortKey = "query" | "n" | "default_ms" | "routed_ms" | "speedup";

function SortButton({
  label,
  active,
  dir,
  onClick,
}: {
  label: string;
  active: boolean;
  dir: 1 | -1;
  onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick}>
      {label}
      {active && <i className={dir > 0 ? "up" : "down"} />}
    </button>
  );
}

export function Results({
  snapshot,
  onOpen,
}: {
  snapshot: Snapshot;
  onOpen: (benchmark: "JOB" | "CEB", id: string) => void;
}) {
  const [which, setWhich] = useState<"JOB" | "CEB">("JOB");
  const [only, setOnly] = useState<"all" | "participating">("all");
  const [filter, setFilter] = useState<"all" | QueryRow["bucket"]>("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "speedup", dir: -1 });
  const [binFocus, setBinFocus] = useState<string | null>(null);
  const workload = which === "JOB" ? snapshot.job : snapshot.ceb;
  const bins = only === "all" ? workload.bins_all : workload.bins_participating;
  const maxBin = Math.max(...bins.map((bin) => bin.count), 1);
  const rows = useMemo(() => {
    const visible = workload.queries.filter((row) => filter === "all" || row.bucket === filter);
    const sorted = [...visible].sort((a, b) => {
      const dir = sort.dir;
      if (sort.key === "query") return dir * a.query.localeCompare(b.query, "en", { numeric: true });
      const left = a[sort.key] ?? 0;
      const right = b[sort.key] ?? 0;
      return dir * ((left as number) - (right as number));
    });
    return sorted;
  }, [workload, filter, sort]);

  function toggleSort(key: SortKey) {
    setSort((current) => (current.key === key ? { key, dir: current.dir === 1 ? -1 : 1 } : { key, dir: key === "query" ? 1 : -1 }));
  }

  return (
    <div className="grid">
      <div className="section-head">
        <div>
          <h2>结果</h2>
          <p className="rule-line">{snapshot.rule}</p>
        </div>
        <div className="toggles">
          <button type="button" aria-pressed={which === "JOB"} onClick={() => setWhich("JOB")}>
            JOB
          </button>
          <button type="button" aria-pressed={which === "CEB"} onClick={() => setWhich("CEB")}>
            CEB
          </button>
        </div>
      </div>
      <section className="grid two">
        <article className="plate">
          <div className="kicker">
            <Filter size={14} weight="Outline" />
            速度比分布
          </div>
          <div className="toggles" style={{ marginTop: 12, width: "fit-content" }}>
            <button type="button" aria-pressed={only === "all"} onClick={() => setOnly("all")}>
              全部
            </button>
            <button type="button" aria-pressed={only === "participating"} onClick={() => setOnly("participating")}>
              参与
            </button>
          </div>
          <div className="hist" style={{ marginTop: 16 }}>
            {bins.map((bin) => (
              <button
                key={bin.label}
                type="button"
                className="hist-col"
                aria-pressed={binFocus === bin.label}
                onClick={() => setBinFocus((current) => (current === bin.label ? null : bin.label))}
              >
                <span className="hist-plot">
                  <i style={{ height: `${Math.max(2, (bin.count / maxBin) * 96)}px` }} />
                </span>
                <span className="hist-label">{bin.label}</span>
                <span className="num">{bin.count}</span>
              </button>
            ))}
          </div>
        </article>
        <article className="plate">
          <div className="kicker">省下的时间</div>
          <div className="bars" style={{ marginTop: 16 }}>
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
        </article>
      </section>
      <section>
        <div className="filters">
          {(
            [
              ["all", "全部"],
              ["faster", "更快"],
              ["slower", "更慢"],
              ["short", "短查询"],
              ["out", "未参与"],
            ] as const
          ).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>
              {label}
            </button>
          ))}
        </div>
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
              {rows.map((row) => (
                <tr key={row.query} className={row.bucket} onClick={() => onOpen(which, row.query)}>
                  <td>{row.query}</td>
                  <td>{row.n ?? "—"}</td>
                  <td>{duration(row.default_ms)}</td>
                  <td>{duration(row.routed_ms)}</td>
                  <td>{methodName(row.method)}</td>
                  <td className="ratio">{times(row.speedup)}</td>
                  <td>{bucketName(row.bucket)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export function Boundary({ snapshot }: { snapshot: Snapshot }) {
  const index = snapshot.index;
  const sqlite = snapshot.sqlite;
  const corr = snapshot.correlation;
  const job = snapshot.job;
  const ceb = snapshot.ceb;
  return (
    <div className="outlook">
      <div className="section-head">
        <div>
          <h2>边界</h2>
          <p className="rule-line">{snapshot.rule}</p>
        </div>
      </div>
      <p className="outlook-lead">
        总时间比还要继续离开 1，中位数也要跟着离开 1。这一版把起点留在 JOB {times(job.speedup)}× 与 CEB {times(ceb.speedup)}×。冻结六条的中位数 {times(snapshot.frozen_six_median, 3)}×，说明顺序本身可以更快。后面四段，是要加长的技术。
      </p>
      <ol className="horizon">
        <li>
          <span>01</span>
          <div>
            <h3>参与面</h3>
            <p>
              JOB {job.counts.participating}/{job.catalog_size} 进入路由，CEB {ceb.counts.participating}/{ceb.catalog_size}。总时间比由这一面拉动。提示未生效和慢于 80% 的查询还留在默认计划上。把这些顺序稳定写进去，中位数才会离开 1。
            </p>
          </div>
        </li>
        <li>
          <span>02</span>
          <div>
            <h3>代价里的相关</h3>
            <p>
              同一张真值矩阵上，动态规划写回 {times(corr.dp_true, 3)}×，SimCIM {times(corr.simcim_true, 3)}×，去掉相关后动态规划是 {times(corr.control_dp, 3)}×。现在的 C_out 用独立选择率。下一步把过滤列相关放进矩阵，让采样去解动态规划已经看见的那些顺序。
            </p>
          </div>
        </li>
        <li>
          <span>03</span>
          <div>
            <h3>索引成为一块变量</h3>
            <div className="pair">
              {index.indexes.map((name) => (
                <span key={name}>{name}</span>
              ))}
            </div>
            <p>
              {index.same_indexes ? "这一对与贪心相同。" : "索引集合与贪心不同。"}
              相对动态规划 {(index.gap_s * 1000).toFixed(3)} 毫秒，求解 {(index.solver_s * 1000).toFixed(1)} 毫秒。连接顺序站住以后，二级索引可以单独成块，不再只是同一次求解的附带结果。
            </p>
          </div>
        </li>
        <li>
          <span>04</span>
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
