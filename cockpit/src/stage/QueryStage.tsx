import { useEffect, useMemo, useState } from "react";
import { Filter } from "reicon-react";
import { GATE_LABEL } from "../cout";
import { duration, methodName, times } from "../format";
import type { CatalogFile, CatalogQuery } from "../types";
import { JoinPlayer } from "./JoinTree";
import { replayModel } from "./replay";
import { SqlView } from "./SqlView";

const GATES = ["all", "passed", "slow", "short", "hint", "goo", "signature", "missing"] as const;

export function QueryStage({
  catalog,
  benchmark,
  queryId,
  onPick,
}: {
  catalog: CatalogFile;
  benchmark: "JOB" | "CEB";
  queryId: string;
  onPick: (benchmark: "JOB" | "CEB", id: string) => void;
}) {
  const [gate, setGate] = useState<(typeof GATES)[number]>("all");
  const [wide, setWide] = useState(false);
  const [alias, setAlias] = useState<string | null>(null);
  const pool = catalog.queries.filter((item) => item.benchmark === benchmark);
  const visible = useMemo(() => {
    return catalog.queries
      .filter((item) => item.benchmark === benchmark)
      .filter((item) => gate === "all" || item.gate === gate)
      .filter((item) => !wide || item.aliases.length >= 8)
      .sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
  }, [catalog, benchmark, gate, wide]);
  const query = pool.find((item) => item.id === queryId) ?? visible[0] ?? pool[0];
  useEffect(() => {
    document
      .querySelector<HTMLButtonElement>(".query-list button[aria-current='true']")
      ?.scrollIntoView({ block: "nearest" });
  }, [benchmark, queryId, gate, wide]);
  if (!query) return <div className="state">记录没有读到</div>;
  const model = replayModel(query);
  const activeAlias = alias && query.aliases.includes(alias) ? alias : null;

  return (
    <div className="query-desk">
      <aside className="query-list">
        <div className="toggles">
          <button type="button" aria-pressed={benchmark === "JOB"} onClick={() => onPick("JOB", "q27")}>
            JOB
          </button>
          <button type="button" aria-pressed={benchmark === "CEB"} onClick={() => onPick("CEB", "q1")}>
            CEB
          </button>
        </div>
        <div className="filters">
          {GATES.map((id) => (
            <button key={id} type="button" aria-pressed={gate === id} onClick={() => setGate(id)}>
              {id === "all" ? "全部" : GATE_LABEL[id]}
            </button>
          ))}
          <button type="button" aria-pressed={wide} onClick={() => setWide((value) => !value)}>
            <Filter size={12} weight="Outline" /> ≥8 表
          </button>
        </div>
        <ul>
          {visible.map((item) => (
            <li key={item.id}>
              <button type="button" aria-current={item.id === query.id} onClick={() => onPick(benchmark, item.id)}>
                <b>{item.id}</b>
                <span>{item.aliases.length}</span>
                <span>{GATE_LABEL[item.gate] ?? item.gate}</span>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <section className="query-main">
        <header className="section-head">
          <h2>
            {query.benchmark} {query.id}
          </h2>
          <span className="caption">
            {query.sql_name} · {query.relations.map((item) => item.table).join(" ")}
          </span>
        </header>
        <SqlView sql={query.sql} aliases={query.aliases} active={activeAlias} onAlias={setAlias} />
        <p className="caption">{catalog.cost_model}</p>
      </section>
      <aside className="query-side">
        <JoinPlayer
          names={model.names}
          steps={model.steps}
          operators={model.operators}
          leading={model.leading}
          resetKey={`${query.benchmark}-${query.id}`}
        />
        <MethodTable query={query} />
      </aside>
    </div>
  );
}

function planLabel(name: string): string {
  const base = methodName(name);
  if (name.includes("PRED")) return `${base} · 谓词`;
  if (name.includes("SLACK")) return `${base} · 松弛`;
  return base;
}

function MethodTable({ query }: { query: CatalogQuery }) {
  const rows = query.methods.filter((item) => item.order || item.exec_ms);
  const replay = query.replay;
  const replaySeen = replay?.method ? rows.some((row) => row.name === replay.method) : true;
  return (
    <div className="table-wrap" style={{ maxHeight: 280, marginTop: 12 }}>
      <table>
        <thead>
          <tr>
            <th>方法</th>
            <th>执行</th>
            <th>求解</th>
            <th>倍数</th>
            <th>提示</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>默认</td>
            <td>{query.default_ms == null ? "—" : duration(query.default_ms)}</td>
            <td>—</td>
            <td>1.00</td>
            <td>—</td>
          </tr>
          {replay && !replaySeen && (
            <tr className="faster">
              <td>{replay.method ? planLabel(replay.method) : "回放"}</td>
              <td>{replay.exec_ms == null ? "—" : duration(replay.exec_ms)}</td>
              <td>{replay.solver_ms == null ? "—" : duration(replay.solver_ms)}</td>
              <td>{replay.speedup == null ? "—" : times(replay.speedup, 3)}</td>
              <td>{replay.route === "hit" ? "生效" : "—"}</td>
            </tr>
          )}
          {rows.map((row) => (
            <tr key={row.name} className={row.name === query.played ? "faster" : ""}>
              <td>{planLabel(row.name)}</td>
              <td>{row.exec_ms == null ? "—" : duration(row.exec_ms)}</td>
              <td>{row.solver_ms == null ? "—" : duration(row.solver_ms)}</td>
              <td>{row.speedup == null ? "—" : times(row.speedup)}</td>
              <td>{row.hint_ok == null ? "—" : row.hint_ok ? "生效" : "未生效"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {replay && replay.default_ms != null && query.default_ms != null && Math.abs(replay.default_ms - query.default_ms) > 1 && (
        <p className="caption">
          回放默认 {duration(replay.default_ms)}，参与记录默认 {duration(query.default_ms)}。播放器使用回放顺序。
        </p>
      )}
    </div>
  );
}
