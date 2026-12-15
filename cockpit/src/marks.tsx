import { useState, type ReactNode } from "react";
import { times } from "./format";

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

export function Panel({
  title,
  desc,
  actions,
  children,
  className = "",
  fold,
  bodyClass = "",
}: {
  title: ReactNode;
  desc?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  fold?: { open: boolean; onToggle: () => void };
  bodyClass?: string;
}) {
  const open = fold ? fold.open : true;
  return (
    <section className={`panel ${className}`}>
      <header className="panel-head">
        <div>
          <h3 className="panel-title">{title}</h3>
          {desc && <p className="panel-desc">{desc}</p>}
        </div>
        <div className="panel-actions">
          {actions}
          {fold && (
            <button type="button" className="text-link" aria-expanded={open} onClick={fold.onToggle}>
              {open ? "收起" : "展开"}
            </button>
          )}
        </div>
      </header>
      {open && <div className={`panel-body ${bodyClass}`}>{children}</div>}
    </section>
  );
}

export function Metric({
  label,
  value,
  unit,
  note,
  tip,
}: {
  label: string;
  value: ReactNode;
  unit?: string;
  note?: ReactNode;
  tip?: string;
}) {
  return (
    <span className="metric">
      <span className="metric-label">
        {label}
        {tip && (
          <span className="info" tabIndex={0} data-tip={tip} aria-label={tip}>
            i
          </span>
        )}
      </span>
      <span className="metric-value">
        {value}
        {unit && <span className="metric-unit">{unit}</span>}
      </span>
      {note && <span className="metric-note">{note}</span>}
    </span>
  );
}

export function Missing({ why = "这条记录里没有这个读数" }: { why?: string }) {
  return (
    <span className="miss" title={why}>
      无记录
    </span>
  );
}

export function Skeleton({ lines = 3, height = 14 }: { lines?: number; height?: number }) {
  return (
    <div className="skel-panel" aria-hidden="true">
      {Array.from({ length: lines }, (_, index) => (
        <span key={index} className="skel" style={{ height, width: `${index === lines - 1 ? 60 : 100 - (index % 3) * 8}%` }} />
      ))}
    </div>
  );
}

export function SkeletonView({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="grid">
      <span className="skel" style={{ height: 32, width: 220 }} />
      <div className="grid two">
        <div className="panel">
          <Skeleton lines={5} height={16} />
        </div>
        <div className="panel">
          <Skeleton lines={5} height={16} />
        </div>
      </div>
      <div className="panel">
        <Skeleton lines={6} height={14} />
      </div>
    </div>
  );
}

function Ring() {
  const ticks = Array.from({ length: 8 }, (_, index) => {
    const angle = -Math.PI / 2 + index * (Math.PI / 4);
    return {
      x1: 32 + Math.cos(angle) * 22,
      y1: 32 + Math.sin(angle) * 22,
      x2: 32 + Math.cos(angle) * 28,
      y2: 32 + Math.sin(angle) * 28,
    };
  });
  return (
    <svg className="idle-ring" viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="24" fill="none" stroke="currentColor" strokeWidth="1.5" />
      {ticks.map((tick, index) => (
        <line key={index} x1={tick.x1} y1={tick.y1} x2={tick.x2} y2={tick.y2} stroke="currentColor" strokeWidth="1.5" />
      ))}
    </svg>
  );
}

export function ErrorState({ title, detail, action = "重新读取", onAction }: { title: string; detail?: string; action?: string; onAction?: () => void }) {
  return (
    <div className="state err" role="alert">
      <Ring />
      <p className="state-title">{title}</p>
      {detail && <p className="caption">{detail}</p>}
      {onAction && (
        <button type="button" className="text-action primary" onClick={onAction}>
          {action}
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, detail, action, onAction }: { title: string; detail?: string; action?: string; onAction?: () => void }) {
  return (
    <div className="edge" role="status">
      <p>{title}</p>
      {detail && <p className="caption">{detail}</p>}
      {action && onAction && (
        <button type="button" className="text-action" onClick={onAction}>
          {action}
        </button>
      )}
    </div>
  );
}

export function IdleMark({ label, detail, action, onAction }: { label: string; detail?: string; action?: string; onAction?: () => void }) {
  return (
    <div className="state">
      <Ring />
      <p className="state-title">{label}</p>
      {detail && <p className="caption">{detail}</p>}
      {action && onAction && (
        <button type="button" className="text-action primary" onClick={onAction}>
          {action}
        </button>
      )}
    </div>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div className="toggles" role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>
          {text}
        </button>
      ))}
    </div>
  );
}

const RAMP: [number, string, string][] = [
  [0.95, "▾", "bad"],
  [1.05, "·", "flat"],
  [1.5, ":", "low"],
  [3, "+", "mid"],
  [8, "#", "high"],
  [Infinity, "@", "peak"],
];

export function SignalStrip({ rows, onOpen }: { rows: { id: string; speedup: number }[]; onOpen: (id: string) => void }) {
  return (
    <div className="signal-strip" role="group" aria-label="JOB 每条查询的速度比，字符越密越快">
      {rows.map((row) => {
        const step = RAMP.find((item) => row.speedup < item[0]) ?? RAMP[RAMP.length - 1];
        return (
          <button
            key={row.id}
            type="button"
            className={`cell ${step[2]}`}
            title={`${row.id}  ${times(row.speedup)}×`}
            aria-label={`${row.id} ${times(row.speedup)}×`}
            onClick={() => onOpen(row.id)}
          >
            {step[1]}
          </button>
        );
      })}
    </div>
  );
}

export function Proportion({ ratio }: { ratio: number }) {
  const over = ratio > 1;
  const width = over ? 100 : Math.max(0, Math.min(1, ratio)) * 100;
  return (
    <span className="proportion" aria-hidden="true">
      <i className={over ? "over" : ""} style={{ width: `${width}%` }} />
    </span>
  );
}

export function RuleNote({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rule-note">
      <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        {open ? "收起判定规则" : "这次怎么算数"}
      </button>
      {open && <p className="rule-line">{text}</p>}
    </div>
  );
}

export function speedTick(speed: number | null): { width: number; tone: "ink" | "slow" | "none" } {
  if (speed == null || !Number.isFinite(speed)) return { width: 0, tone: "none" };
  return {
    width: Math.min(24, Math.max(4, (speed / 4) * 24)),
    tone: speed >= 1 ? "ink" : "slow",
  };
}
