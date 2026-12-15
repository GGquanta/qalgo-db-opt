import { useState } from "react";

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

export function IdleMark({
  label,
  detail,
  action,
  onAction,
}: {
  label: string;
  detail?: string;
  action?: string;
  onAction?: () => void;
}) {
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
    <div className="state">
      <svg className="idle-ring" viewBox="0 0 64 64" aria-hidden="true">
        <circle cx="32" cy="32" r="24" fill="none" stroke="currentColor" strokeWidth="1" />
        {ticks.map((tick, index) => (
          <line key={index} x1={tick.x1} y1={tick.y1} x2={tick.x2} y2={tick.y2} stroke="currentColor" strokeWidth="1" />
        ))}
      </svg>
      <p>{label}</p>
      {detail && <p className="caption">{detail}</p>}
      {action && onAction && (
        <button type="button" className="text-action" onClick={onAction}>
          {action}
        </button>
      )}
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
