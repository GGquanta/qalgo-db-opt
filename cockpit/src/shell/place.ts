import type { IconComponent } from "reicon-react";
import { Activity, Archive, Atom, Book, Chart, Cpu, Database, Hierarchy, Layer, Server, TerminalSquare } from "reicon-react";
import { dockerSurface } from "../surface";

export type SectionId =
  | "overview"
  | "schema"
  | "query"
  | "flow"
  | "stats"
  | "result"
  | "datasets"
  | "literature"
  | "path"
  | "boundary"
  | "service"
  | "sql";

type SectionRow = readonly [SectionId, string, IconComponent, string];

const CORE: readonly SectionRow[] = [
  ["overview", "总览", Activity, "o"],
  ["schema", "结构", Database, "s"],
  ["query", "查询", Layer, "q"],
  ["flow", "流程", Cpu, "f"],
  ["stats", "统计", Chart, "t"],
  ["result", "结果", Chart, "r"],
  ["datasets", "数据集", Archive, "d"],
  ["literature", "文献", Book, "l"],
  ["path", "路径", Hierarchy, "p"],
  ["boundary", "边界", Atom, "b"],
];

const MANAGE: readonly SectionRow[] = [
  ["service", "服务", Server, "v"],
  ["sql", "SQL", TerminalSquare, "x"],
];

export const SECTIONS: readonly SectionRow[] = dockerSurface ? [...CORE, ...MANAGE] : CORE;

export const GROUPS: readonly (readonly [string, readonly SectionId[]])[] = dockerSurface
  ? [
      ["先看", ["overview"]],
      ["工作台", ["schema", "query", "flow", "stats", "result"]],
      ["运行", ["service", "sql"]],
      ["记录", ["datasets", "literature", "path", "boundary"]],
    ]
  : [
      ["先看", ["overview"]],
      ["工作台", ["schema", "query", "flow", "stats", "result"]],
      ["记录", ["datasets", "literature", "path", "boundary"]],
    ];

export type Bench = "JOB" | "CEB";

export interface Place {
  section: SectionId;
  benchmark: Bench;
  query: string;
  table: string;
  stats: Bench;
}

export const INITIAL: Place = { section: "overview", benchmark: "JOB", query: "q27", table: "title", stats: "JOB" };

export const CHORD: Record<string, SectionId> = Object.fromEntries(SECTIONS.map((item) => [item[3], item[0]]));

export function applyHash(hash: string, previous: Place): Place {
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

export function hashOf(place: Place): string {
  if (place.section === "stats") return `#stats/${place.stats}`;
  if (place.section === "query") return `#query/${place.benchmark}/${place.query}`;
  if (place.section === "flow") return `#flow/${place.benchmark}/${place.query}`;
  if (place.section === "schema") return `#schema/${place.table}`;
  return `#${place.section}`;
}

export function samePlace(a: Place, b: Place): boolean {
  return a.section === b.section && a.benchmark === b.benchmark && a.query === b.query && a.table === b.table && a.stats === b.stats;
}

export function labelOf(id: SectionId): string {
  return [...CORE, ...MANAGE].find((item) => item[0] === id)?.[1] ?? id;
}

export function groupOf(id: SectionId): string {
  return GROUPS.find((group) => group[1].includes(id))?.[0] ?? "";
}
