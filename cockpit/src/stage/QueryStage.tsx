import { useEffect, useMemo, useState } from "react";
import { Copy, CopySuccess, Pin, PinOff } from "reicon-react";
import { GATE_LABEL } from "../cout";
import { duration, methodName, times } from "../format";
import { EmptyState, ErrorState, Kbd, Missing, RuleNote, speedTick } from "../marks";
import type { Gate } from "../shell/CommandPalette";
import type { CatalogFile, CatalogQuery } from "../types";
import { JoinPlayer } from "./JoinTree";
import { replayModel } from "./replay";
import { SqlView } from "./SqlView";

const GATES: readonly Gate[] = ["all", "passed", "slow", "short", "hint", "goo", "signature", "missing"];
const TABS = [
  ["replay", "回放"],
  ["methods", "方法"],
  ["hint", "提示"],
] as const;
type Tab = (typeof TABS)[number][0];

export function QueryStage({
  catalog,
  benchmark,
  queryId,
  rule,
  filters,
  onGate,
  onWide,
  onClear,
  pinned,
  onPin,
  copied,
  onCopy,
  onPick,
}: {
  catalog: CatalogFile;
  benchmark: "JOB" | "CEB";
  queryId: string;
  rule: string;
  filters: { gate: Gate; wide: boolean };
  onGate: (gate: Gate) => void;
  onWide: (wide: boolean) => void;
  onClear: () => void;
  pinned: boolean;
  onPin: () => void;
  copied: boolean;
  onCopy: () => void;
  onPick: (benchmark: "JOB" | "CEB", id: string) => void;
}) {
  const { gate, wide } = filters;
  const [showGates, setShowGates] = useState(false);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<Tab>("replay");
  const [alias, setAlias] = useState<string | null>(null);
  const pool = catalog.queries.filter((item) => item.benchmark === benchmark);
  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return catalog.queries
      .filter((item) => item.benchmark === benchmark)
      .filter((item) => gate === "all" || item.gate === gate)
      .filter((item) => !wide || item.aliases.length >= 8)
      .filter((item) => !needle || `${item.id} ${item.tables.join(" ")}`.toLowerCase().includes(needle))
      .sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
  }, [catalog, benchmark, gate, wide, search]);
  const query = pool.find((item) => item.id === queryId) ?? visible[0] ?? pool[0];
  useEffect(() => {
    document.querySelector<HTMLButtonElement>(".query-list button[aria-current='true']")?.scrollIntoView({ block: "nearest" });
  }, [benchmark, queryId, gate, wide]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (document.body.dataset.jump === "open" || document.body.dataset.chord === "1") return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, textarea")) return;
      if (event.key !== "j" && event.key !== "k") return;
      event.preventDefault();
      if (!query) return;
      const index = visible.findIndex((item) => item.id === query.id);
      if (index < 0) return;
      const next = event.key === "j" ? Math.min(visible.length - 1, index + 1) : Math.max(0, index - 1);
      const item = visible[next];
      if (item && item.id !== query.id) onPick(benchmark, item.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, query, benchmark, onPick]);
  if (!query) return <ErrorState title="目录里没有这条查询" detail={`${benchmark} 下找不到 ${queryId}。`} action="回到 q27" onAction={() => onPick("JOB", "q27")} />;
  const model = replayModel(query);
  const activeAlias = alias && query.aliases.includes(alias) ? alias : null;
  const gateName = gate === "all" ? "全部" : GATE_LABEL[gate];
  const inList = visible.some((item) => item.id === query.id);
  const filtered = gate !== "all" || wide;

  return (
    <div className="query-desk">
      <aside className="query-list" aria-label="查询列表">
        <div className="toggles" role="group" aria-label="基准集">
          <button type="button" aria-pressed={benchmark === "JOB"} onClick={() => onPick("JOB", "q27")}>
            JOB
          </button>
          <button type="button" aria-pressed={benchmark === "CEB"} onClick={() => onPick("CEB", "q1")}>
            CEB
          </button>
        </div>
        <input className="field" type="search" placeholder="按编号或表名找" aria-label="按编号或表名找" value={search} onChange={(event) => setSearch(event.target.value)} />
        <button type="button" className="text-link" aria-expanded={showGates} onClick={() => setShowGates((value) => !value)}>
          筛选 · {gateName}
          {wide ? " · 不少于 8 张表" : ""}
        </button>
        {showGates && (
          <div className="gate-row">
            {GATES.map((id) => (
              <button key={id} type="button" aria-pressed={gate === id} onClick={() => onGate(id)}>
                {id === "all" ? "全部" : GATE_LABEL[id]}
              </button>
            ))}
            <button type="button" aria-pressed={wide} onClick={() => onWide(!wide)}>
              不少于 8 张表
            </button>
          </div>
        )}
        <p className="caption list-count">
          {visible.length} 条 · <Kbd>j</Kbd> 下一条 <Kbd>k</Kbd> 上一条
        </p>
        {visible.length === 0 && (
          <EmptyState
            title={search ? `没有匹配「${search}」的查询。` : "这个筛选下没有查询。"}
            detail="筛选和搜索会一起生效。"
            action={search && !filtered ? "清空搜索" : "清除筛选"}
            onAction={() => {
              setSearch("");
              onClear();
            }}
          />
        )}
        {visible.length > 0 && !inList && <p className="caption">当前 {query.id} 不在这个列表里。清除筛选后它会回来。</p>}
        <ul>
          {visible.map((item) => (
            <li key={item.id}>
              <button type="button" aria-current={item.id === query.id} onClick={() => onPick(benchmark, item.id)}>
                <b>{item.id}</b>
                <span title="涉及的关系数">{item.aliases.length}</span>
                <span>{GATE_LABEL[item.gate] ?? item.gate}</span>
                <Tick speed={item.replay?.speedup ?? null} />
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <section className="query-main">
        <header className="section-head">
          <div>
            <h2>
              <span className="mono">
                {query.benchmark} {query.id}
              </span>
            </h2>
            <RuleNote text={rule} />
          </div>
          <div className="panel-actions">
            <button type="button" className="key" aria-pressed={pinned} onClick={onPin} title="钉住到侧栏  p">
              {pinned ? <PinOff size={14} weight="Outline" /> : <Pin size={14} weight="Outline" />}
              {pinned ? "已钉住" : "钉住"}
              <Kbd>p</Kbd>
            </button>
            <button type="button" className={copied ? "key done" : "key"} onClick={onCopy} disabled={!query.leading} title="复制 Leading 提示  c">
              {copied ? <CopySuccess size={14} weight="Outline" /> : <Copy size={14} weight="Outline" />}
              {copied ? "已复制" : "复制提示"}
              <Kbd>c</Kbd>
            </button>
          </div>
        </header>
        <p className="caption rels">
          <span className="mono">{query.sql_name}</span> · {query.relations.map((item) => item.table).join("  ")}
        </p>
        <SqlView sql={query.sql} aliases={query.aliases} active={activeAlias} onAlias={setAlias} />
        <p className="caption">{catalog.cost_model}</p>
      </section>
      <aside className="query-side panel" aria-label="检查器">
        <div className="tabs" role="tablist" aria-label="检查器">
          {TABS.map(([id, label]) => (
            <button key={id} type="button" role="tab" id={`tab-${id}`} aria-selected={tab === id} aria-controls="tab-body" onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
        <div className="panel-body" id="tab-body" role="tabpanel" aria-labelledby={`tab-${tab}`}>
          {tab === "replay" && <JoinPlayer names={model.names} steps={model.steps} operators={model.operators} leading={null} resetKey={`${query.benchmark}-${query.id}`} />}
          {tab === "methods" && <MethodTable query={query} />}
          {tab === "hint" &&
            (query.leading ? (
              <pre className="graphite-block mono">{query.leading}</pre>
            ) : (
              <EmptyState title="这条查询没有提示。" detail="它留在默认计划，记录里没有保存可写回的 Leading。" />
            ))}
        </div>
      </aside>
    </div>
  );
}

function Tick({ speed }: { speed: number | null }) {
  const tick = speedTick(speed);
  if (tick.tone === "none") return <span className="h-tick" />;
  return <span className={`h-tick ${tick.tone}`} style={{ width: tick.width }} />;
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
    <div>
      <div className="table-wrap flat table-short">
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
              <td>{query.default_ms == null ? <Missing /> : duration(query.default_ms)}</td>
              <td>—</td>
              <td>1.00</td>
              <td>—</td>
            </tr>
            {replay && !replaySeen && (
              <tr className="faster">
                <td>{replay.method ? planLabel(replay.method) : "回放"}</td>
                <td>{replay.exec_ms == null ? <Missing /> : duration(replay.exec_ms)}</td>
                <td>{replay.solver_ms == null ? <Missing /> : duration(replay.solver_ms)}</td>
                <td className="ratio">{replay.speedup == null ? <Missing /> : times(replay.speedup, 3)}</td>
                <td>{replay.route === "hit" ? "生效" : "—"}</td>
              </tr>
            )}
            {rows.map((row) => (
              <tr key={row.name} className={row.name === query.played ? "faster" : ""}>
                <td>{planLabel(row.name)}</td>
                <td>{row.exec_ms == null ? <Missing /> : duration(row.exec_ms)}</td>
                <td>{row.solver_ms == null ? <Missing /> : duration(row.solver_ms)}</td>
                <td className="ratio">{row.speedup == null ? <Missing /> : times(row.speedup)}</td>
                <td>{row.hint_ok == null ? <Missing /> : row.hint_ok ? "生效" : "未生效"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {replay && replay.default_ms != null && query.default_ms != null && Math.abs(replay.default_ms - query.default_ms) > 1 && (
        <p className="caption" style={{ marginTop: 8 }}>
          回放默认 {duration(replay.default_ms)}，参与记录默认 {duration(query.default_ms)}。播放器使用回放顺序。
        </p>
      )}
    </div>
  );
}
