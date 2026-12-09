import { useState } from "react";
import { duration, methodName, times } from "../format";
import { RuleNote } from "../marks";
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

  const names = model.names;
  const last = Math.max(names.length - 1, 0);
  const phase = last === 0 ? 0 : Math.min(4, Math.round((step / last) * 4));
  return (
    <div className="grid">
      <div className="section-head">
        <div>
          <h2>
            流程 · {query.benchmark} {query.id}
          </h2>
            <RuleNote text={rule} />
        </div>
        <span className="caption">{query.played ? methodName(query.played) : "默认计划"}</span>
      </div>
      <div>
        <div className="process" aria-hidden="true">
          {PHASES.map((item, index) => (
            <i key={item[0]} className={index === phase ? "on" : ""} />
          ))}
        </div>
        <div className="process-labels">
          {PHASES.map((item, index) => (
            <span key={item[0]} className={index === phase ? "on" : ""}>
              {item[0]}
            </span>
          ))}
        </div>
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
      </div>
      <section className="grid two">
        <article className="plate">
          <JoinPlayer
            names={model.names}
            steps={model.steps}
            operators={model.operators}
            leading={model.leading}
            resetKey={`${query.benchmark}-${query.id}-flow`}
            onStep={setStep}
          />
        </article>
        <article className="plate">
          <div className="kicker">变量带</div>
          <QuboBand query={query} step={step} />
          <div className="gates">
            {gates.map(([label, on]) => (
              <span key={label} className={on ? "on" : ""}>
                {label}
              </span>
            ))}
          </div>
        </article>
      </section>
    </div>
  );
}
