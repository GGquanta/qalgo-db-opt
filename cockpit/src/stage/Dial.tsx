interface Tick {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  lit: boolean;
}

function ticks(lit: number, total: number): Tick[] {
  const cx = 280;
  const cy = 280;
  return Array.from({ length: total }, (_, index) => {
    const angle = -Math.PI / 2 + index * ((2 * Math.PI) / total);
    const inner = 230;
    const outer = index < lit ? 268 : 246;
    return {
      x1: cx + Math.cos(angle) * inner,
      y1: cy + Math.sin(angle) * inner,
      x2: cx + Math.cos(angle) * outer,
      y2: cy + Math.sin(angle) * outer,
      lit: index < lit,
    };
  });
}

export function Dial({ lit, total, spec }: { lit: number; total: number; spec: string }) {
  const cx = 280;
  const cy = 280;
  const radius = 214;
  const length = 2 * Math.PI * radius * (total > 0 ? lit / total : 0);
  const round = 2 * Math.PI * radius;
  return (
    <svg viewBox="0 0 560 560" role="img" aria-label={`${total} 条里 ${lit} 条进入路由`}>
      {ticks(lit, total).map((tick, index) => (
        <line
          key={index}
          x1={tick.x1}
          y1={tick.y1}
          x2={tick.x2}
          y2={tick.y2}
          stroke={tick.lit ? "#e6d2a2" : "rgba(244,239,230,0.28)"}
          strokeWidth="1.25"
        />
      ))}
      <circle cx={cx} cy={cy} r={radius} fill="none" stroke="rgba(244,239,230,0.12)" strokeWidth="1" />
      <circle
        className="dial-arc"
        cx={cx}
        cy={cy}
        r={radius}
        fill="none"
        stroke="#e6d2a2"
        strokeWidth="1.5"
        strokeDasharray={`${length} ${round}`}
        transform={`rotate(-90 ${cx} ${cy})`}
        style={{ ["--len" as string]: String(length) }}
      />
      <path
        id="dial-spec"
        d="M280,280 m-188,0 a188,188 0 1,1 376,0 a188,188 0 1,1 -376,0"
        fill="none"
      />
      <text fill="rgba(244,239,230,0.45)" fontSize="11" letterSpacing="3.2" fontFamily="Allo, sans-serif">
        <textPath href="#dial-spec">{spec}</textPath>
      </text>
    </svg>
  );
}
