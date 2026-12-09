import { useMemo, useState } from "react";
import { GATE_LABEL } from "../cout";
import { duration, times } from "../format";
import { RuleNote } from "../marks";
import type { GateCounts, Snapshot } from "../types";

const ORDER = ["missing", "short", "hint", "signature", "goo", "slow", "passed"] as const;

export function Stats({
  snapshot,
  benchmark,
  onBenchmark,
}: {
  snapshot: Snapshot;
  benchmark: "JOB" | "CEB";
  onBenchmark: (benchmark: "JOB" | "CEB") => void;
}) {
  const [dropQ80, setDropQ80] = useState(false);
  const workload = benchmark === "JOB" ? snapshot.job : snapshot.ceb;
  const rows = useMemo(() => {
    if (benchmark === "CEB" && dropQ80) return workload.queries.filter((row) => row.query !== "q80");
    return workload.queries;
  }, [workload, benchmark, dropQ80]);
  const defaultMs = rows.reduce((sum, row) => sum + row.default_ms, 0);
  const routedMs = rows.reduce((sum, row) => sum + row.routed_ms, 0);
  const ratio = routedMs > 0 ? defaultMs / routedMs : 0;
  const gates = snapshot.gates?.[benchmark];
  const maxGate = gates ? Math.max(...ORDER.map((key) => gates[key]), 1) : 1;

  return (
    <div className="grid">
      <div className="section-head">
        <div>
          <h2>统计</h2>
          <RuleNote text={snapshot.rule} />
        </div>
        <div className="toggles">
          <button type="button" aria-pressed={benchmark === "JOB"} onClick={() => onBenchmark("JOB")}>
            JOB
          </button>
          <button type="button" aria-pressed={benchmark === "CEB"} onClick={() => onBenchmark("CEB")}>
            CEB
          </button>
        </div>
      </div>
      <section className="grid two">
        <article className="plate">
          <div className="kicker">总时间比</div>
          <p className="fraction">
            <span className="frac">
              <span>{duration(defaultMs)}</span>
              <i />
              <span>{duration(routedMs)}</span>
            </span>
            <span className="eq">=</span>
            <b>{times(ratio)}</b>
          </p>
          <p className="caption">
            分子是默认执行时间之和，分母是按参与规则改写之后的执行时间之和。中位数是 {times(workload.median_speedup)}，和这个比值不是同一个量。
          </p>
          {benchmark === "CEB" && (
            <>
              <div className="toggles" style={{ marginTop: 12, width: "fit-content" }}>
                <button type="button" aria-pressed={!dropQ80} onClick={() => setDropQ80(false)}>
                  全部
                </button>
                <button type="button" aria-pressed={dropQ80} onClick={() => setDropQ80(true)}>
                  去掉 q80
                </button>
              </div>
              <p className="caption">数字会马上重算。再点「全部」就回到原来的比值。</p>
            </>
          )}
        </article>
        <article className="plate">
          <div className="kicker">分闸</div>
          {gates ? <Funnel gates={gates} max={maxGate} /> : <p className="caption">分闸计数没有写入这份快照。</p>}
        </article>
      </section>
      <section className="plate">
        <div className="kicker">逐条贡献</div>
        <div className="table-wrap" style={{ maxHeight: 420, marginTop: 12 }}>
          <table>
            <thead>
              <tr>
                <th>查询</th>
                <th>默认</th>
                <th>路由</th>
                <th>差额</th>
                <th>倍数</th>
              </tr>
            </thead>
            <tbody>
              {[...rows]
                .sort((a, b) => b.default_ms - b.routed_ms - (a.default_ms - a.routed_ms))
                .slice(0, 20)
                .map((row) => (
                  <tr key={row.query}>
                    <td>{row.query}</td>
                    <td>{duration(row.default_ms)}</td>
                    <td>{duration(row.routed_ms)}</td>
                    <td>{duration(row.default_ms - row.routed_ms)}</td>
                    <td>{times(row.speedup)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Funnel({ gates, max }: { gates: GateCounts; max: number }) {
  return (
    <div className="bars funnel">
      {ORDER.map((key) => (
        <div className="bar-row" key={key}>
          <span>{GATE_LABEL[key]}</span>
          <div className="track">
            <i
              className={key === "slow" || key === "hint" ? "slow" : key === "short" ? "quiet" : ""}
              style={{ width: `${(gates[key] / max) * 100}%` }}
            />
          </div>
          <span className="num">{gates[key]}</span>
        </div>
      ))}
    </div>
  );
}
