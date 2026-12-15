import { useEffect, useMemo, useRef, useState } from "react";
import { GATE_LABEL } from "../cout";
import { Kbd } from "../marks";
import type { CatalogFile } from "../types";
import { dockerSurface } from "../surface";
import { labelOf, SECTIONS, type Place, type SectionId } from "./place";

export const GATE_IDS = ["all", "passed", "slow", "short", "hint", "goo", "signature", "missing"] as const;
export type Gate = (typeof GATE_IDS)[number];

export interface PaletteApi {
  go: (hash: string, label?: string) => void;
  setGate: (gate: Gate) => void;
  setDropQ80: (value: boolean) => void;
  togglePin: (benchmark: "JOB" | "CEB", id: string) => void;
  pinned: (benchmark: string, id: string) => boolean;
  copyLeading: () => void;
  toggleSide: () => void;
}

interface Row {
  id: string;
  group: string;
  hint: string;
  title: string;
  keys?: string;
  run: () => void;
}

function rank(section: SectionId, id: string): number {
  const order: Record<SectionId, string[]> = {
    overview: ["open", "result", "stats", "flow"],
    query: ["flow", "schema", "stats", "result"],
    flow: ["open", "schema", "stats"],
    schema: ["open", "flow", "result"],
    stats: ["result", "open", "overview"],
    result: ["open", "stats", "overview"],
    datasets: ["schema", "stats", "overview"],
    literature: ["path", "boundary", "overview"],
    path: ["boundary", "overview", "literature"],
    boundary: ["overview", "path", "literature"],
    service: ["sql", "stats"],
    sql: ["service", "stats"],
  };
  const index = (order[section] ?? []).indexOf(id);
  return index === -1 ? 20 : index;
}

function chordOf(id: SectionId): string {
  const item = SECTIONS.find((entry) => entry[0] === id);
  return item ? `g ${item[3]}` : "";
}

function verbRows(text: string, place: Place, catalog: CatalogFile | null, api: PaletteApi): Row[] {
  const raw = text.trim();
  if (!raw) return [];
  const match = raw.match(/^(回放|打开|看|钉住|取消钉住|筛选|过滤|去掉|只看|flow|open|pin|filter)\s*(.*)$/i);
  if (!match) return [];
  const verb = match[1].toLowerCase();
  const arg = match[2].trim();
  const rows: Row[] = [];
  const idMatch = arg.match(/(?:(job|ceb)\s*)?(q\d+)/i);
  const bench: "JOB" | "CEB" = idMatch?.[1] ? (idMatch[1].toUpperCase() as "JOB" | "CEB") : place.benchmark;
  const qid = idMatch ? idMatch[2].toLowerCase() : place.query;
  const exists = (catalog?.queries ?? []).some((item) => item.benchmark === bench && item.id === qid);
  if (["回放", "flow"].includes(verb)) {
    rows.push({ id: "v-flow", group: "指令", hint: "回放", title: `回放 ${bench} ${qid}${exists || !catalog ? "" : "（目录里没有）"}`, run: () => api.go(`flow/${bench}/${qid}`, `已回放 ${bench} ${qid}`) });
  } else if (["打开", "看", "open"].includes(verb) && idMatch) {
    rows.push({ id: "v-open", group: "指令", hint: "打开", title: `打开 ${bench} ${qid}${exists || !catalog ? "" : "（目录里没有）"}`, run: () => api.go(`query/${bench}/${qid}`, `已打开 ${bench} ${qid}`) });
  } else if (["钉住", "取消钉住", "pin"].includes(verb)) {
    const on = api.pinned(bench, qid);
    rows.push({ id: "v-pin", group: "指令", hint: on ? "取消" : "钉住", title: `${on ? "取消钉住" : "钉住"} ${bench} ${qid}`, run: () => api.togglePin(bench, qid) });
  } else if (["筛选", "过滤", "只看", "filter"].includes(verb)) {
    const needle = arg.toLowerCase();
    GATE_IDS.forEach((gate) => {
      const label = gate === "all" ? "全部" : GATE_LABEL[gate];
      const alias = gate === "slow" ? "更慢" : gate === "short" ? "短查询" : "";
      if (!needle || gate === needle || label.includes(needle) || (alias && alias.includes(needle))) {
        rows.push({ id: `v-gate-${gate}`, group: "指令", hint: "筛选", title: `筛选查询：${label}`, run: () => { api.go(`query/${place.benchmark}/${place.query}`, `已筛选 ${label}`); api.setGate(gate); } });
      }
    });
  } else if (verb === "去掉" && /q80/i.test(arg)) {
    rows.push({ id: "v-q80", group: "指令", hint: "去掉", title: "CEB 统计去掉 q80", run: () => { api.go("stats/CEB", "已改看 CEB"); api.setDropQ80(true); } });
  }
  return rows;
}

