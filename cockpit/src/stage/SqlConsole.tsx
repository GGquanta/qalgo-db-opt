import { useEffect, useMemo, useState } from "react";
import { duration, methodName, times } from "../format";
import { Panel, Segmented } from "../marks";
import type { CatalogFile, CatalogQuery } from "../types";
import { SqlView } from "./SqlView";

interface Statement {
  sql: string;
  ok: boolean;
  elapsed_ms: number;
  command: string;
  row_count: number;
  columns: string[];
  rows: unknown[][];
  truncated: boolean;
  error: string;
}

interface SqlResponse {
  statements: Statement[];
  stopped: boolean;
  error?: string;
}

interface Scheme {
  id: string;
  label: string;
  sql: string;
  leading: string[];
  frozen_ms: number | null;
  route: string;
}

interface PlanRow {
  id: string;
  label: string;
  ok: boolean;
  planning_ms: number | null;
  exec_ms: number | null;
  timed_out: boolean;
  hint_ok: boolean;
  leaves: string[];
  error: string;
  frozen_ms: number | null;
}

const STORE = "qalgo-sql-last";
const MAX_PICKS = 6;

function planLabel(name: string): string {
  const base = methodName(name);
  if (name.includes("PRED")) return `${base} · 谓词`;
  if (name.includes("SLACK")) return `${base} · 松弛`;
  if (name.includes("batch")) return `${base} · 批`;
  return base;
}

function hintLeading(aliases: string[]): string {
  return `/*+\n    Leading (${aliases.join(" ")})\n*/`;
}

function schemeId(name: string, index: number): string {
  const cleaned = name.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 36);
  return cleaned || `plan${index}`;
}

