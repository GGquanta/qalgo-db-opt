import { useEffect, useState } from "react";
import { Activity, Atom, Book, Chart, Clock, Cpu, Database, Hierarchy, Layer } from "reicon-react";
import { Boundary, Literature, Overview, Paths, Results } from "./panels";
import { Flow } from "./stage/Flow";
import { QueryStage } from "./stage/QueryStage";
import { SchemaView } from "./stage/Schema";
import { Stats } from "./stage/Stats";
import type { CatalogFile, CatalogQuery, LiveRun, SchemaFile, Snapshot } from "./types";

const SECTIONS = [
  ["overview", "总览", Activity],
  ["schema", "结构", Database],
  ["query", "查询", Layer],
  ["flow", "流程", Cpu],
  ["stats", "统计", Chart],
  ["literature", "文献", Book],
  ["path", "路径", Hierarchy],
  ["result", "结果", Chart],
  ["boundary", "边界", Atom],
] as const;

type SectionId = (typeof SECTIONS)[number][0];
type Bench = "JOB" | "CEB";

interface Place {
  section: SectionId;
  benchmark: Bench;
  query: string;
  table: string;
  stats: Bench;
}

const INITIAL: Place = { section: "overview", benchmark: "JOB", query: "q27", table: "title", stats: "JOB" };

function applyHash(hash: string, previous: Place): Place {
  const parts = hash.replace("#", "").split("/").filter(Boolean);
  const head = parts[0];
  const section: SectionId = SECTIONS.some((item) => item[0] === head) ? (head as SectionId) : previous.section;
  if (section === "stats") {
    const stats: Bench = parts[1] === "CEB" ? "CEB" : parts[1] === "JOB" ? "JOB" : previous.stats;
    return { ...previous, section, stats };
  }
  if (section === "query" || section === "flow") {
    const benchmark: Bench = parts[1] === "CEB" ? "CEB" : parts[1] === "JOB" ? "JOB" : previous.benchmark;
    const fallback = benchmark === "CEB" ? "q1" : "q27";
    const query = parts[2] || (benchmark === previous.benchmark ? previous.query || fallback : fallback);
    return { ...previous, section, benchmark, query };
  }
  if (section === "schema") {
    const table = parts[1] && parts[1] !== "JOB" && parts[1] !== "CEB" ? parts[1] : previous.table;
    return { ...previous, section, table };
  }
  return { ...previous, section };
}

function useClock(): string {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);
  return now.toLocaleTimeString("en-GB", { hour12: false });
}

export function App() {
  const [place, setPlace] = useState<Place>(() => applyHash(window.location.hash, INITIAL));
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [catalog, setCatalog] = useState<CatalogFile | null>(null);
  const [schema, setSchema] = useState<SchemaFile | null>(null);
  const [live, setLive] = useState<LiveRun | null>(null);
  const [failed, setFailed] = useState(false);
  const clock = useClock();

  useEffect(() => {
    const onHash = () => setPlace((previous) => applyHash(window.location.hash, previous));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    fetch("/data/snapshot.json")
      .then((response) => {
        if (!response.ok) throw new Error(String(response.status));
        return response.json();
      })
      .then((data: Snapshot) => setSnapshot(data))
      .catch(() => setFailed(true));
    fetch("/data/catalog.json")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: CatalogFile | null) => setCatalog(data))
      .catch(() => setCatalog(null));
    fetch("/data/schema.json")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: SchemaFile | null) => setSchema(data))
      .catch(() => setSchema(null));
    fetch("/data/live.json")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: LiveRun | null) => setLive(data))
      .catch(() => setLive(null));
  }, []);

  function go(hash: string) {
    const next = hash.startsWith("#") ? hash : `#${hash}`;
    window.location.hash = next;
    setPlace((previous) => applyHash(next, previous));
  }

  function openQuery(benchmark: Bench, id: string, section: "query" | "flow" = "query") {
    go(`${section}/${benchmark}/${id}`);
  }

  const query: CatalogQuery | null =
    catalog?.queries.find((item) => item.benchmark === place.benchmark && item.id === place.query) ??
    catalog?.queries.find((item) => item.benchmark === place.benchmark) ??
    null;
  const host = snapshot?.host;
  const technical = place.section === "schema" || place.section === "query" || place.section === "flow";

  return (
    <div className="shell">
      <header className="top">
        <div className="mark">
          QALGO <span>DB-OPT</span>
        </div>
        <div className="spec">
          <span>
            <b>{host?.engine ?? "PostgreSQL"}</b>
          </span>
          <span>SB {host?.shared_buffers ?? "128MB"}</span>
          <span>WM {host?.work_mem ?? "32MB"}</span>
          <span>并行 {host?.parallel ?? "关闭"}</span>
          <span>
            {host ? `${host.reads}×${host.steps}` : "64×80"} / seed {host?.seed ?? 0}
          </span>
        </div>
        <div className="clock">
          <Clock size={16} weight="Outline" /> {clock}
        </div>
      </header>
      <nav className="rail">
        {SECTIONS.map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            aria-current={place.section === id}
            onClick={() => {
              if (id === "query" || id === "flow") openQuery(place.benchmark, place.query, id);
              else if (id === "schema") go(`schema/${place.table}`);
              else if (id === "stats") go(`stats/${place.stats}`);
              else go(id);
            }}
          >
            <Icon size={16} weight="Outline" />
            {label}
          </button>
        ))}
      </nav>
      {snapshot && (
        <div className="rule">
          <em>规则</em>
          <span>{snapshot.rule}</span>
        </div>
      )}
      <main className="stage">
        {failed && <div className="state">记录没有读到</div>}
        {!failed && !snapshot && <div className="state">读取记录</div>}
        {snapshot && place.section === "overview" && (
          <Overview
            snapshot={snapshot}
            live={live}
            onOpen={(hash) => go(hash)}
          />
        )}
        {snapshot && technical && !catalog && <div className="state">读取记录</div>}
        {snapshot && place.section === "schema" && schema && catalog && (
          <SchemaView
            schema={schema}
            catalog={catalog}
            tableName={place.table}
            query={query}
            onTable={(name) => go(`schema/${name}`)}
            onQuery={(benchmark, id) => openQuery(benchmark, id)}
          />
        )}
        {snapshot && place.section === "query" && catalog && (
          <QueryStage catalog={catalog} benchmark={place.benchmark} queryId={place.query} onPick={(benchmark, id) => openQuery(benchmark, id)} />
        )}
        {snapshot && place.section === "flow" && query && <Flow query={query} />}
        {snapshot && place.section === "stats" && (
          <Stats snapshot={snapshot} benchmark={place.stats} onBenchmark={(benchmark) => go(`stats/${benchmark}`)} />
        )}
        {snapshot && place.section === "literature" && <Literature snapshot={snapshot} />}
        {snapshot && place.section === "path" && <Paths snapshot={snapshot} />}
        {snapshot && place.section === "result" && <Results snapshot={snapshot} onOpen={(benchmark, id) => openQuery(benchmark, id)} />}
        {snapshot && place.section === "boundary" && <Boundary snapshot={snapshot} />}
      </main>
    </div>
  );
}
