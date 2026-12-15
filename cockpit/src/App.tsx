import { useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ErrorState, IdleMark, SkeletonView } from "./marks";
import { Datasets } from "./datasets";
import { Boundary, Literature, Overview, Paths, Results } from "./panels";
import { CommandPalette, type Gate, type PaletteApi } from "./shell/CommandPalette";
import { Help } from "./shell/Help";
import { applyHash, CHORD, hashOf, INITIAL, labelOf, samePlace, SECTIONS, type Bench, type Place, type SectionId } from "./shell/place";
import { usePins, type Pin } from "./shell/pins";
import { Sidebar } from "./shell/Sidebar";
import { StatusBar } from "./shell/StatusBar";
import { Toast } from "./shell/Toast";
import { UndoProvider, useUndoStore } from "./shell/undo";
import { useJson } from "./shell/useJson";
import { Topbar } from "./shell/Topbar";
import { Flow } from "./stage/Flow";
import { QueryStage } from "./stage/QueryStage";
import { SchemaView } from "./stage/Schema";
import { ServiceView } from "./stage/Service";
import { SqlConsole } from "./stage/SqlConsole";
import { Stats } from "./stage/Stats";
import { dockerSurface } from "./surface";
import type { CatalogFile, CatalogQuery, LiveRun, SchemaFile, Snapshot } from "./types";

const COLLAPSE_KEY = "qalgo-side-collapsed";