function queryRank(id: string): number {
  const match = /(\d+)/.exec(id);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

function schemesFor(query: CatalogQuery): Scheme[] {
  const schemes: Scheme[] = [
    {
      id: "default",
      label: "默认",
      sql: query.sql,
      leading: [],
      frozen_ms: query.default_ms,
      route: "优化器自己选",
    },
  ];
  const seen = new Set<string>();
  const methods = query.methods.filter((item) => item.order && item.order.length);
  methods.sort((left, right) => {
    const score = (item: (typeof methods)[number]) => Number(item.name === query.played) * 2 + Number(item.participates);
    return score(right) - score(left);
  });
  methods.forEach((method, index) => {
    const order = method.order;
    if (!order) return;
    const key = order.join(",");
    if (seen.has(key)) return;
    const aliases = order.map((slot) => query.aliases[slot]).filter((alias): alias is string => Boolean(alias));
    if (aliases.length !== order.length) return;
    seen.add(key);
    let id = schemeId(method.name, index + 1);
    if (schemes.some((item) => item.id === id)) id = `${id}${index}`.slice(0, 40);
    const playedOrder = (query.order ?? query.replay?.order)?.join(",");
    const routed = method.participates || method.name === query.played || playedOrder === key;
    schemes.push({
      id,
      label: planLabel(method.name).slice(0, 40),
      sql: `${hintLeading(aliases)}\n${query.sql}`,
      leading: aliases,
      frozen_ms: method.exec_ms,
      route: routed ? "参与路由" : "另一条顺序",
    });
  });
  return schemes;
}

function initialPick(schemes: Scheme[]): string[] {
  const picked = ["default"];
  for (const scheme of schemes) {
    if (scheme.route === "参与路由" && !picked.includes(scheme.id)) picked.push(scheme.id);
    if (picked.length >= 4) break;
  }
  if (picked.length === 1) {
    const next = schemes.find((item) => item.id !== "default");
    if (next) picked.push(next.id);
  }
  return picked;
}

function openingQuery(catalog: CatalogFile, benchmark: "JOB" | "CEB", queryId: string): CatalogQuery | null {
  return (
    catalog.queries.find((item) => item.benchmark === benchmark && item.id === queryId) ??
    catalog.queries.find((item) => item.benchmark === "JOB" && item.id === "q91") ??
    catalog.queries.find((item) => item.benchmark === benchmark) ??
    catalog.queries[0] ??
    null
  );
}

function norm(sql: string): string {
  return sql.replace(/\s+/g, " ").trim();
}

function loadLast(): Record<string, number> {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(STORE) || "{}") as Record<string, number>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function remember(sql: string, elapsed: number, store: Record<string, number>): Record<string, number> {
  const next = { ...store, [norm(sql)]: elapsed };
  const keys = Object.keys(next);
  if (keys.length > 40) delete next[keys[0]];
  sessionStorage.setItem(STORE, JSON.stringify(next));
  return next;
}

function cell(value: unknown): string {
  if (value == null) return "∅";
  return String(value);
}

function frozenSpeed(query: CatalogQuery): number | null {
  const played = query.methods.find((item) => item.name === query.played && item.speedup != null);
  return played?.speedup ?? query.replay?.speedup ?? null;
}

export function SqlConsole({
  catalog,
  benchmark,
  queryId,
}: {
  catalog: CatalogFile;
  benchmark: "JOB" | "CEB";
  queryId: string;
}) {
  const opened = openingQuery(catalog, benchmark, queryId);
  const [bench, setBench] = useState<"JOB" | "CEB">(opened?.benchmark ?? benchmark);
  const [activeId, setActiveId] = useState(opened?.id ?? queryId);
  const [filter, setFilter] = useState("");
  const [picked, setPicked] = useState<string[]>(() => (opened ? initialPick(schemesFor(opened)) : ["default"]));
  const [timeoutMs, setTimeoutMs] = useState(120000);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState("");
  const [hints, setHints] = useState<boolean | null>(null);
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [compareError, setCompareError] = useState("");
  const [manualOpen, setManualOpen] = useState(false);
  const [manualDirty, setManualDirty] = useState(false);
  const [databases, setDatabases] = useState<string[]>(["imdb"]);
  const [database, setDatabase] = useState("imdb");
  const [sql, setSql] = useState(opened?.sql ?? "");
  const [mode, setMode] = useState<"single" | "batch">("single");
  const [write, setWrite] = useState(false);
  const [manualTimeout, setManualTimeout] = useState(30000);
  const [manualRunning, setManualRunning] = useState(false);
  const [manualError, setManualError] = useState("");
  const [result, setResult] = useState<SqlResponse | null>(null);
  const [previous, setPrevious] = useState<Record<string, number>>(() => loadLast());
  const [shownPrevious, setShownPrevious] = useState<Record<string, number>>({});

  const query = useMemo(
    () => catalog.queries.find((item) => item.benchmark === bench && item.id === activeId) ?? catalog.queries.find((item) => item.benchmark === bench) ?? null,
    [catalog, bench, activeId],
  );
  const schemes = useMemo(() => (query ? schemesFor(query) : []), [query]);
  const listed = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const rows = catalog.queries
      .filter((item) => item.benchmark === bench)
      .filter((item) => !needle || `${item.id} ${item.sql_name}`.toLowerCase().includes(needle))
      .sort((left, right) => queryRank(left.id) - queryRank(right.id) || left.id.localeCompare(right.id));
    if (query && !rows.some((item) => item.id === query.id)) rows.unshift(query);
    return rows;
  }, [catalog, bench, filter, query]);

  useEffect(() => {
    let stop = false;
    fetch("/api/status", { cache: "no-store" })
      .then((response) => response.json())
      .then((body: { postgres?: { databases?: { name: string }[] } }) => {
        if (stop) return;
        const names = (body.postgres?.databases ?? []).map((item) => item.name);
        if (names.length) {
          setDatabases(names);
          setDatabase((current) => (names.includes(current) ? current : names.includes("imdb") ? "imdb" : names[0]));
        }
      })
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, []);

  function selectQuery(next: CatalogQuery) {
    setBench(next.benchmark);
    setActiveId(next.id);
    setPicked(initialPick(schemesFor(next)));
    setPlans([]);
    setCompareError("");
    setHints(null);
    if (!manualDirty) setSql(next.sql);
  }

  function chooseBench(next: "JOB" | "CEB") {
    const found = catalog.queries.find((item) => item.benchmark === next && item.id === activeId) ?? catalog.queries.find((item) => item.benchmark === next);
    if (found) selectQuery(found);
    else setBench(next);
  }

  function toggle(id: string) {
    setPicked((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id);
      if (current.length >= MAX_PICKS) return current;
      return [...current, id];
    });
  }

  async function runCompare() {
    if (!query) return;
    const chosen = schemes.filter((item) => picked.includes(item.id));
    if (!chosen.length) return;
    setRunning(true);
    setCompareError("");
    setPlans([]);
    setHints(null);
    const acc: PlanRow[] = [];
    try {
      for (let index = 0; index < chosen.length; index += 1) {
        const scheme = chosen[index];
        setProgress(`${scheme.label}（${index + 1}/${chosen.length}）`);
        const response = await fetch("/api/compare", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            database: "imdb",
            timeout_ms: timeoutMs,
            plans: [{ id: scheme.id, label: scheme.label, sql: scheme.sql, leading: scheme.leading }],
          }),
        });
        const body = (await response.json()) as { error?: string; hints?: boolean; plans?: PlanRow[] };
        if (!response.ok) {
          setCompareError(body.error || "对照没有跑成");
          break;
        }
        if (typeof body.hints === "boolean") setHints(body.hints);
        const item = body.plans?.[0];
        if (item) {
          acc.push({ ...item, frozen_ms: scheme.frozen_ms });
          setPlans([...acc]);
        }
      }
    } catch {
      setCompareError("对照接口没有连上");
    } finally {
      setRunning(false);
      setProgress("");
    }
  }

  async function submitManual() {
    setManualRunning(true);
    setManualError("");
    const before = { ...previous };
    try {
      const response = await fetch("/api/sql", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ database, sql, mode, write, timeout_ms: manualTimeout, max_rows: 200 }),
      });
      const body = (await response.json()) as SqlResponse;
      if (!response.ok) {
        setResult(null);
        setManualError(body.error || "语句没有执行");
        return;
      }
      setShownPrevious(before);
      let store = before;
      for (const item of body.statements) {
        if (item.ok) store = remember(item.sql, item.elapsed_ms, store);
      }
      setPrevious(store);
      setResult(body);
    } catch {
      setManualError("SQL 接口没有连上");
    } finally {
      setManualRunning(false);
    }
  }

  const okPlans = plans.filter((item) => item.ok && item.exec_ms != null);
  const defaultExec = plans.find((item) => item.id === "default" && item.ok && item.exec_ms != null)?.exec_ms ?? null;
  const slowest = okPlans.reduce((max, item) => Math.max(max, item.exec_ms as number), 0);
  const fastestMs = okPlans.length ? Math.min(...okPlans.map((item) => item.exec_ms as number)) : null;
  const bestPlan = fastestMs == null ? null : okPlans.find((item) => item.exec_ms === fastestMs) ?? null;
  const bestRatio = bestPlan && defaultExec != null && fastestMs != null && fastestMs > 0 ? defaultExec / fastestMs : null;

  return (
    <div className="grid sqlc">
      <div className="section-head">
        <div>
          <h2>SQL 对照</h2>
          <p className="intent">
            取 JOB / CEB 的原语句，在这台 imdb 上跑真实执行时间。默认计划不加提示，其余方案把记录里的连接顺序写成 <kbd>Leading</kbd>。
          </p>
        </div>
        <Segmented
          label="数据集"
          options={[
            ["JOB", "JOB"],
            ["CEB", "CEB"],
          ]}
          value={bench}
          onChange={chooseBench}
        />
      </div>

      <div className="sqlc-desk">
        <aside className="query-list sqlc-pick" aria-label="查询列表">
          <div className="sqlc-pick-head">
            <input className="field" value={filter} placeholder="筛选编号，如 q91" aria-label="筛选查询" onChange={(event) => setFilter(event.target.value)} />
            <span className="caption mono">
              {listed.length} / {catalog.queries.filter((item) => item.benchmark === bench).length}
            </span>
          </div>
          <ul>
            {listed.map((item) => {
              const speed = frozenSpeed(item);
              const tick = speed == null ? null : speed >= 1;
              return (
                <li key={item.id}>
                  <button type="button" aria-current={item.id === query?.id} onClick={() => selectQuery(item)}>
                    <b>{item.id}</b>
                    <span className="mono">{item.relations.length} 表</span>
                    <span className={`mono sqlc-speed ${tick == null ? "" : tick ? "up" : "down"}`}>{speed == null ? "—" : `${times(speed)}×`}</span>
                  </button>
                </li>
              );
            })}
            {listed.length === 0 && <li className="caption sqlc-none">没有匹配的查询。</li>}
          </ul>
        </aside>

        <div className="sqlc-main">
          <Panel
            title={
              <span className="sqlc-title">
                {query ? (
                  <>
                    <span className="ds-tag">{query.benchmark}</span>
                    {query.id}
                  </>
                ) : (
                  "对照查询方案"
                )}
              </span>
            }
            desc={query ? <><span className="mono">{query.sql_name}</span> · {query.relations.map((item) => item.table).join(" · ")}</> : undefined}
            actions={
              <>
                <label className="sqlc-limit">
                  <span>每条时限</span>
                  <select className="field" value={timeoutMs} onChange={(event) => setTimeoutMs(Number(event.target.value))}>
                    <option value={30000}>30 秒</option>
                    <option value={120000}>120 秒</option>
                  </select>
                </label>
                <button type="button" className="text-action primary" disabled={running || !query || picked.length === 0} onClick={() => void runCompare()}>
                  {running ? "对照中…" : `开始对照 · ${picked.length}`}
                </button>
              </>
            }
          >
            <div className="sqlc-label">
              <span>选择方案</span>
              <span className="caption">最多 {MAX_PICKS} 条，已选 {picked.length}。慢查询会占满时限。</span>
            </div>
            <ul className="scheme-list">
              {schemes.map((scheme) => {
                const on = picked.includes(scheme.id);
                return (
                  <li key={scheme.id}>
                    <button type="button" aria-pressed={on} disabled={running || (!on && picked.length >= MAX_PICKS)} onClick={() => toggle(scheme.id)}>
                      <span className="scheme-check" aria-hidden="true">
                        {on && (
                          <svg viewBox="0 0 12 12" width="10" height="10">
                            <path d="M2 6.5 5 9.5 10 3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        )}
                      </span>
                      <b>{scheme.label}</b>
                      <span className={`badge ${scheme.route === "参与路由" ? "faster" : ""}`}>{scheme.route}</span>
                      <span className="mono scheme-frozen">{scheme.frozen_ms == null ? "冻结无记录" : `冻结 ${duration(scheme.frozen_ms)}`}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {query && (
              <>
                <div className="sqlc-label">
                  <span>原语句</span>
                </div>
                <SqlView sql={query.sql} aliases={query.aliases} active={null} onAlias={() => undefined} />
              </>
            )}
          </Panel>

          {(plans.length > 0 || running || compareError) && (
            <Panel
              title={running ? `正在跑 ${progress}` : "这次的执行时间"}
              desc={
                hints === false
                  ? "这台库没有启用 pg_hint_plan，Leading 不会改写计划。"
                  : "倍数是默认的执行时间除以这条的执行时间。大于 1 表示这次比默认快，条越短越快。"
              }
              actions={running ? <span className="pulse-dot ok" aria-hidden="true" /> : undefined}
              bodyClass={plans.length ? "flush" : ""}
            >
              {compareError && (
                <p className="notice bad" role="alert">
                  {compareError}
                </p>
              )}
              {!running && bestPlan && bestRatio != null && plans.length > 1 && (
                <div className="sqlc-best">
                  <span className="kicker">最快方案</span>
                  <b>{bestPlan.label}</b>
                  <span className={`sqlc-ratio ${bestRatio > 1.02 ? "cmp-faster" : ""}`}>
                    {times(bestRatio)}
                    <small>×</small>
                  </span>
                  <span className="caption mono">
                    {defaultExec != null ? duration(defaultExec) : "—"} → {duration(fastestMs as number)}
                  </span>
                </div>
              )}
              {plans.length > 0 && (
                <div className="table-wrap flat">
                  <table className="table-result">
                    <thead>
                      <tr>
                        <th>方案</th>
                        <th>这次执行</th>
                        <th>规划</th>
                        <th>相对默认</th>
                        <th>冻结</th>
                        <th>提示</th>
                        <th>实际顺序</th>
                      </tr>
                    </thead>
                    <tbody>
                      {plans.map((item) => {
                        const ratio = item.ok && item.exec_ms != null && defaultExec != null && item.exec_ms > 0 ? defaultExec / item.exec_ms : null;
                        const width = item.ok && item.exec_ms != null && slowest > 0 ? Math.max(4, (item.exec_ms / slowest) * 100) : 0;
                        const fastest = plans.length > 1 && item.ok && item.exec_ms != null && item.exec_ms === fastestMs;
                        return (
                          <tr key={item.id} className={fastest ? "best" : ""}>
                            <td>
                              <b>{item.label}</b>
                              {fastest && <span className="badge faster sqlc-crown">最快</span>}
                            </td>
                            <td>
                              <span className="mono">{item.timed_out ? "超过时限" : item.ok && item.exec_ms != null ? duration(item.exec_ms) : item.error || "—"}</span>
                              {width > 0 && (
                                <span className="plan-track" aria-hidden="true">
                                  <i style={{ width: `${width}%` }} />
                                </span>
                              )}
                            </td>
                            <td className="mono">{item.planning_ms == null ? "—" : duration(item.planning_ms)}</td>
                            <td className={`mono ${ratio == null ? "" : ratio > 1.02 ? "cmp-faster" : ratio < 0.98 ? "cmp-slower" : ""}`}>
                              {ratio == null ? "—" : `${times(ratio)}×`}
                            </td>
                            <td className="mono">{item.frozen_ms == null ? "无记录" : duration(item.frozen_ms)}</td>
                            <td>
                              {item.id === "default" || !item.ok ? "—" : <span className={`badge ${item.hint_ok ? "faster" : "short"}`}>{item.hint_ok ? "生效" : "未生效"}</span>}
                            </td>
                            <td className="mono" title={item.leaves.join(" ")}>
                              {item.leaves.length ? item.leaves.join(" ") : "—"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          )}

          <Panel
            title="手写语句"
            desc="目录里没有的语句放在这里。单步一条，批量按分号依次跑，遇错即停。"
            fold={{ open: manualOpen, onToggle: () => setManualOpen((value) => !value) }}
          >
            <form
              className="sql-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (!manualRunning) void submitManual();
              }}
            >
              <div className="sql-editor">
                <div className="sql-editor-bar">
                  <label>
                    <span>库</span>
                    <select value={database} onChange={(event) => setDatabase(event.target.value)}>
                      {databases.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>时限</span>
                    <select value={manualTimeout} onChange={(event) => setManualTimeout(Number(event.target.value))}>
                      <option value={10000}>10 秒</option>
                      <option value={30000}>30 秒</option>
                      <option value={120000}>120 秒</option>
                    </select>
                  </label>
                  <div className="ed-seg" role="group" aria-label="执行方式">
                    <button type="button" aria-pressed={mode === "single"} onClick={() => setMode("single")}>
                      单步
                    </button>
                    <button type="button" aria-pressed={mode === "batch"} onClick={() => setMode("batch")}>
                      批量
                    </button>
                  </div>
                  <button type="button" className={`ed-write ${write ? "on" : ""}`} aria-pressed={write} onClick={() => setWrite((value) => !value)}>
                    <i aria-hidden="true" />
                    {write ? "允许写入" : "只读"}
                  </button>
                </div>
                <textarea
                  className="sql-input"
                  aria-label="SQL"
                  value={sql}
                  spellCheck={false}
                  onChange={(event) => {
                    setManualDirty(true);
                    setSql(event.target.value);
                  }}
                  onKeyDown={(event) => {
                    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                      event.preventDefault();
                      if (!manualRunning) void submitManual();
                    }
                  }}
                />
              </div>
              <div className="sql-form-foot">
                <p className="caption">{mode === "single" ? "单步只接受一条语句。" : "批量按分号依次执行，遇错即停。"} 最多返回 200 行。</p>
                <button type="submit" className="text-action primary" disabled={manualRunning || !sql.trim()}>
                  {manualRunning ? "执行中…" : "执行"}
                  <span className="kbd">⌘↵</span>
                </button>
              </div>
            </form>
            {manualError && (
              <p className="notice bad" role="alert">
                {manualError}
              </p>
            )}
            {result && (
              <div className="stmt-list">
                {result.statements.map((item, index) => {
                  const prior = shownPrevious[norm(item.sql)];
                  const comparable = item.ok && prior != null && prior >= 0.05;
                  const ratio = comparable ? item.elapsed_ms / prior : null;
                  return (
                    <article className={`stmt ${item.ok ? "" : "failed"}`} key={`${index}-${item.sql}`}>
                      <header className="stmt-head">
                        <span className={`badge ${item.ok ? "faster" : "slower"}`}>{item.command || (item.ok ? "完成" : "失败")}</span>
                        <span className="mono">{duration(item.elapsed_ms)}</span>
                        {item.ok && <span className="caption">{item.truncated ? `返回 ${item.row_count} 行，后面还有` : `${item.row_count} 行`}</span>}
                        {comparable && ratio != null && (
                          <span className={`mono ${ratio < 0.98 ? "cmp-faster" : ratio > 1.02 ? "cmp-slower" : ""}`}>
                            上次 {duration(prior)} · {times(ratio)}×
                          </span>
                        )}
                      </header>
                      {item.error && <p className="notice bad">{item.error}</p>}
                      {item.columns.length > 0 && (
                        <div className="table-wrap stmt-table">
                          <table className="table-result">
                            <thead>
                              <tr>
                                {item.columns.map((column, columnIndex) => (
                                  <th key={`${columnIndex}-${column}`}>{column}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {item.rows.map((row, rowIndex) => (
                                <tr key={rowIndex}>
                                  {row.map((value, columnIndex) => (
                                    <td key={columnIndex} className={`mono ${value == null ? "null" : ""}`} title={cell(value)}>
                                      {cell(value)}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
