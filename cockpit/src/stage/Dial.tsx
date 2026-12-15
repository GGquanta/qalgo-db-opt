import { useState } from "react";
import { times } from "../format";

export interface DialQuery {
  id: string;
  speedup: number;
  lit: boolean;
}

function angleOf(index: number, total: number): number {
  return -Math.PI / 2 + index * ((2 * Math.PI) / total);
}

function point(angle: number, radius: number): { x: number; y: number } {
  return { x: 280 + Math.cos(angle) * radius, y: 280 + Math.sin(angle) * radius };
}

function wedge(index: number, total: number): string {
  const angle = angleOf(index, total);
  const half = (1.5 * Math.PI) / 180;
  const inner = point(angle - half, 216);
  const outerA = point(angle - half, 276);
  const outerB = point(angle + half, 276);
  const innerB = point(angle + half, 216);
  return `M ${inner.x.toFixed(2)} ${inner.y.toFixed(2)} L ${outerA.x.toFixed(2)} ${outerA.y.toFixed(2)} L ${outerB.x.toFixed(2)} ${outerB.y.toFixed(2)} L ${innerB.x.toFixed(2)} ${innerB.y.toFixed(2)} Z`;
}

export function Dial({
  queries,
  spec,
  draw,
  onOpen,
}: {
  queries: DialQuery[];
  spec: string;
  draw: boolean;
  onOpen: (id: string) => void;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const total = queries.length;
  const lit = queries.filter((item) => item.lit).length;
  const length = 2 * Math.PI * 214 * (total > 0 ? lit / total : 0);
  const round = 2 * Math.PI * 214;
  const active = hover == null ? null : queries[hover];

  return (
    <div className="dial">
      <svg viewBox="0 0 560 560" role="img" aria-label={`${total} 条里 ${lit} 条进入路由`}>
        {queries.map((item, index) => {
          const angle = angleOf(index, total);
          const outer = item.lit ? 268 : 244;
          const start = point(angle, 232);
          const end = point(angle, outer);
          const heavy = index % 10 === 0;
          const hot = hover === index;
          return (
            <line
              key={item.id}
              x1={start.x}
              y1={start.y}
              x2={end.x}
              y2={end.y}
              stroke={hot ? "var(--ink)" : item.lit ? (item.speedup >= 1 ? "var(--accent)" : "var(--bad)") : "var(--line-strong)"}
              strokeWidth={heavy ? 1.75 : item.lit ? 1.25 : 1}
            />
          );
        })}
        <circle cx="280" cy="280" r="214" fill="none" stroke="var(--line)" strokeWidth="1" />
        <circle
          className={draw ? "dial-arc draw" : "dial-arc"}
          cx="280"
          cy="280"
          r="214"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2"
          strokeDasharray={`${length} ${round}`}
          transform="rotate(-90 280 280)"
          style={{ ["--len" as string]: String(length) }}
          onAnimationEnd={(event) => {
            if (event.animationName === "draw") sessionStorage.setItem("qaia-dial-drawn", "1");
          }}
        />
        <path id="dial-spec" d="M280,280 m-188,0 a188,188 0 1,1 376,0 a188,188 0 1,1 -376,0" fill="none" />
        <text fill="var(--faint)" fontSize="11" letterSpacing="0" fontFamily="var(--font-mono)">
          <textPath href="#dial-spec">{spec}</textPath>
        </text>
        {queries.map((item, index) => (
          <path
            key={item.id}
            className="tick-wedge"
            d={wedge(index, total)}
            role="button"
            tabIndex={0}
            aria-label={`${item.id} ${times(item.speedup)}×`}
            onMouseEnter={() => setHover(index)}
            onMouseLeave={() => setHover((current) => (current === index ? null : current))}
            onFocus={() => setHover(index)}
            onBlur={() => setHover((current) => (current === index ? null : current))}
            onClick={() => onOpen(item.id)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onOpen(item.id);
              }
            }}
          />
        ))}
      </svg>
      {active && hover != null && (
        <span className="tick-tip" style={tipStyle(hover, total, queries[hover].lit)}>
          {active.id}{"  "}
          {times(active.speedup)}×
        </span>
      )}
    </div>
  );
}

function tipStyle(index: number, total: number, lit: boolean): { left: string; top: string } {
  const angle = angleOf(index, total);
  const outer = lit ? 268 : 244;
  let radius = (outer + 8) / 560;
  let x = 0.5 + Math.cos(angle) * radius;
  let y = 0.5 + Math.sin(angle) * radius;
  if (x < 0.14 || x > 0.86 || y < 0.14 || y > 0.86) {
    radius = (232 - 36) / 560;
    x = 0.5 + Math.cos(angle) * radius;
    y = 0.5 + Math.sin(angle) * radius;
  }
  return { left: `${x * 100}%`, top: `${y * 100}%` };
}

export function dialQueries(rows: { query: string; speedup: number; bucket: string }[]): DialQuery[] {
  return [...rows]
    .sort((a, b) => Number(a.query.slice(1)) - Number(b.query.slice(1)))
    .map((row) => ({
      id: row.query,
      speedup: row.speedup,
      lit: row.bucket === "faster" || row.bucket === "slower",
    }));
}

export function dialShouldDraw(): boolean {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
  return sessionStorage.getItem("qaia-dial-drawn") !== "1";
}
