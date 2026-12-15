import { useMemo } from "react";
import { GATE_LABEL } from "../cout";
import { duration, times } from "../format";
import { Metric, Panel, RuleNote, Segmented } from "../marks";
import type { GateCounts, Snapshot } from "../types";

const ORDER = ["missing", "short", "hint", "signature", "goo", "slow", "passed"] as const;

export function Stats({
  snapshot,
  benchmark,
  dropQ80,
  onDropQ80,
  onBenchmark,
}: {
  snapshot: Snapshot;
  benchmark: "JOB" | "CEB";
  dropQ80: boolean;
  onDropQ80: (value: boolean) => void;
  onBenchmark: (benchmark: "JOB" | "CEB") => void;
}) {
  const workload = benchmark === "JOB" ? snapshot.job : snapshot.ceb;
  const dropping = benchmark === "CEB" && dropQ80;
  const rows = useMemo(() => {
    if (dropping) return workload.queries.filter((row) => row.query !== "q80");
    return workload.queries;
  }, [workload, dropping]);
  const defaultMs = rows.reduce((sum, row) => sum + row.default_ms, 0);
  const routedMs = rows.reduce((sum, row) => sum + row.routed_ms, 0);
  const ratio = routedMs > 0 ? defaultMs / routedMs : 0;
  const gates = snapshot.gates?.[benchmark];
  const maxGate = gates ? Math.max(...ORDER.map((key) => gates[key]), 1) : 1;
  const top = [...rows].sort((a, b) => b.default_ms - b.routed_ms - (a.default_ms - a.routed_ms)).slice(0, 20);
  const maxDelta = Math.max(...top.map((row) => Math.abs(row.default_ms - row.routed_ms)), 1);

  return (
    <div className="grid">
      <div className="section-head">
        <div>
          <h2>统计</h2>
          <RuleNote text={snapshot.rule} />
        </div>
        <Segmented
          label="基准集"
          options={[
            ["JOB", "JOB"],
            ["CEB", "CEB"],
          ]}
          value={benchmark}
          onChange={onBenchmark}
        />
      </div>
      <section className="grid two">
        <Panel
          title="总时间比"
          desc="默认执行时间之和，除以按参与规则改写之后的执行时间之和。"
          actions={
            benchmark === "CEB" ? (
              <Segmented
                label="q80"
                options={[
                  ["all", "全部"],
                  ["drop", "去掉 q80"],
                ]}
                value={dropQ80 ? "drop" : "all"}
                onChange={(value) => onDropQ80(value === "drop")}
              />
            ) : undefined
          }
        >
          <p className="fraction">
            <span className="frac">
              <span>{duration(defaultMs)}</span>
              <i />
              <span>{duration(routedMs)}</span>
            </span>
            <span className="eq">=</span>
            <b>
              {times(ratio)}
              <small>×</small>
            </b>
          </p>
          <div className="mini">
            <Metric label="中位数" value={times(workload.median_speedup)} unit="×" tip="单条速度比排序后的中点，和总时间比不是同一个量。" />
            <Metric label="参与路由" value={`${workload.counts.participating}`} unit={`/ ${workload.catalog_size}`} />
            <Metric label="少掉的时间" value={duration(defaultMs - routedMs)} />
          </div>
          {benchmark === "CEB" && <p className="caption" style={{ marginTop: 12 }}>数字会马上重算。再点「全部」就回到原来的比值，也可以按 u 撤销。</p>}
        </Panel>
        <Panel title="分闸" desc="每一道闸挡下或放过了多少条查询。红色是没通过的原因，青绿是通过。">
          {gates ? <Funnel gates={gates} max={maxGate} /> : <p className="caption">分闸计数没有写入这份快照。</p>}
        </Panel>
      </section>
      <Panel title="逐条贡献" desc="省时最多的前 20 条。条向右是省下，向左是多花。" bodyClass="flush">
        <div className="table-wrap flat" style={{ maxHeight: 460 }}>
          <table>
            <thead>
              <tr>
                <th>查询</th>
                <th>默认</th>
                <th>路由</th>
                <th>差额</th>
                <th aria-label="差额条" />
                <th>倍数</th>
              </tr>
            </thead>
            <tbody>
              {top.map((row) => {
                const delta = row.default_ms - row.routed_ms;
                return (
                  <tr key={row.query} className={delta >= 0 ? "faster" : "slower"}>
                    <td>{row.query}</td>
                    <td>{duration(row.default_ms)}</td>
                    <td>{duration(row.routed_ms)}</td>
                    <td>{duration(delta)}</td>
                    <td>
                      <span className="diverge" aria-hidden="true">
                        <i className={delta < 0 ? "neg" : ""} style={delta >= 0 ? { left: "50%", width: `${(delta / maxDelta) * 50}%` } : { right: "50%", width: `${(-delta / maxDelta) * 50}%` }} />
                      </span>
                    </td>
                    <td className="ratio">{times(row.speedup)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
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
            <i className={key === "passed" ? "good" : key === "slow" || key === "hint" ? "slow" : key === "short" ? "quiet" : ""} style={{ width: `${(gates[key] / max) * 100}%` }} />
          </div>
          <span className="num">{gates[key]}</span>
        </div>
      ))}
    </div>
  );
}