export function CommandPalette({
  place,
  catalog,
  canUndo,
  closing,
  hasLeading,
  api,
  onClose,
  onUndo,
}: {
  place: Place;
  catalog: CatalogFile | null;
  canUndo: boolean;
  closing: boolean;
  hasLeading: boolean;
  api: PaletteApi;
  onClose: () => void;
  onUndo: () => void;
}) {
  const [text, setText] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const needle = text.trim().toLowerCase();

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    if (canUndo && (!needle || "撤销上一步".includes(needle))) out.push({ id: "undo", group: "撤销", hint: "回", title: "撤销上一步", keys: "u", run: onUndo });
    out.push(...verbRows(text, place, catalog, api));
    const here = `${place.benchmark} ${place.query}`;
    const context: Row[] = [
      { id: "open", group: "这条查询", hint: "打开", title: `打开 ${here}`, keys: "g q", run: () => api.go(`query/${place.benchmark}/${place.query}`) },
      { id: "flow", group: "这条查询", hint: "回放", title: `回放 ${here}`, keys: "g f", run: () => api.go(`flow/${place.benchmark}/${place.query}`, `已回放 ${here}`) },
      { id: "schema", group: "这条查询", hint: "看表", title: `看表 ${place.table}`, keys: "g s", run: () => api.go(`schema/${place.table}`, `已打开表 ${place.table}`) },
      { id: "pin", group: "这条查询", hint: api.pinned(place.benchmark, place.query) ? "取消" : "钉住", title: `${api.pinned(place.benchmark, place.query) ? "取消钉住" : "钉住"} ${here}`, keys: "p", run: () => api.togglePin(place.benchmark, place.query) },
      ...(hasLeading ? [{ id: "copy", group: "这条查询", hint: "复制", title: `复制 ${here} 的 Leading 提示`, keys: "c", run: api.copyLeading }] : []),
    ];
    const destinations: [SectionId, string][] = [
      ["overview", "看总时间"],
      ["stats", `比较 ${place.stats} 的总时间`],
      ["result", "看速度分布"],
      ["datasets", "看 JOB 与 CEB 数据集介绍"],
      ["literature", "看来处文献"],
      ["path", "看实验路径"],
      ["boundary", "看往后四件事"],
    ];
    if (dockerSurface) destinations.push(["service", "看服务状态"], ["sql", "执行 SQL"]);
    const dest: Row[] = destinations.map(([id, title]) => ({ id: `dest-${id}`, group: "去向", hint: "去", title, keys: chordOf(id), run: () => api.go(id, `已打开${labelOf(id)}`) }));
    const sorted = [...context, ...dest].sort((a, b) => rank(place.section, a.id.replace("dest-", "")) - rank(place.section, b.id.replace("dest-", "")));
    const filtered = needle ? sorted.filter((row) => `${row.title} ${row.hint}`.toLowerCase().includes(needle)) : sorted;
    // keep groups contiguous after sorting
    const order = ["这条查询", "去向"];
    out.push(...order.flatMap((group) => filtered.filter((row) => row.group === group)));
    const queries = (catalog?.queries ?? []).filter((item) => {
      const hay = `${item.benchmark} ${item.id} ${item.tables.join(" ")}`.toLowerCase();
      return needle ? hay.includes(needle) : item.benchmark === place.benchmark;
    });
    out.push(
      ...queries.slice(0, needle ? 12 : 6).map((item) => ({
        id: `q-${item.benchmark}-${item.id}`,
        group: "查询",
        hint: item.benchmark,
        title: `${item.id} · ${item.tables.slice(0, 3).join(" ")}`,
        run: () => api.go(`query/${item.benchmark}/${item.id}`, `已打开 ${item.benchmark} ${item.id}`),
      })),
    );
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, place, catalog, canUndo, hasLeading]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    setCursor(0);
  }, [text]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>("[aria-selected='true']")?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  function choose(index: number) {
    const item = rows[index];
    if (!item) return;
    item.run();
    onClose();
  }

  let lastGroup = "";
  return (
    <>
      <button type="button" className="jump-back" aria-label="关闭指令" onClick={onClose} tabIndex={-1} />
      <div className={closing ? "jump out" : "jump"} role="dialog" aria-modal="true" aria-label="指令">
        <input
          ref={inputRef}
          value={text}
          placeholder="想做什么：回放 q27、筛选 更慢、去掉 q80，或输入查询编号"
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
            <p>没有叫这个的查询，也没有这项指令。</p>
            <p className="caption">试试 q27，「回放 q27」或「总览」。</p>
          </div>
        )}
        <div className="pal-scroll" ref={listRef}>
          {rows.map((item, index) => {
            const head = item.group !== lastGroup;
            lastGroup = item.group;
            return (
              <div key={item.id}>
                {head && <span className="pal-label">{item.group}</span>}
                <ul>
                  <li>
                    <button type="button" aria-selected={index === cursor} onMouseEnter={() => setCursor(index)} onClick={() => choose(index)}>
                      <span>{item.hint}</span>
                      <span>{item.title}</span>
                      {item.keys ? <Kbd>{item.keys}</Kbd> : <span />}
                    </button>
                  </li>
                </ul>
              </div>
            );
          })}
        </div>
        <p className="caption palette-foot">
          <span>
            <Kbd>↑</Kbd> <Kbd>↓</Kbd> 选择
          </span>
          <span>
            <Kbd>回车</Kbd> 执行
          </span>
          <span>
            <Kbd>esc</Kbd> 关闭
          </span>
        </p>
      </div>
    </>
  );
}
