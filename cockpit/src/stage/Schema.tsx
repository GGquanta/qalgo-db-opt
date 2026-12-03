import { Database, Key2 } from "reicon-react";
import type { CatalogFile, CatalogQuery, SchemaFile } from "../types";
import { compact } from "../cout";

function center(table: { x: number; y: number }) {
  return { x: table.x + 58, y: table.y + 18 };
}

export function SchemaView({
  schema,
  catalog,
  tableName,
  query,
  onTable,
  onQuery,
}: {
  schema: SchemaFile;
  catalog: CatalogFile;
  tableName: string;
  query: CatalogQuery | null;
  onTable: (name: string) => void;
  onQuery: (benchmark: "JOB" | "CEB", id: string) => void;
}) {
  const byName = new Map(schema.tables.map((table) => [table.name, table]));
  const selected = byName.get(tableName) ?? schema.tables.find((table) => table.name === "title") ?? schema.tables[0];
  const active = new Set(query?.tables ?? []);
  const focus = query ? active : null;
  const related = catalog.queries.filter((item) => item.tables.includes(selected.name)).slice(0, 24);

  return (
    <div className="schema-desk">
      <div className="map-wrap">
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
                onClick={() => onTable(table.name)}
              >
                <rect width="116" height="36" />
                <text x="58" y="23">
                  {table.name}
                </text>
              </g>
            );
          })}
        </svg>
        <p className="caption">
          {query ? `点亮的是 ${query.benchmark} ${query.id}。` : "21 张表都点亮。"}
          {schema.fk_note}
        </p>
      </div>
      <aside className="plate schema-card">
        <div className="kicker">
          <Database size={14} weight="Outline" />
          {selected.name}
        </div>
        <div className="figure" style={{ fontSize: 36 }}>
          {compact(selected.rows)}
        </div>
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
  );
}
