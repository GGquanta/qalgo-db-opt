import type { Predicate } from "./types";

export interface CostStep {
  alias: string;
  intermediate: number;
  cout: number;
}

export function costSteps(order: number[], aliases: string[], card: number[], predicates: Predicate[]): CostStep[] {
  if (order.length === 0) return [];
  const index = new Map<string, number>();
  for (const item of predicates) index.set(`${item.i},${item.j}`, item.sel);
  let previous = card[order[0]] ?? 0;
  let total = 0;
  const steps: CostStep[] = [{ alias: aliases[order[0]] ?? String(order[0]), intermediate: previous, cout: 0 }];
  for (let pos = 1; pos < order.length; pos += 1) {
    const next = order[pos];
    let factor = 1;
    for (const earlier of order.slice(0, pos)) {
      const forward = index.get(`${earlier},${next}`);
      const reverse = index.get(`${next},${earlier}`);
      if (forward !== undefined) factor *= forward;
      else if (reverse !== undefined) factor *= reverse;
    }
    previous = previous * (card[next] ?? 0) * factor;
    total += previous;
    steps.push({ alias: aliases[next] ?? String(next), intermediate: previous, cout: total });
  }
  return steps;
}

export function compact(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs >= 1e9 || (abs > 0 && abs < 1e-3)) return value.toExponential(2);
  if (abs >= 1000) return value.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (abs >= 10) return value.toFixed(1);
  return value.toFixed(3);
}

export const GATE_LABEL: Record<string, string> = {
  missing: "默认缺失或超时",
  short: "短于 10 毫秒",
  hint: "提示未生效",
  signature: "签名未通过",
  goo: "与贪心同序",
  slow: "慢于 80%",
  passed: "通过",
};
