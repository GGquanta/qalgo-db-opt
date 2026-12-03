import { useMemo, useState } from "react";
import { Cpu, Database, Diagram, Filter, Layer, Server } from "reicon-react";
import { SequencePlayer } from "./stage/JoinTree";
import { bucketName, duration, methodName, times } from "./format";
import type { LiveRun, QueryRow, Snapshot, Workload } from "./types";

function Stack({ workload }: { workload: Workload }) {
  const parts = [
    ["faster", workload.counts.faster, "更快"],
    ["slower", workload.counts.slower, "放宽后变慢"],
    ["short", workload.counts.short, "低于 10 毫秒"],
    ["out", workload.counts.out, "未参与"],
  ] as const;
  const total = workload.measured || 1;
  return (
    <>
      <div className="stack" aria-hidden="true">
        {parts.map(([key, count]) => (
          <span key={key} className={key} style={{ width: `${(count / total) * 100}%` }} />
        ))}
      </div>
      <div className="legend">
        {parts.map(([key, count, label]) => (
          <span key={key}>
            <i className={key} />
            {label} {count}
          </span>
        ))}
      </div>
    </>
  );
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
  return (
    <div className="grid">
      <section className="grid metrics">
        <button className="plate" type="button" onClick={() => onOpen("stats/JOB")}>
          <div className="kicker">JOB · 总时间</div>
          <div className="figure">
            {times(job.speedup)}
            <small>×</small>
          </div>
          <p className="caption">
            {duration(job.default_ms)} → {duration(job.routed_ms)}，少 {duration(job.saved_ms)}。
            {job.counts.participating}/{job.catalog_size} 条参与。
          </p>
        </button>
        <button className="plate" type="button" onClick={() => onOpen("stats/CEB")}>
          <div className="kicker">CEB · 总时间</div>
          <div className="figure">
            {times(ceb.speedup)}
            <small>×</small>
          </div>
          <p className="caption">
            可比较 {ceb.measured} 条。去掉 q80 后是 {times(snapshot.ceb_without_q80)}×。
          </p>
        </button>
        <button className="plate" type="button" onClick={() => onOpen("result")}>
          <div className="kicker">中位数</div>
          <div className="figure">
            {times(job.median_speedup)}
            <small>×</small>
          </div>
          <p className="caption">JOB 与 CEB 的单条速度比中位数都停在 1。总时间比不是每条查询的中位数。</p>
        </button>
        <button className="plate" type="button" onClick={() => onOpen("query/JOB/q7")}>
          <div className="kicker">冻结六条</div>
          <div className="figure">
            {times(snapshot.frozen_six_median, 3)}
            <small>×</small>
          </div>
          <p className="caption">{snapshot.frozen_six_note}</p>
        </button>
      </section>
      <section className="grid split">
        <article className="plate">
          <div className="kicker">JOB 构成</div>
          <Stack workload={job} />
        </article>
        <article className="plate">
          <div className="kicker">CEB 构成</div>
          <Stack workload={ceb} />
        </article>
      </section>
      <section className="plate">
        <div className="kicker">一半线</div>
        <div className="table-wrap" style={{ maxHeight: "none", marginTop: 12 }}>
          <table>
            <thead>
              <tr>
                <th>查询</th>
                <th>归属</th>
                <th>方法</th>
                <th>默认</th>
                <th>命中</th>
                <th>倍数</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.frozen_six.map((row) => (
                <tr key={row.query} onClick={() => onOpen(`query/JOB/${row.query}`)}>
                  <td>{row.query}</td>
                  <td>{row.label === "goo" ? "贪心" : "QAIA"}</td>
                  <td>{methodName(row.method)}</td>
                  <td>{duration(row.default_ms)}</td>
                  <td>{duration(row.exec_ms)}</td>
                  <td>{times(row.speedup, 3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
        <h2>文献</h2>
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
        <h2>路径</h2>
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
  const workload = which === "JOB" ? snapshot.job : snapshot.ceb;
  const bins = only === "all" ? workload.bins_all : workload.bins_participating;
  const maxBin = Math.max(...bins.map((bin) => bin.count), 1);
  const maxSaved = Math.max(...workload.waterfall.map((item) => Math.abs(item.saved_ms)), 1);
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
        <h2>结果</h2>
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
          <div className="bars" style={{ marginTop: 16 }}>
            {bins.map((bin) => (
              <div className="bar-row" key={bin.label}>
                <span>{bin.label}</span>
                <div className="track">
                  <i style={{ width: `${(bin.count / maxBin) * 100}%` }} />
                </div>
                <span className="num">{bin.count}</span>
              </div>
            ))}
          </div>
        </article>
        <article className="plate">
          <div className="kicker">省下的时间</div>
          <div className="bars" style={{ marginTop: 16 }}>
            {workload.waterfall.map((item) => (
              <div className="bar-row" key={item.query}>
                <span>{item.query}</span>
                <div className="track">
                  <i style={{ width: `${(Math.max(item.saved_ms, 0) / maxSaved) * 100}%` }} />
                </div>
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
                  <button type="button" onClick={() => toggleSort("query")}>
                    查询
                  </button>
                </th>
                <th>
                  <button type="button" onClick={() => toggleSort("n")}>
                    关系
                  </button>
                </th>
                <th>
                  <button type="button" onClick={() => toggleSort("default_ms")}>
                    默认
                  </button>
                </th>
                <th>
                  <button type="button" onClick={() => toggleSort("routed_ms")}>
                    路由
                  </button>
                </th>
                <th>方法</th>
                <th>
                  <button type="button" onClick={() => toggleSort("speedup")}>
                    倍数
                  </button>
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
  return (
    <div className="grid">
      <div className="section-head">
        <h2>边界</h2>
      </div>
      <section className="grid two">
        <article className="plate">
          <div className="kicker">总体 2 倍</div>
          <div className="figure fail">
            未达到
          </div>
          <p className="caption">
            JOB 总时间 {times(snapshot.job.speedup)}×，CEB {times(snapshot.ceb.speedup)}×。中位数 1.00×。
            2 倍只出现在一部分单条查询上。
          </p>
        </article>
        <article className="plate">
          <div className="kicker">QDBO 论文</div>
          <div className="figure">
            49.36<small>×</small>
          </div>
          <p className="caption">CEB 上的论文最高倍数来自 D-Wave 采样。本记录的 CEB 总时间是 {times(snapshot.ceb.speedup)}×。两套数字不能并成一个结论。量子退火真机没有测。</p>
        </article>
      </section>
      <section className="grid three">
        <article className="plate">
          <div className="kicker">过滤列相关</div>
          <div className="mini">
            <div>
              <b className="fail">{times(corr.simcim_true, 3)}</b>
              <span>SimCIM</span>
            </div>
            <div>
              <b className="hold">{times(corr.dp_true, 3)}</b>
              <span>动态规划</span>
            </div>
            <div>
              <b>{times(corr.control_dp, 3)}</b>
              <span>去相关</span>
            </div>
          </div>
          <p className="caption">同一张真值矩阵上，动态规划写回 5.35 倍，SimCIM 是 0.995 倍。这一档未通过。</p>
        </article>
        <article className="plate">
          <div className="kicker">索引选择</div>
          <div className="mini">
            <div>
              <b>{duration(index.empty_ms)}</b>
              <span>无二级索引</span>
            </div>
            <div>
              <b>{duration(index.qaia_ms)}</b>
              <span>QAIA / 贪心</span>
            </div>
            <div>
              <b>{duration(index.dp_ms)}</b>
              <span>动态规划</span>
            </div>
          </div>
          <div className="pair">
            {index.indexes.map((name) => (
              <span key={name}>{name}</span>
            ))}
          </div>
          <p className="caption">
            {index.same_indexes ? "QAIA 与贪心选出同一对索引。" : "索引集合不同。"}
            相对动态规划快 {(index.gap_s * 1000).toFixed(3)} 毫秒，求解 {(index.solver_s * 1000).toFixed(1)} 毫秒。没有额外效果。
          </p>
        </article>
        <article className="plate">
          <div className="kicker">SQLite 六表</div>
          <div className="mini">
            <div>
              <b>{duration(sqlite.default_ms)}</b>
              <span>默认</span>
            </div>
            <div>
              <b className="hold">{duration(sqlite.qaia_ms)}</b>
              <span>执行</span>
            </div>
            <div>
              <b>{duration(sqlite.e2e_ms)}</b>
              <span>含求解</span>
            </div>
          </div>
          <p className="caption">
            执行 {times(sqlite.speedup)}×，顺序 {sqlite.order}。求解 {duration(sqlite.solver_ms)}，端到端并不更快。
          </p>
          <SequencePlayer names={sqlite.order.split(",")} />
        </article>
      </section>
    </div>
  );
}
