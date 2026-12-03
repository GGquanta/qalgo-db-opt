import { costSteps } from "../cout";
import type { CatalogQuery } from "../types";
import { operatorAt } from "./explain";

export function replayModel(query: CatalogQuery) {
  const order = query.order ?? [];
  const names = order.map((index) => query.aliases[index] ?? String(index));
  const steps = order.length ? costSteps(order, query.aliases, query.card, query.predicates) : [];
  const operators = names.map((_, index) => operatorAt(query.explain, names.slice(0, index + 1)));
  return { names, steps, operators, leading: query.leading };
}
