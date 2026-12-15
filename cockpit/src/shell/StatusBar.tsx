import { useState } from "react";
import { Check, CloseCircle, Keyboard, Loader, Undo } from "reicon-react";
import { Kbd } from "../marks";
import type { Place } from "./place";

export type Load = "loading" | "ok" | "error";

const LOAD_TEXT: Record<Load, string> = { loading: "读取中", ok: "已读", error: "没读到" };

function Dot({ name, state }: { name: string; state: Load }) {
  return (
    <span className="st-item st-state" data-s={state} title={`${name}：${LOAD_TEXT[state]}`}>
      {state === "ok" ? <Check size={12} weight="Outline" /> : state === "error" ? <CloseCircle size={12} weight="Outline" /> : <Loader size={12} weight="Outline" />}
      {name} {LOAD_TEXT[state]}
    </span>
  );
}

export function StatusBar({
  place,
  loads,
  rule,
  undoCount,
  onUndo,
  onHelp,
}: {
  place: Place;
  loads: { snapshot: Load; catalog: Load; schema: Load };
  rule: string | null;
  undoCount: number;
  onUndo: () => void;
  onHelp: () => void;
}) {
  const [ruleOpen, setRuleOpen] = useState(false);
  const context = place.section === "schema" ? `表 ${place.table}` : place.section === "stats" ? place.stats : `${place.benchmark} ${place.query}`;
  return (
    <footer className="statusbar">
      <Dot name="快照" state={loads.snapshot} />
      <span className="st-hide-s">
        <Dot name="目录" state={loads.catalog} />
      </span>
      <span className="st-hide-s">
        <Dot name="结构" state={loads.schema} />
      </span>
      <span className="st-grow" />
      <span className="st-item mono">{context}</span>
      {rule && (
        <button type="button" className="st-item" aria-expanded={ruleOpen} onClick={() => setRuleOpen((value) => !value)}>
          这次怎么算数
        </button>
      )}
      <button type="button" className="st-item" onClick={onUndo} disabled={undoCount === 0} title="撤销上一步">
        <Undo size={12} weight="Outline" />
        撤销 {undoCount > 0 ? undoCount : ""}
        <Kbd>u</Kbd>
      </button>
      <button type="button" className="st-item" onClick={onHelp} title="快捷键">
        <Keyboard size={12} weight="Outline" />
        <Kbd>?</Kbd>
      </button>
      {ruleOpen && rule && (
        <div className="rule-pop" role="dialog" aria-label="判定规则" onKeyDown={(event) => event.key === "Escape" && setRuleOpen(false)}>
          <h3>参与路由的判定规则</h3>
          <p>{rule}</p>
        </div>
      )}
    </footer>
  );
}