function prefersReduced(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function Intent({ section, go }: { section: SectionId; go: (hash: string) => void }) {
  const link = (hash: string, text: string) => (
    <button type="button" onClick={() => go(hash)}>
      {text}
    </button>
  );
  const text: Record<SectionId, ReactNode> = {
    overview: <>点一根刻度，打开那条 JOB 查询。左右的数字分别去{link("result", "结果")}、{link("stats/JOB", "统计")}和冻结的 q7。</>,
    schema: <>亮着的表是当前查询用到的。点表名看列，点查询号回到那条查询。</>,
    query: <>左边换查询（<kbd>j</kbd> <kbd>k</kbd>），中间是语句，右边回放连接顺序。按 <kbd>p</kbd> 钉住，<kbd>c</kbd> 复制提示。</>,
    flow: <>播放走到哪，上面五个方块就停在哪。变量带和五道闸跟着这条查询。</>,
    stats: <>左边是总时间比，右边是每一闸过了多少条。<kbd>1</kbd> <kbd>2</kbd> 切换 JOB 和 CEB。</>,
    datasets: <>JOB 与 CEB 各是什么、从哪来、在这次实验里扮演什么角色。</>,
    service: <>数据库是否可达、当前会话和扩展都在这里。取消只停掉那条查询。</>,
    sql: <>选一条 JOB 或 CEB 原语句，在这台库上对照默认计划和各条连接顺序。冻结的总时间仍在{link("stats/JOB", "统计")}。</>,
    literature: <>这些论文是这条技术线的来处。</>,
    path: <>实验按这些步骤走到现在的数字。</>,
    result: <>点一根竖条，只强调这一档。点一行，原位展开，再决定要不要打开那条查询。</>,
    boundary: <>往后要做的四件事写在这里。数字仍是现在这次实验的。</>,
  };
  return <p className="intent">{text[section]}</p>;
}

export function App() {
  const undo = useUndoStore();
  const [place, setPlace] = useState<Place>(() => applyHash(window.location.hash, INITIAL));
  const snapshot = useJson<Snapshot>("/data/snapshot.json");
  const catalog = useJson<CatalogFile>("/data/catalog.json");
  const schema = useJson<SchemaFile>("/data/schema.json");
  const live = useJson<LiveRun>("/data/live.json");
  const [filters, setFilters] = useState<{ gate: Gate; wide: boolean }>({ gate: "all", wide: false });
  const [dropQ80, setDropQ80State] = useState(false);
  const [recent, setRecent] = useState<Pin[]>([]);
  const [collapsed, setCollapsed] = useState(() => window.localStorage.getItem(COLLAPSE_KEY) === "1");
  const [drawer, setDrawer] = useState(false);
  const [jumpOn, setJumpOn] = useState(false);
  const [jumpOut, setJumpOut] = useState(false);
  const [helpOn, setHelpOn] = useState(false);
  const [chord, setChord] = useState(false);
  const [copied, setCopied] = useState(false);
  const returnFocus = useRef<HTMLElement | null>(null);
  const placeRef = useRef(place);
  const filtersRef = useRef(filters);
  const dropRef = useRef(dropQ80);
  placeRef.current = place;
  filtersRef.current = filters;
  dropRef.current = dropQ80;
  const pins = usePins(undo);

  useEffect(() => {
    const onHash = () => setPlace((previous) => applyHash(window.location.hash, previous));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    document.body.dataset.jump = jumpOn || helpOn ? "open" : "closed";
  }, [jumpOn, helpOn]);

  useEffect(() => {
    document.body.dataset.chord = chord ? "1" : "0";
    if (!chord) return undefined;
    const id = window.setTimeout(() => setChord(false), 1400);
    return () => window.clearTimeout(id);
  }, [chord]);

  useEffect(() => {
    if (!copied) return undefined;
    const id = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(id);
  }, [copied]);

  useEffect(() => {
    if (place.section === "query" || place.section === "flow") remember(place.benchmark, place.query);
  }, [place.section, place.benchmark, place.query]);

  function remember(benchmark: Bench, id: string) {
    setRecent((list) => [{ benchmark, id }, ...list.filter((item) => !(item.benchmark === benchmark && item.id === id))].slice(0, 6));
  }

  function writeHash(next: Place) {
    const url = hashOf(next);
    if (window.location.hash !== url) window.location.hash = url;
  }

  function swap(apply: () => void) {
    const start = (document as Document & { startViewTransition?: (cb: () => void) => unknown }).startViewTransition;
    if (start && !prefersReduced()) start.call(document, () => flushSync(apply));
    else apply();
  }

  function go(hash: string, label?: string) {
    const current = placeRef.current;
    const next = applyHash(hash.startsWith("#") ? hash : `#${hash}`, current);
    if (samePlace(next, current)) return;
    swap(() => {
      setPlace(next);
      writeHash(next);
    });
    const named = next.section === "query" || next.section === "flow";
    undo.push(label ?? (named ? `已打开 ${next.benchmark} ${next.query}` : `已打开${labelOf(next.section)}`), () => {
      swap(() => {
        setPlace(current);
        writeHash(current);
      });
    });
  }

  function openQuery(benchmark: Bench, id: string, section: "query" | "flow" = "query") {
    go(`${section}/${benchmark}/${id}`, section === "flow" ? `已回放 ${benchmark} ${id}` : `已打开 ${benchmark} ${id}`);
  }

  function openSection(id: SectionId) {
    const current = placeRef.current;
    if (id === "query" || id === "flow") openQuery(current.benchmark, current.query, id);
    else if (id === "schema") go(`schema/${current.table}`, "已打开结构");
    else if (id === "stats") go(`stats/${current.stats}`, "已打开统计");
    else go(id, `已打开${labelOf(id)}`);
    setDrawer(false);
  }

  function setGate(gate: Gate) {
    const prev = filtersRef.current.gate;
    if (prev === gate) return;
    setFilters((current) => ({ ...current, gate }));
    undo.push("已改筛选", () => setFilters((current) => ({ ...current, gate: prev })));
  }

  function setWide(wide: boolean) {
    const prev = filtersRef.current.wide;
    if (prev === wide) return;
    setFilters((current) => ({ ...current, wide }));
    undo.push(wide ? "已筛出不少于 8 张表" : "已取消表数筛选", () => setFilters((current) => ({ ...current, wide: prev })));
  }

  function clearFilters() {
    const prev = filtersRef.current;
    if (prev.gate === "all" && !prev.wide) return;
    setFilters({ gate: "all", wide: false });
    undo.push("已清除筛选", () => setFilters(prev));
  }

  function setDropQ80(value: boolean) {
    const prev = dropRef.current;
    if (prev === value) return;
    setDropQ80State(value);
    undo.push(value ? "统计已去掉 q80" : "统计已含 q80", () => setDropQ80State(prev));
  }

  function toggleSide() {
    setCollapsed((value) => {
      const next = !value;
      window.localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0");
      return next;
    });
  }

  const query: CatalogQuery | null =
    catalog.data?.queries.find((item) => item.benchmark === place.benchmark && item.id === place.query) ??
    catalog.data?.queries.find((item) => item.benchmark === place.benchmark) ??
    null;
  const queryRef = useRef(query);
  queryRef.current = query;

  function copyLeading() {
    const text = queryRef.current?.leading;
    if (!text) {
      undo.say("这条查询没有可复制的提示");
      return;
    }
    navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopied(true);
        undo.say("已复制 Leading 提示");
      })
      .catch(() => undo.say("复制没有成功，浏览器没有放行剪贴板"));
  }

  function chipAct() {
    const current = placeRef.current;
    if (current.section === "service" || current.section === "sql") go("stats/JOB", "已打开统计");
    else if (current.section === "query") openQuery(current.benchmark, current.query, "flow");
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
    window.setTimeout(
      () => {
        setJumpOn(false);
        setJumpOut(false);
        returnFocus.current?.focus();
      },
      prefersReduced() ? 0 : 150,
    );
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
        undo.undo();
        return;
      }
      if (typing || jumpOn || helpOn || event.metaKey || event.ctrlKey || event.altKey) return;
      const current = placeRef.current;
      const working = current.section === "query" || current.section === "flow";
      if (chord) {
        const next = CHORD[event.key.toLowerCase()];
        setChord(false);
        if (next) {
          event.preventDefault();
          openSection(next);
        }
        return;
      }
      if (event.key === "/") {
        event.preventDefault();
        openJump();
      } else if (event.key === "?") {
        event.preventDefault();
        returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setHelpOn(true);
      } else if (event.key === "u") {
        event.preventDefault();
        undo.undo();
      } else if (event.key === "g") {
        event.preventDefault();
        setChord(true);
      } else if (event.key === "[") {
        event.preventDefault();
        toggleSide();
      } else if (event.key === "p" && working) {
        event.preventDefault();
        pins.toggle(current.benchmark, current.query);
      } else if (event.key === "c" && working) {
        event.preventDefault();
        copyLeading();
      } else if ((event.key === "1" || event.key === "2") && (working || current.section === "stats")) {
        event.preventDefault();
        const bench: Bench = event.key === "1" ? "JOB" : "CEB";
        if (current.section === "stats") go(`stats/${bench}`, `已改看 ${bench}`);
        else go(`${current.section}/${bench}`, `已切到 ${bench}`);
      } else if (event.key === "Escape") {
        setDrawer(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const technical = place.section === "schema" || place.section === "query" || place.section === "flow";
  const chipVerb = place.section === "query" ? "看流程" : place.section === "flow" ? "看表" : place.section === "service" || place.section === "sql" ? "看统计" : "打开";
  const snap = snapshot.data;
  const paletteApi: PaletteApi = {
    go,
    setGate,
    setDropQ80,
    togglePin: pins.toggle,
    pinned: pins.has,
    copyLeading,
    toggleSide,
  };

  function body() {
    if (snapshot.status === "error") {
      return <ErrorState title="快照没有读到" detail="/data/snapshot.json 没有返回。总览、结果和统计都靠它，到达之前这里会一直空着。" onAction={snapshot.reload} />;
    }
    if (!snap) return <SkeletonView label="读取快照" />;
    if (technical && catalog.status === "error") {
      return <ErrorState title="查询目录没有读到" detail="/data/catalog.json 没有返回。结构、查询和流程需要它。其他板块不受影响。" onAction={catalog.reload} />;
    }
    if (technical && !catalog.data) return <SkeletonView label="读取查询目录" />;
    if (place.section === "schema" && schema.status === "error") {
      return <ErrorState title="表结构没有读到" detail="/data/schema.json 没有返回。查询和流程仍可使用。" onAction={schema.reload} />;
    }
    if (place.section === "schema" && !schema.data) return <SkeletonView label="读取表结构" />;
    switch (place.section) {
      case "overview":
        return <Overview snapshot={snap} live={live.data} onOpen={(hash) => go(hash)} />;
      case "schema":
        return (
          <SchemaView
            schema={schema.data!}
            catalog={catalog.data!}
            tableName={place.table}
            query={query}
            rule={snap.rule}
            onTable={(name) => go(`schema/${name}`, `已打开表 ${name}`)}
            onQuery={(benchmark, id) => openQuery(benchmark, id)}
          />
        );
      case "query":
        return (
          <QueryStage
            catalog={catalog.data!}
            benchmark={place.benchmark}
            queryId={place.query}
            rule={snap.rule}
            filters={filters}
            onGate={setGate}
            onWide={setWide}
            onClear={clearFilters}
            pinned={query ? pins.has(query.benchmark, query.id) : false}
            onPin={() => query && pins.toggle(query.benchmark, query.id)}
            copied={copied}
            onCopy={copyLeading}
            onPick={(benchmark, id) => openQuery(benchmark, id)}
          />
        );
      case "flow":
        return query ? <Flow query={query} rule={snap.rule} /> : <IdleMark label="没有这条查询" detail="目录里找不到当前编号。" />;
      case "stats":
        return <Stats snapshot={snap} benchmark={place.stats} dropQ80={dropQ80} onDropQ80={setDropQ80} onBenchmark={(benchmark) => go(`stats/${benchmark}`, `已改看 ${benchmark}`)} />;
      case "datasets":
        return <Datasets snapshot={snap} catalog={catalog.data!} onOpen={(hash) => go(hash)} />;
      case "service":
        return dockerSurface ? <ServiceView /> : null;
      case "sql":
        if (!dockerSurface) return null;
        if (catalog.status === "error") {
          return <ErrorState title="查询目录没有读到" detail="/data/catalog.json 没有返回。没有它就对不上 JOB 和 CEB 的原语句。" onAction={catalog.reload} />;
        }
        if (!catalog.data) return <SkeletonView label="读取查询目录" />;
        return <SqlConsole catalog={catalog.data} benchmark={place.benchmark} queryId={place.query} />;
      case "literature":
        return <Literature snapshot={snap} />;
      case "path":
        return <Paths snapshot={snap} />;
      case "result":
        return <Results snapshot={snap} onOpen={(benchmark, id) => openQuery(benchmark, id)} />;
      case "boundary":
        return <Boundary snapshot={snap} />;
    }
  }

  return (
    <UndoProvider value={undo}>
      <div className="app" data-collapsed={collapsed} data-drawer={drawer}>
        <a className="skip-link" href="#main" onClick={(event) => { event.preventDefault(); document.getElementById("main")?.focus(); }}>
          跳到内容
        </a>
        <Sidebar
          place={place}
          collapsed={collapsed}
          onToggle={() => (drawer ? setDrawer(false) : toggleSide())}
          onSection={openSection}
          pins={pins.pins}
          recent={recent}
          onQuery={(benchmark, id) => {
            openQuery(benchmark, id);
            setDrawer(false);
          }}
        />
        {drawer && <button type="button" className="drawer-back" aria-label="关闭导航" onClick={() => setDrawer(false)} />}
        <div className="main-col">
          <Topbar place={place} action={chipVerb} onAction={chipAct} onPalette={openJump} onMenu={() => setDrawer(true)} />
          <main id="main" tabIndex={-1} className="stage">
            <Intent section={place.section} go={(hash) => go(hash)} />
            <div key={place.section} className="stage-pane">
              {body()}
            </div>
          </main>
          <StatusBar
            place={place}
            loads={{ snapshot: snapshot.status, catalog: catalog.status, schema: schema.status }}
            rule={snap?.rule ?? null}
            undoCount={undo.count}
            onUndo={undo.undo}
            onHelp={() => {
              returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
              setHelpOn(true);
            }}
          />
        </div>
        {jumpOn && (
          <CommandPalette
            place={place}
            catalog={catalog.data}
            canUndo={undo.count > 0}
            closing={jumpOut}
            hasLeading={Boolean(query?.leading)}
            api={paletteApi}
            onClose={closeJump}
            onUndo={undo.undo}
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
        {chord && <p className="chord">再按一个键：{SECTIONS.map((item) => `${item[3]} ${item[1]}`).join("，")}</p>}
        {undo.toast && <Toast toast={undo.toast} onUndo={undo.undo} />}
      </div>
    </UndoProvider>
  );
}
