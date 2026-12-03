import { useState } from "react";
import { Cpu } from "reicon-react";
import { duration, methodName, times } from "../format";
import type { CatalogQuery } from "../types";
import { JoinPlayer } from "./JoinTree";
import { QuboBand } from "./QuboBand";
import { replayModel } from "./replay";

export function Flow({ query }: { query: CatalogQuery }) {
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

  return (
    <div className="grid">
      <div className="section-head">
        <h2>
          流程 · {query.benchmark} {query.id}
        </h2>
        <span className="caption">{query.played ? methodName(query.played) : "默认计划"}</span>
      </div>
      <div className="flow flow-five">
        <article className="step">
          <div className="kicker">01 统计</div>
          <strong>基数与选择率</strong>
          <p>
            {query.aliases.length} 个关系，{query.predicates.length} 个非 1 选择率。变量数 {query.qubo.V + query.qubo.PRED + query.qubo.SLACK}，不随表行数增长。
          </p>
        </article>
        <article className="step">
          <div className="kicker">
            <Cpu size={14} weight="Outline" /> 02 QUBO
          </div>
          <strong>左深顺序</strong>
          <p>
            关系块 {query.qubo.V}，谓词块 {query.qubo.PRED}，松弛块 {query.qubo.SLACK}。连接步 {query.qubo.J}。
          </p>
        </article>
        <article className="step">
          <div className="kicker">03 采样</div>
          <strong>SimCIM / bSB / dSB</strong>
          <p>读数 64，步数 80，种子 0。页面只回放解码后的顺序。</p>
        </article>
        <article className="step">
          <div className="kicker">04 写回</div>
          <strong>Leading</strong>
          <p>{query.leading ? "提示按别名序写回，扫描和连接算子仍由 PostgreSQL 决定。" : "这条查询没有写回顺序。"}</p>
        </article>
        <article className="step">
          <div className="kicker">05 验收</div>
          <strong>{query.gate === "passed" ? "进入路由" : "留在默认"}</strong>
          <p>
            默认 {defaultMs == null ? "—" : duration(defaultMs)}
            {speed == null ? "" : `，倍数 ${times(speed)}`}
          </p>
        </article>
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
