import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Activity, Atom, Book, Chart, Cpu, Database, Hierarchy, Layer } from "reicon-react";
import { IdleMark } from "./marks";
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

const GROUPS = [
  ["仪", ["overview"]],
  ["台", ["schema", "query", "flow", "stats", "result"]],
  ["卷", ["literature", "path", "boundary"]],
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

function labelOf(id: SectionId): string {
  return SECTIONS.find((item) => item[0] === id)?.[1] ?? id;
}

export function App() {
  const [place, setPlace] = useState<Place>(() => applyHash(window.location.hash, INITIAL));
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [catalog, setCatalog] = useState<CatalogFile | null>(null);
  const [schema, setSchema] = useState<SchemaFile | null>(null);
  const [live, setLive] = useState<LiveRun | null>(null);
  const [failed, setFailed] = useState(false);
  const [jumpOn, setJumpOn] = useState(false);
  const [jumpOut, setJumpOut] = useState(false);
  const [markX, setMarkX] = useState(0);
  const railRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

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

  useLayoutEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const update = () => {
      const current = rail.querySelector<HTMLElement>("[aria-current='true']");
      if (!current) return;
      setMarkX(current.offsetLeft + current.offsetWidth / 2 - 4);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(rail);
    rail.addEventListener("scroll", update);
    return () => {
      observer.disconnect();
      rail.removeEventListener("scroll", update);
    };
  }, [place.section]);

  useEffect(() => {
    document.querySelector<HTMLButtonElement>(".rail button[aria-current='true']")?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [place.section]);

  useEffect(() => {
    document.body.dataset.jump = jumpOn ? "open" : "closed";
  }, [jumpOn]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.closest("input, textarea, [contenteditable='true']")) return;
      if (event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setJumpOut(false);
        setJumpOn(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function go(hash: string) {
    const next = hash.startsWith("#") ? hash : `#${hash}`;
    window.location.hash = next;
    setPlace((previous) => applyHash(next, previous));
  }

  function openQuery(benchmark: Bench, id: string, section: "query" | "flow" = "query") {
    go(`${section}/${benchmark}/${id}`);
  }

  function closeJump() {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setJumpOut(true);
    window.setTimeout(() => {
      setJumpOn(false);
      setJumpOut(false);
      returnFocus.current?.focus();
    }, reduced ? 0 : 150);
  }

  const query: CatalogQuery | null =
    catalog?.queries.find((item) => item.benchmark === place.benchmark && item.id === place.query) ??
    catalog?.queries.find((item) => item.benchmark === place.benchmark) ??
    null;
  const technical = place.section === "schema" || place.section === "query" || place.section === "flow";
  const chipLinked = place.section === "schema" || place.section === "query" || place.section === "flow";
  const byId = new Map(SECTIONS.map((item) => [item[0], item]));

  return (
    <div className="shell">
      <header className="top">
        <div className="mark">
          QALGO <span>DB-OPT</span>
        </div>
        <div className="top-section">{labelOf(place.section)}</div>
        <button
          type="button"
          className="query-chip"
          disabled={!chipLinked}
          onClick={() => {
            if (chipLinked) openQuery(place.benchmark, place.query);
          }}
        >
          {place.benchmark} {place.query}
        </button>
      </header>
      <nav className="rail" aria-label="板块">
        <div className="rail-inner" ref={railRef}>
          {GROUPS.map(([name, ids]) => (
            <div className="nav-group" key={name}>
              <span className="label">{name}</span>
              {ids.map((id) => {
                const item = byId.get(id);
                if (!item) return null;
                const [, label, Icon] = item;
                return (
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
                );
              })}
            </div>
          ))}
          <i className="nav-mark" style={{ left: markX }} />
        </div>
      </nav>
      <main className="stage">
        {failed && <IdleMark label="记录没有读到" />}
        {!failed && !snapshot && <IdleMark label="读取记录" />}
        {snapshot && (
          <div key={place.section} className="stage-pane">
            {place.section === "overview" && (
              <Overview snapshot={snapshot} live={live} onOpen={(hash) => go(hash)} />
            )}
            {technical && !catalog && <IdleMark label="读取记录" />}
            {place.section === "schema" && schema && catalog && (
              <SchemaView
                schema={schema}
                catalog={catalog}
                tableName={place.table}
                query={query}
                rule={snapshot.rule}
                onTable={(name) => go(`schema/${name}`)}
                onQuery={(benchmark, id) => openQuery(benchmark, id)}
              />
            )}
            {place.section === "query" && catalog && (
              <QueryStage
                catalog={catalog}
                benchmark={place.benchmark}
                queryId={place.query}
                rule={snapshot.rule}
                onPick={(benchmark, id) => openQuery(benchmark, id)}
              />
            )}
            {place.section === "flow" && query && <Flow query={query} rule={snapshot.rule} />}
            {place.section === "stats" && (
              <Stats snapshot={snapshot} benchmark={place.stats} onBenchmark={(benchmark) => go(`stats/${benchmark}`)} />
            )}
            {place.section === "literature" && <Literature snapshot={snapshot} />}
            {place.section === "path" && <Paths snapshot={snapshot} />}
            {place.section === "result" && <Results snapshot={snapshot} onOpen={(benchmark, id) => openQuery(benchmark, id)} />}
            {place.section === "boundary" && <Boundary snapshot={snapshot} />}
          </div>
        )}
      </main>
      {jumpOn && (
        <Jump
          catalog={catalog}
          closing={jumpOut}
          onClose={closeJump}
          onOpen={(benchmark, id) => {
            openQuery(benchmark, id);
            closeJump();
          }}
        />
      )}
    </div>
  );
}

function Jump({
  catalog,
  closing,
  onClose,
  onOpen,
}: {
  catalog: CatalogFile | null;
  closing: boolean;
  onClose: () => void;
  onOpen: (benchmark: Bench, id: string) => void;
}) {
  const [text, setText] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const needle = text.trim().toLowerCase();
  const matches = (catalog?.queries ?? [])
    .filter((item) => `${item.benchmark} ${item.id}`.toLowerCase().includes(needle))
    .slice(0, 12);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    setCursor(0);
  }, [text]);

  function choose(index: number) {
    const item = matches[index];
    if (!item) return;
    onOpen(item.benchmark, item.id);
  }

  return (
    <>
      <button type="button" className="jump-back" aria-label="关闭跳转" onClick={onClose} />
      <div className={closing ? "jump out" : "jump"} role="dialog" aria-modal="true" aria-label="查询跳转">
        <input
          ref={inputRef}
          value={text}
          placeholder="查询编号"
          aria-label="查询编号"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              onClose();
            } else if (event.key === "ArrowDown") {
              event.preventDefault();
              setCursor((value) => Math.min(matches.length - 1, value + 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setCursor((value) => Math.max(0, value - 1));
            } else if (event.key === "Enter") {
              event.preventDefault();
              choose(cursor);
            }
          }}
        />
        {!catalog && <p className="caption">读取记录</p>}
        <ul>
          {matches.map((item, index) => (
            <li key={`${item.benchmark}-${item.id}`}>
              <button
                type="button"
                aria-selected={index === cursor}
                onMouseEnter={() => setCursor(index)}
                onClick={() => choose(index)}
              >
                <span>{item.benchmark}</span>
                <span>{item.id}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
