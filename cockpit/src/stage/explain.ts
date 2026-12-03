import type { ExplainNode } from "../types";

function aliasesOf(node: ExplainNode): string[] {
  const own = node.alias ? [node.alias] : [];
  return [...own, ...node.children.flatMap(aliasesOf)];
}

export function operatorAt(node: ExplainNode | null, prefix: string[]): string | null {
  if (!node || prefix.length < 2) return null;
  const target = new Set(prefix);
  let found: string | null = null;
  const walk = (current: ExplainNode) => {
    const names = aliasesOf(current);
    if (current.children.length > 0 && names.length === target.size && names.every((name) => target.has(name))) {
      found = current.node;
    }
    current.children.forEach(walk);
  };
  walk(node);
  return found;
}
