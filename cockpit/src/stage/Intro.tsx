import { Atom, Cpu, Database } from "reicon-react";
import type { ReactNode } from "react";

const POINTS: { title: string; text: string; icon: ReactNode }[] = [
  {
    title: "查询优化",
    text: "多表查询的代价取决于连接顺序。顺序组合随表数阶乘增长，路由器只替换预计更快的那一部分。",
    icon: <Database size={20} weight="Outline" />,
  },
  {
    title: "QAIA 方案",
    text: "把顺序写成 QUBO，用 SimCIM、bSB、dSB 在 CPU 上演化 Ising 自旋，读出低能量的连接顺序。",
    icon: <Cpu size={20} weight="Outline" />,
  },
  {
    title: "量子计算",
    text: "QAIA 借鉴量子退火与相干伊辛机。同一份能量函数可以交给量子退火机，这里的求解在 CPU 上完成。",
    icon: <Atom size={20} weight="Outline" />,
  },
];

export function Intro({ onOpen }: { onOpen: (hash: string) => void }) {
  return (
    <section className="panel intro-hero" aria-labelledby="intro-h">
      <div className="intro-head">
        <div>
          <p className="kicker">项目背景</p>
          <h1 id="intro-h">用量子启发式退火选择连接顺序</h1>
        </div>
        <a className="intro-credit" href="https://ai-squad.qubitlab.cc/" target="_blank" rel="noreferrer">
          <span className="intro-mark">
            <img src="/brand/ai-squad.svg" width={36} height={36} alt="" />
          </span>
          <span>
            <b>AI 研究小组</b>
            <small>中科国光 · GGQUANTA</small>
          </span>
          <svg className="intro-credit-go" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d="M5 11 L11 5 M7.25 5 H11 V8.75" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </a>
      </div>
      <p className="intent">
        点一根刻度，打开那条 JOB 查询。左右的数字分别去
        <button type="button" onClick={() => onOpen("result")}>
          结果
        </button>
        、
        <button type="button" onClick={() => onOpen("stats/JOB")}>
          统计
        </button>
        和冻结的 q7。
      </p>
      <p className="intro-lead">
        这个演示记录一套关系库查询优化：把连接顺序写成能量函数，用 QAIA 求出候选顺序，再以 Leading 提示写回 PostgreSQL。不改数据库引擎。下面是 JOB 与 CEB 的冻结记录。
      </p>
      <ul className="intro-points">
        {POINTS.map((point) => (
          <li key={point.title}>
            <span className="intro-icon" aria-hidden="true">
              {point.icon}
            </span>
            <span>
              <b>{point.title}</b>
              {point.text}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
