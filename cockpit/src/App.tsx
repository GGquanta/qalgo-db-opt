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
  ["先看", ["overview"]],
  ["工作台", ["schema", "query", "flow", "stats", "result"]],
  ["记录", ["literature", "path", "boundary"]],
] as const;

const INTENT: Record<string, string> = {
  overview: "点一根刻度，打开那条 JOB 查询。左右的数字分别去结果、统计和冻结的 q7。",
  schema: "亮着的表是当前查询用到的。点表名看列，点查询号回到这条查询。",
  query: "左边换查询，中间是语句，右边回放连接顺序。筛选默认收着。",
  flow: "播放走到哪，上面五个方块就停在哪。变量带和五道闸跟着这条查询。",
  stats: "左边是总时间比，右边是每一闸过了多少条。JOB 和 CEB 分开算。",
  literature: "这些论文是这条技术线的来处。",
  path: "实验按这些步骤走到现在的数字。",
  result: "点一根竖条，只强调这一档。点一行，打开那条查询。",
  boundary: "往后要做的四件事写在这里。数字仍是现在这次实验的。",
};

const CHORD: Record<string, SectionId> = {
  o: "overview",
  s: "schema",
  q: "query",
  f: "flow",
  t: "stats",
  r: "result",
  l: "literature",
  p: "path",
  b: "boundary",
};

type SectionId = (typeof SECTIONS)[number][0];
type Bench = "JOB" | "CEB";

interface Place {
  section: SectionId;
  benchmark: Bench;
  query: string;
  table: string;
  stats: Bench;
}

interface Toast {
  text: string;
  at: number;
}

