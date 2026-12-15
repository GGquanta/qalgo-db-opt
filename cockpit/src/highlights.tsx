import type { ReactNode } from "react";
import { duration, times } from "./format";
import type { Snapshot } from "./types";

type Tone = "done" | "next" | "plan";
const TONE: Record<Tone, string> = { done: "已实现", next: "下一步", plan: "规划" };

function Card({
  no,
  kicker,
  title,
  thesis,
  visual,
  points,
  more,
  action,
  onAction,
}: {
  no: string;
  kicker: string;
  title: string;
  thesis: string;
  visual: ReactNode;
  points: string[];
  more: string;
  action: string;
  onAction: () => void;
}) {
  return (
    <article className="panel hl-card">
      <header className="hl-head">
        <span className="hl-no" aria-hidden="true">
          {no}
        </span>
        <div>
          <div className="kicker">{kicker}</div>
          <h3 className="hl-title">{title}</h3>
        </div>
      </header>
      <p className="hl-thesis">{thesis}</p>
      <div className="hl-visual">{visual}</div>
      <ul className="hl-points">
        {points.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
      <details className="hl-more">
        <summary>为什么这样做</summary>
        <p>{more}</p>
      </details>
      <button type="button" className="key hl-go" onClick={onAction}>
        {action}
      </button>
    </article>
  );
}

function Step({ label, sub, hot }: { label: string; sub: string; hot?: boolean }) {
  return (
    <li className={hot ? "hot" : ""}>
      <b>{label}</b>
      <span>{sub}</span>
    </li>
  );
}

function Road({ tone, label, sub }: { tone: Tone; label: string; sub: string }) {
  return (
    <li className={`road ${tone}`}>
      <span className="road-tag">{TONE[tone]}</span>
      <b>{label}</b>
      <span>{sub}</span>
    </li>
  );
}

export function Highlights({ snapshot, onOpen }: { snapshot: Snapshot; onOpen: (hash: string) => void }) {
  const { job, ceb, host } = snapshot;
  const ratio = job.default_ms > 0 ? job.routed_ms / job.default_ms : 1;
  const skipped = job.catalog_size - job.counts.participating;

  return (
    <section className="highlights" aria-labelledby="hl-h">
      <header className="hl-intro">
        <div>
          <div className="kicker">技术亮点</div>
          <h2 id="hl-h">把连接顺序交给量子启发式退火</h2>
        </div>
        <p>
          查询优化里最难的一步是选连接顺序，它是组合爆炸问题。我们把它写成一个能量函数，让退火类算法去找低能量的解，再用提示写回数据库。下面四张卡，分别说明为什么适用、用了什么、意义在哪、往哪走。
        </p>
      </header>
      <div className="hl-grid">
        <Card
          no="01"
          kicker="适用性与效率"
          title="只在划算的查询上出手"
          thesis={`JOB 总时间由 ${duration(job.default_ms)} 收到 ${duration(job.routed_ms)}，总时间比 ${times(job.speedup)}×。`}
          visual={
            <div className="hl-bars" role="img" aria-label={`默认 ${duration(job.default_ms)}，路由后 ${duration(job.routed_ms)}`}>
              <div>
                <span>默认</span>
                <i style={{ width: "100%" }} />
                <em>{duration(job.default_ms)}</em>
              </div>
              <div>
                <span>路由后</span>
                <i className="win" style={{ width: `${Math.max(2, ratio * 100)}%` }} />
                <em>{duration(job.routed_ms)}</em>
              </div>
            </div>
          }
          points={[
            `${job.counts.participating} / ${job.catalog_size} 条进入路由，其余 ${skipped} 条保持默认，不冒险。`,
            "按闸门筛选：太短的、签名不一致的、预估比默认慢的，都不参与。",
            `CEB 同口径总时间比 ${times(ceb.speedup)}×，去掉 q80 是 ${times(snapshot.ceb_without_q80)}×，两个基准都如实记录。`,
          ]}
          more="连接数多、顺序空间大的查询，才有被改写的价值。路由器只在这类查询上提交提示，把回退风险压在闸门之外，所以能同时拿到大幅提速和稳定性。"
          action="看统计"
          onAction={() => onOpen("stats/JOB")}
        />
        <Card
          no="02"
          kicker="QAIA 概念与创新点"
          title="量子启发式 Ising 求解器"
          thesis="QAIA 是在经典硬件上运行、借鉴量子退火与相干 Ising 机思想的一类求解算法。本项目用到 SimCIM、bSB、dSB 三种。"
          visual={
            <ol className="hl-flow" aria-label="求解流程">
              <Step label="统计" sub="基数/选择率" />
              <Step label="QUBO" sub="三段变量" />
              <Step label="QAIA" sub="SimCIM · bSB · dSB" hot />
              <Step label="解码" sub="连接顺序" />
              <Step label="写回" sub="Leading 提示" />
            </ol>
          }
          points={[
            "无需量子硬件：同一份 QUBO，今天用 QAIA 在 CPU 上求解。",
            "变量按“关系、谓词、松弛”分段，把过滤谓词也编进能量函数。",
            `并行多次读出（${host.reads} 次 × ${host.steps} 步），用多条候选换稳定。`,
          ]}
          more="QAIA 把问题当作一组相互耦合的“自旋”，让它们沿着能量下降的方向演化，最后读出低能量状态。和穷举、动态规划相比，规模增大时代价增长更平缓，也更适合批量并行。"
          action="看流程回放"
          onAction={() => onOpen("flow/JOB/q27")}
        />
        <Card
          no="03"
          kicker="退火算法的意义"
          title="把优化问题写成能量地形"
          thesis="连接顺序的搜索空间随表数成阶乘增长。退火类方法不逐个枚举，而是在整张能量地形上整体下降。"
          visual={
            <svg className="hl-energy" viewBox="0 0 240 80" role="img" aria-label="能量地形示意：沿曲线下降到低能量处">
              <path d="M0 22 C30 6 50 54 80 40 C105 28 120 66 150 52 C175 40 190 70 240 60" fill="none" stroke="var(--line-strong)" strokeWidth="1.5" />
              <path d="M0 22 C30 6 50 54 80 40 C105 28 120 66 150 52" fill="none" stroke="var(--accent)" strokeWidth="2" strokeDasharray="4 4" />
              <circle cx="150" cy="52" r="5" fill="var(--accent)" />
              <circle cx="0" cy="22" r="3" fill="var(--faint)" />
              <text x="156" y="46" fontSize="9" fill="var(--accent-deep)" fontFamily="var(--font-mono)">
                低能量 = 好顺序
              </text>
            </svg>
          }
          points={[
            "与退火硬件同构：同一套 QUBO 可以原样交给量子退火机。",
            "统一的目标函数：基数、选择率、过滤谓词都进同一个式子。",
            "能跳出局部最优：不像贪心那样一步定终身。",
          ]}
          more="数据库里的连接顺序、索引选择、物化视图选择，本质都是带约束的组合优化。能写成 QUBO，就能共用一个求解层。这是把查询优化接到量子计算路线上的关键一步。"
          action="看变量带"
          onAction={() => onOpen("flow/JOB/q27")}
        />
        <Card
          no="04"
          kicker="未来应用与部署"
          title="从离线验证走向在线路由"
          thesis="结果以提示的形式写回，不改动数据库引擎，因此可以逐步放量、随时回退。"
          visual={
            <ul className="hl-road" aria-label="路线">
              <Road tone="done" label="路由与闸门" sub="按查询择优，Leading 提示写回" />
              <Road tone="next" label="过滤相关进矩阵" sub="让采样看见动态规划已看见的顺序" />
              <Road tone="next" label="按形状缓存 Leading" sub="同形查询只采样一次" />
              <Road tone="plan" label="退火硬件" sub="同一 QUBO 交给硬件，单独记账" />
            </ul>
          }
          points={[
            "以旁路服务部署：优化器读统计，输出提示，数据库照常执行。",
            "灰度上线：闸门不通过就回到默认计划。",
            "求解层可换：CPU 上的 QAIA 与退火硬件共用同一接口。",
          ]}
          more="这是路线，不是已承诺的指标。硬件上的读数与现在的总时间不是同一口径，会单独记，不并入这一版的数字。"
          action="看边界与下一步"
          onAction={() => onOpen("boundary")}
        />
      </div>
    </section>
  );
}
