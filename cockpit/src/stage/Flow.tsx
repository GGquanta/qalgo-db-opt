import { useState } from "react";
import { Check, CloseCircle } from "reicon-react";
import { duration, methodName, times } from "../format";
import { Panel, RuleNote } from "../marks";
import type { CatalogQuery } from "../types";
import { JoinPlayer } from "./JoinTree";
import { QuboBand } from "./QuboBand";
import { replayModel } from "./replay";

const PHASES = [
  ["统计", "基数与选择率进入代价。变量数不随表行数增长。"],
  ["QUBO", "关系、谓词、松弛三段变量，只回放解码后的顺序。"],
  ["采样", "读数 64，步数 80，种子 0。页面不补没有保存的比特轨迹。"],
  ["写回", "提示按别名序写成 Leading。扫描和连接算子仍由 PostgreSQL 决定。"],
  ["验收", "五道闸都通过才进入路由，否则留在默认计划。"],
] as const;

export function Flow({ query, rule }: { query: CatalogQuery; rule: string }) {
  const model = replayModel(query);
  const [step, setStep] = useState(0);
  const method = query.methods.find((item) => item.name === query.played) ?? null;
  const speed = query.replay?.speedup ?? method?.speedup ?? null;
  const defaultMs = query.replay?.default_ms ?? query.default_ms;
  const gates = [
    ["默认 ≥ 10 毫秒", defaultMs != null && defaultMs >= 10],
    ["提示生效", method ? method.hint_ok === true : query.replay?.route === "hit"],
    ["签名一致", method ? method.same_result === true : query.replay?.route === "hit"],
    ["不同于贪心", method ? !method.same_goo : query.replay?.label !== "goo"],
    ["速度 ≥ 80%", speed != null && speed >= 0.8],
  ] as const;
  const passed = gates.filter((item) => item[1]).length;

  const names = model.names;
  const last = Math.max(names.length - 1, 0);
  const phase = last === 0 ? 0 : Math.min(4, Math.round((step / last) * 4));
  return (
    <div className="grid">
      <div className="section-head">
        <div>
          <h2>
            流程 · <span className="mono">{query.benchmark} {query.id}</span>
          </h2>
          <RuleNote text={rule} />
        </div>
        <span className="badge">{query.played ? methodName(query.played) : "默认计划"}</span>
      </div>
      <Panel title="五段流水线" desc="播放连接顺序，流水线停在对应阶段。">
        <ol className="pipeline" aria-label="流程阶段">
          {PHASES.map((item, index) => (
            <li key={item[0]} className={index < phase ? "done" : index === phase ? "on" : ""} aria-current={index === phase ? "step" : undefined}>
              <span className="pipe-no mono">{index + 1}</span>
              <span className="pipe-name">{item[0]}</span>
            </li>
          ))}
        </ol>
        <p className="caption process-copy">
          {PHASES[phase][1]}
          {phase === 0
            ? ` ${query.aliases.length} 个关系，${query.predicates.length} 个非 1 选择率。`
            : phase === 1
              ? ` 关系块 ${query.qubo.V}，谓词块 ${query.qubo.PRED}，松弛块 ${query.qubo.SLACK}。`
              : phase === 4
                ? ` 默认 ${defaultMs == null ? "—" : duration(defaultMs)}${speed == null ? "" : `，倍数 ${times(speed)}`}。`
                : ""}
        </p>
      </Panel>
      <section className="grid two">
        <Panel title="连接顺序回放" desc="按解码后的别名顺序一步步加入。">
          <JoinPlayer
            names={model.names}
            steps={model.steps}
            operators={model.operators}
            leading={model.leading}
            resetKey={`${query.benchmark}-${query.id}-flow`}
            onStep={setStep}
          />
        </Panel>
        <div className="grid">
          <Panel title="变量带" desc="每一列是一个连接步。">
            <QuboBand query={query} step={step} />
          </Panel>
          <Panel title="五道闸" desc={`通过 ${passed} / 5。全部通过才进入路由。`}>
            <ul className="gate-list">
              {gates.map(([label, on]) => (
                <li key={label} className={on ? "pass" : "stop"}>
                  {on ? <Check size={14} weight="Outline" /> : <CloseCircle size={14} weight="Outline" />}
                  <span>{label}</span>
                  <b>{on ? "通过" : "未过"}</b>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </section>
    </div>
  );
}
