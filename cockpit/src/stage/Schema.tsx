import { useLayoutEffect, useRef, useState } from "react";
import { Database, Key2 } from "reicon-react";
import type { CatalogFile, CatalogQuery, SchemaFile, SchemaTable } from "../types";
import { compact } from "../cout";
import { RuleNote } from "../marks";

const NODE_W = 120;
const NODE_H = 36;

function center(table: { x: number; y: number }) {
  return { x: table.x + NODE_W / 2, y: table.y + NODE_H / 2 };
}

export function SchemaView({
  schema,
  catalog,
  tableName,
  query,
  rule,
  onTable,
  onQuery,
}: {
  schema: SchemaFile;
  catalog: CatalogFile;
  tableName: string;
  query: CatalogQuery | null;
  rule: string;
  onTable: (name: string) => void;
  onQuery: (benchmark: "JOB" | "CEB", id: string) => void;
}) {
  const byName = new Map(schema.tables.map((table) => [table.name, table]));
  const selected = byName.get(tableName) ?? schema.tables.find((table) => table.name === "title") ?? schema.tables[0];
  const active = new Set(query?.tables ?? []);
  const focus = query ? active : null;
  const related = catalog.queries.filter((item) => item.tables.includes(selected.name)).slice(0, 24);
  const deskRef = useRef<HTMLDivElement>(null);
  const leader = useSchemaLeader(deskRef, selected);

  return (
    <div>
      <div className="section-head">
        <div>
          <h2>结构</h2>
          <RuleNote text={rule} />
        </div>
      </div>
      <div className="schema-desk" ref={deskRef}>
        {leader && (
          <svg className="schema-leader" viewBox={`0 0 ${leader.w} ${leader.h}`} preserveAspectRatio="none">
            <path d={leader.d} fill="none" stroke="currentColor" strokeWidth="1" />
          </svg>
        )}
        <div className="map-wrap panel dots">
          <svg className="map" viewBox="0 0 1000 540" role="img" aria-label="IMDb 表关系">
            {schema.foreign_keys.map((edge) => {
              const from = byName.get(edge.from);
              const to = byName.get(edge.to);
              if (!from || !to) return null;
              const a = center(from);
              const b = center(to);
              const lit = !focus || (focus.has(edge.from) && focus.has(edge.to));
              return (
                <line
                  key={`${edge.from}.${edge.column}-${edge.to}`}
                  className={lit ? "edge active" : "edge"}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                />
              );
            })}
            {schema.tables.map((table) => {
              const on = selected.name === table.name;
              const dim = focus ? !focus.has(table.name) : false;
              return (
                <g
                  key={table.name}
                  className={dim ? "node dim" : on ? "node on" : "node"}
                  transform={`translate(${table.x} ${table.y})`}
                  role="button"
                  tabIndex={0}
                  aria-label={`${table.name}，${compact(table.rows)} 行`}
                  aria-pressed={on}
                  onClick={() => onTable(table.name)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      onTable(table.name);
                    }
                  }}
                >
                  <rect width={NODE_W} height={NODE_H} rx="6" />
                  <text className="name" x={NODE_W / 2} y="14">
                    {table.name}
                  </text>
                  <text className="rows" x={NODE_W / 2} y="28">
                    {compact(table.rows)}
                  </text>
                </g>
              );
            })}
          </svg>
          <p className="caption map-note">
            {query ? `点亮的是 ${query.benchmark} ${query.id}。` : "21 张表都点亮。"}
            {schema.fk_note}
          </p>
        </div>
        <aside className="plate schema-card">
          <div className="kicker">
            <Database size={14} weight="Outline" />
            {selected.name}
          </div>
          <div className="figure">{compact(selected.rows)}</div>
          <p className="caption">
            JOB {selected.used_by.JOB} 条 · CEB {selected.used_by.CEB} 条。{schema.rows_source}
          </p>
          <ul className="columns">
            {selected.columns.map((column) => (
              <li key={column.name}>
                <i>{column.primary ? <Key2 size={12} weight="Outline" /> : null}</i>
                <b>{column.name}</b>
                <span>{column.type}</span>
              </li>
            ))}
          </ul>
          <div className="query-picks">
            {related.map((item) => (
              <button key={`${item.benchmark}-${item.id}`} type="button" onClick={() => onQuery(item.benchmark, item.id)}>
                {item.benchmark} {item.id}
              </button>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}

function useSchemaLeader(ref: { current: HTMLDivElement | null }, selected: SchemaTable) {
  const [leader, setLeader] = useState<{ w: number; h: number; d: string } | null>(null);
  useLayoutEffect(() => {
    const desk = ref.current;
    if (!desk) return;
    const measure = () => {
      if (desk.getBoundingClientRect().width < 900) {
        setLeader(null);
        return;
      }
      const map = desk.querySelector(".map");
      const card = desk.querySelector(".schema-card");
      if (!map || !card) return;
      const db = desk.getBoundingClientRect();
      const mb = map.getBoundingClientRect();
      const cb = card.getBoundingClientRect();
      const x1 = mb.left - db.left + ((selected.x + NODE_W) * mb.width) / 1000;
      const y1 = mb.top - db.top + ((selected.y + NODE_H / 2) * mb.height) / 540;
      const x2 = cb.left - db.left;
      const y2 = cb.top - db.top + 28;
      const elbow = Math.max(x1, x2 - 8);
      const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} H ${elbow.toFixed(1)} V ${y2.toFixed(1)} H ${x2.toFixed(1)}`;
      setLeader({ w: db.width, h: db.height, d });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(desk);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [ref, selected]);
  return leader;
}