interface Command {
  id: string;
  hint: string;
  title: string;
  run: () => void;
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

function hashOf(place: Place): string {
  if (place.section === "stats") return `#stats/${place.stats}`;
  if (place.section === "query") return `#query/${place.benchmark}/${place.query}`;
  if (place.section === "flow") return `#flow/${place.benchmark}/${place.query}`;
  if (place.section === "schema") return `#schema/${place.table}`;
  return `#${place.section}`;
}

function samePlace(a: Place, b: Place): boolean {
  return a.section === b.section && a.benchmark === b.benchmark && a.query === b.query && a.table === b.table && a.stats === b.stats;
}

function labelOf(id: SectionId): string {
  return SECTIONS.find((item) => item[0] === id)?.[1] ?? id;
}

function prefersReduced(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function App() {
  const [place, setPlace] = useState<Place>(() => applyHash(window.location.hash, INITIAL));
  const [past, setPast] = useState<Place[]>([]);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [catalog, setCatalog] = useState<CatalogFile | null>(null);
  const [schema, setSchema] = useState<SchemaFile | null>(null);
  const [live, setLive] = useState<LiveRun | null>(null);
  const [failed, setFailed] = useState(false);
  const [jumpOn, setJumpOn] = useState(false);
  const [jumpOut, setJumpOut] = useState(false);
  const [helpOn, setHelpOn] = useState(false);
  const [chord, setChord] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [markX, setMarkX] = useState(0);
  const railRef = useRef<HTMLDivElement>(null);
  const placeRef = useRef(place);
  const pastRef = useRef(past);
  const returnFocus = useRef<HTMLElement | null>(null);
  placeRef.current = place;
  pastRef.current = past;

  useEffect(() => {
    const onHash = () => setPlace((previous) => applyHash(window.location.hash, previous));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/data/snapshot.json")
      .then((response) => {
        if (!response.ok) throw new Error(String(response.status));
        return response.json();
      })
      .then((data: Snapshot) => {
        if (!cancelled) setSnapshot(data);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    fetch("/data/catalog.json")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: CatalogFile | null) => {
        if (!cancelled) setCatalog(data);
      })
      .catch(() => {
        if (!cancelled) setCatalog(null);
      });
    fetch("/data/schema.json")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: SchemaFile | null) => {
        if (!cancelled) setSchema(data);
      })
      .catch(() => {
        if (!cancelled) setSchema(null);
      });
    fetch("/data/live.json")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: LiveRun | null) => {
        if (!cancelled) setLive(data);
      })
      .catch(() => {
        if (!cancelled) setLive(null);
      });
    return () => {
      cancelled = true;
    };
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
    document.body.dataset.jump = jumpOn || helpOn ? "open" : "closed";
  }, [jumpOn, helpOn]);

  useEffect(() => {
    document.body.dataset.chord = chord ? "1" : "0";
  }, [chord]);

  useEffect(() => {
    if (!chord) return undefined;
    const id = window.setTimeout(() => setChord(false), 1400);
    return () => window.clearTimeout(id);
  }, [chord]);

  useEffect(() => {
    if (!toast) return undefined;
    const id = window.setTimeout(() => setToast((current) => (current?.at === toast.at ? null : current)), 4000);
    return () => window.clearTimeout(id);
  }, [toast]);

  function writeHash(next: Place) {
    const url = hashOf(next);
    if (window.location.hash !== url) window.location.hash = url;
  }

  function go(hash: string, label?: string) {
    const current = placeRef.current;
    const next = applyHash(hash.startsWith("#") ? hash : `#${hash}`, current);
    if (samePlace(next, current)) return;
    setPast((stack) => [...stack, current].slice(-12));
    setPlace(next);
    writeHash(next);
    const named = next.section === "query" || next.section === "flow";
    setToast({ text: label ?? (named ? `已打开 ${next.benchmark} ${next.query}` : `已打开${labelOf(next.section)}`), at: Date.now() });
  }

  function undo() {
    const stack = pastRef.current;
    const prev = stack[stack.length - 1];
    if (!prev) {
      setToast({ text: "没有可撤销的一步", at: Date.now() });
      return;
    }
    setPast(stack.slice(0, -1));
    setPlace(prev);
    writeHash(prev);
    setToast({ text: `已回到${labelOf(prev.section)}`, at: Date.now() });
  }

  function openQuery(benchmark: Bench, id: string, section: "query" | "flow" = "query") {
    go(`${section}/${benchmark}/${id}`, section === "flow" ? `已回放 ${benchmark} ${id}` : `已打开 ${benchmark} ${id}`);
  }

  function openSection(id: SectionId) {
    if (id === "query" || id === "flow") openQuery(placeRef.current.benchmark, placeRef.current.query, id);
    else if (id === "schema") go(`schema/${placeRef.current.table}`, "已打开结构");
    else if (id === "stats") go(`stats/${placeRef.current.stats}`, "已打开统计");
    else go(id, `已打开${labelOf(id)}`);
  }

  function chipAct() {
    const current = placeRef.current;
    if (current.section === "query") openQuery(current.benchmark, current.query, "flow");
    else if (current.section === "flow") go(`schema/${current.table}`, "已打开这张表");
    else openQuery(current.benchmark, current.query);
  }

  function openJump() {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setHelpOn(false);
    setChord(false);
    setJumpOut(false);
    setJumpOn(true);
  }

  function closeJump() {
    setJumpOut(true);
    window.setTimeout(() => {
      setJumpOn(false);
      setJumpOut(false);
      returnFocus.current?.focus();
    }, prefersReduced() ? 0 : 150);
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      const typing = target instanceof HTMLElement && Boolean(target.closest("input, textarea, [contenteditable='true']"));
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (jumpOn) closeJump();
        else openJump();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z" && !typing) {
        event.preventDefault();
        undo();
        return;
      }
      if (typing || jumpOn || helpOn) return;
      if (chord) {
        const next = CHORD[event.key.toLowerCase()];
        setChord(false);
        if (next) {
          event.preventDefault();
          openSection(next);
        }
        return;
      }
      if (event.key === "/" && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        openJump();
      } else if (event.key === "?") {
        event.preventDefault();
        returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setHelpOn(true);
      } else if (event.key === "u") {
        event.preventDefault();
        undo();
      } else if (event.key === "g") {
        event.preventDefault();
        setChord(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const query: CatalogQuery | null =
    catalog?.queries.find((item) => item.benchmark === place.benchmark && item.id === place.query) ??
    catalog?.queries.find((item) => item.benchmark === place.benchmark) ??
    null;
  const technical = place.section === "schema" || place.section === "query" || place.section === "flow";
  const byId = new Map(SECTIONS.map((item) => [item[0], item]));
  const chipVerb = place.section === "query" ? "看流程" : place.section === "flow" ? "看表" : "打开";

  return (
    <div className="shell">
      <div className="signal" />
      <header className="top">
        <div className="mark">
          QALGO <span>DB-OPT</span>
        </div>
        <div className="top-section">{labelOf(place.section)}</div>
        <button type="button" className="query-chip" onClick={chipAct}>
          <small>{chipVerb}</small>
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
                  <button key={id} type="button" aria-current={place.section === id} onClick={() => openSection(id)}>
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
        <p className="intent">{INTENT[place.section]}</p>
        {failed && (
          <IdleMark
            label="记录没有读到"
            detail="快照没有返回。表盘和查询都会空着，直到这一份记录到达。"
            action="重新读取"
            onAction={() => window.location.reload()}
          />
        )}
        {!failed && !snapshot && <IdleMark label="读取记录" detail="快照到达后，这里会换成总览表盘。" />}
        {snapshot && (
          <div key={place.section} className="stage-pane">
            {place.section === "overview" && <Overview snapshot={snapshot} live={live} onOpen={(hash) => go(hash)} />}
            {technical && !catalog && <IdleMark label="读取记录" detail="查询目录到达后，结构和流程才会出现。" />}
            {place.section === "schema" && schema && catalog && (
              <SchemaView
                schema={schema}
                catalog={catalog}
                tableName={place.table}
                query={query}
                rule={snapshot.rule}
                onTable={(name) => go(`schema/${name}`, `已打开表 ${name}`)}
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
              <Stats snapshot={snapshot} benchmark={place.stats} onBenchmark={(benchmark) => go(`stats/${benchmark}`, `已改看 ${benchmark}`)} />
            )}
            {place.section === "literature" && <Literature snapshot={snapshot} />}
            {place.section === "path" && <Paths snapshot={snapshot} />}
            {place.section === "result" && <Results snapshot={snapshot} onOpen={(benchmark, id) => openQuery(benchmark, id)} />}
            {place.section === "boundary" && <Boundary snapshot={snapshot} />}
          </div>
        )}
      </main>
      {jumpOn && (
        <CommandPalette
          place={place}
          catalog={catalog}
          canUndo={past.length > 0}
          closing={jumpOut}
          onClose={closeJump}
          onUndo={undo}
          onGo={go}
        />
      )}
      {helpOn && (
        <Help
          onClose={() => {
            setHelpOn(false);
            returnFocus.current?.focus();
          }}
        />
      )}
      {chord && <p className="chord">再按一个键：o 总览，q 查询，s 结构，f 流程，t 统计，r 结果</p>}
      {toast && (
        <div className="toast" role="status">
          <span>{toast.text}</span>
          <button type="button" onClick={undo}>
            撤销
          </button>
        </div>
      )}
    </div>
  );
}

function CommandPalette({
  place,
  catalog,
  canUndo,
  closing,
  onClose,
  onUndo,
  onGo,
}: {
  place: Place;
  catalog: CatalogFile | null;
  canUndo: boolean;
  closing: boolean;
  onClose: () => void;
  onUndo: () => void;
  onGo: (hash: string, label?: string) => void;
}) {
  const [text, setText] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const needle = text.trim().toLowerCase();
  const intents = intentCommands(place, onGo);
  const queries = (catalog?.queries ?? []).filter((item) => {
    const hay = `${item.benchmark} ${item.id} ${item.tables.join(" ")}`.toLowerCase();
    return needle ? hay.includes(needle) : item.benchmark === place.benchmark;
  });
  const ranked = [...intents].sort((a, b) => rank(place.section, a.id) - rank(place.section, b.id));
  const intentHits = needle ? ranked.filter((item) => `${item.title} ${item.hint}`.toLowerCase().includes(needle)) : ranked;
  const rows: Command[] = [
    ...(canUndo && (!needle || "撤销上一步".includes(needle))
      ? [{ id: "undo", hint: "回", title: "撤销上一步", run: onUndo }]
      : []),
    ...intentHits,
    ...queries.slice(0, needle ? 12 : 6).map((item) => ({
      id: `${item.benchmark}-${item.id}`,
      hint: item.benchmark,
      title: `${item.id} · ${item.tables.slice(0, 3).join(" ")}`,
      run: () => onGo(`query/${item.benchmark}/${item.id}`, `已打开 ${item.benchmark} ${item.id}`),
    })),
  ];

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    setCursor(0);
  }, [text]);

  function choose(index: number) {
    const item = rows[index];
    if (!item) return;
    item.run();
    onClose();
  }

  return (
    <>
      <button type="button" className="jump-back" aria-label="关闭指令" onClick={onClose} />
      <div className={closing ? "jump out" : "jump"} role="dialog" aria-modal="true" aria-label="指令">
        <input
          ref={inputRef}
          value={text}
          placeholder="想做什么，或输入查询编号"
          aria-label="指令"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              onClose();
            } else if (event.key === "ArrowDown") {
              event.preventDefault();
              setCursor((value) => Math.min(rows.length - 1, value + 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setCursor((value) => Math.max(0, value - 1));
            } else if (event.key === "Enter") {
              event.preventDefault();
              choose(cursor);
            }
          }}
        />
        {!catalog && <p className="caption">查询目录还在读。去向可以先选。</p>}
        {rows.length === 0 && (
          <div className="edge">
            <p>没有叫这个的查询，也没有这项去向。</p>
            <p className="caption">试试 q27，或输入「总览」。</p>
          </div>
        )}
        <ul>
          {rows.map((item, index) => (
            <li key={item.id}>
              <button type="button" aria-selected={index === cursor} onMouseEnter={() => setCursor(index)} onClick={() => choose(index)}>
                <span>{item.hint}</span>
                <span>{item.title}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="caption palette-foot">↑↓ 选择，回车执行，esc 关闭。</p>
      </div>
    </>
  );
}

function intentCommands(place: Place, onGo: (hash: string, label?: string) => void): Command[] {
  return [
    { id: "overview", hint: "去", title: "看总时间", run: () => onGo("overview", "已打开总览") },
    { id: "open", hint: "这条", title: `打开 ${place.benchmark} ${place.query}`, run: () => onGo(`query/${place.benchmark}/${place.query}`) },
    { id: "flow", hint: "这条", title: `回放 ${place.benchmark} ${place.query}`, run: () => onGo(`flow/${place.benchmark}/${place.query}`, `已回放 ${place.benchmark} ${place.query}`) },
    { id: "schema", hint: "这条", title: `看表 ${place.table}`, run: () => onGo(`schema/${place.table}`, `已打开表 ${place.table}`) },
    { id: "stats", hint: "去", title: `比较 ${place.stats} 的总时间`, run: () => onGo(`stats/${place.stats}`, "已打开统计") },
    { id: "result", hint: "去", title: "看速度分布", run: () => onGo("result", "已打开结果") },
    { id: "literature", hint: "去", title: "看来处文献", run: () => onGo("literature", "已打开文献") },
    { id: "path", hint: "去", title: "看实验路径", run: () => onGo("path", "已打开路径") },
    { id: "boundary", hint: "去", title: "看往后四件事", run: () => onGo("boundary", "已打开边界") },
  ];
}

function rank(section: SectionId, id: string): number {
  const order: Record<SectionId, string[]> = {
    overview: ["open", "result", "stats", "flow"],
    query: ["flow", "schema", "stats", "result"],
    flow: ["open", "schema", "stats"],
    schema: ["open", "flow", "result"],
    stats: ["result", "open", "overview"],
    result: ["open", "stats", "overview"],
    literature: ["path", "boundary", "overview"],
    path: ["boundary", "overview", "literature"],
    boundary: ["overview", "path", "literature"],
  };
  const index = (order[section] ?? []).indexOf(id);
  return index === -1 ? 20 : index;
}

function Help({ onClose }: { onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
  }, []);
  return (
    <>
      <button type="button" className="jump-back" aria-label="关闭快捷键" onClick={onClose} />
      <div className="jump" role="dialog" aria-modal="true" aria-label="快捷键" onKeyDown={(event) => event.key === "Escape" && onClose()}>
        <p>键盘先于鼠标。这些键在输入框里不会触发。</p>
        <ul className="help-list">
          <li>
            <kbd>/</kbd>
            <span>打开指令。也可以按 Ctrl 或 Command 加 K。</span>
          </li>
          <li>
            <kbd>g</kbd>
            <span>再按 o q s f t r，去总览、查询、结构、流程、统计、结果。</span>
          </li>
          <li>
            <kbd>j k</kbd>
            <span>在查询列表里下一条、上一条，到头就停。</span>
          </li>
          <li>
            <kbd>u</kbd>
            <span>撤销上一次打开。Ctrl 或 Command 加 Z 同样有效。</span>
          </li>
          <li>
            <kbd>?</kbd>
            <span>打开这张表。</span>
          </li>
          <li>
            <kbd>esc</kbd>
            <span>关闭指令或这张表，焦点回到刚才的位置。</span>
          </li>
        </ul>
        <button ref={closeRef} type="button" className="text-action" onClick={onClose}>
          知道了
        </button>
      </div>
    </>
  );
}
