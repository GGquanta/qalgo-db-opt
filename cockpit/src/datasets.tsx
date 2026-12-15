import { useMemo, type ReactNode } from "react";
import { Panel, RuleNote } from "./marks";
import { times } from "./format";
import type { Bench } from "./shell/place";
import type { CatalogFile, CatalogQuery, Snapshot, Workload } from "./types";

interface Facts {
  name: Bench;
  full: string;
  tagline: string;
  about: string;
  source: ReactNode;
  traits: string[];
  role: string;
}

const FACTS: Record<Bench, Facts> = {
  JOB: {
    name: "JOB",
    full: "Join Order Benchmark",
    tagline: "专为暴露连接顺序选错而设计",
    about:
      "由 Leis 等人在《How Good Are Query Optimizers, Really?》（PVLDB 2015）中提出。查询跑在 2013 年的 IMDb 真实数据上，表多、连接多、数据分布不均匀，优化器靠均匀假设估基数，很容易选错顺序。",
    source: (
      <>
        查询与建表脚本来自 <a href="https://github.com/gregrahn/join-order-benchmark">gregrahn/join-order-benchmark</a>，论文见{" "}
        <a href="https://doi.org/10.14778/2850583.2850594">PVLDB 9(3)</a>。
      </>
    ),
    traits: ["真实数据，非合成", "多表连接，写法固定", "业界最常用的连接顺序基准"],
    role: "主基准。冻结六条和总时间比都从它出发。",
  },
  CEB: {
    name: "CEB",
    full: "Cardinality Estimation Benchmark",
    tagline: "同一份 IMDb，换一批更多样的查询",
    about:
      "基数估计基准，同样建立在 IMDb 数据上，由模板批量生成查询，谓词与连接形状比 JOB 更分散。这里取的是 QDBO 论文仓库里整理好的一份查询集。",
    source: (
      <>
        查询集来自 <a href="https://github.com/ihanwen99/VLDB26-QDBO">VLDB26-QDBO</a> 仓库的固定提交，不随上游变动。
      </>
    ),
    traits: ["与 JOB 共用同一份数据", "谓词与形状更分散", "用来检验结论是否只对 JOB 成立"],
    role: "对照基准。用来看路由在另一批查询上是否同样成立，q80 单独说明。",
  },
};

function shape(rows: CatalogQuery[]) {
  const sizes = rows.map((row) => row.relations.length).sort((a, b) => a - b);
  const tables = new Set(rows.flatMap((row) => row.tables));
  const hist = new Map<number, number>();
  sizes.forEach((n) => hist.set(n, (hist.get(n) ?? 0) + 1));
  return {
    count: rows.length,
    min: sizes[0] ?? 0,
    max: sizes[sizes.length - 1] ?? 0,
    median: sizes.length ? sizes[Math.floor(sizes.length / 2)] : 0,
    tables: tables.size,
    hist: [...hist.entries()].sort((a, b) => a[0] - b[0]),
  };
}

function Hist({ data }: { data: [number, number][] }) {
  const top = Math.max(1, ...data.map((d) => d[1]));
  return (
    <div className="ds-hist" role="img" aria-label={`关系数分布：${data.map(([n, c]) => `${n} 张 ${c} 条`).join("，")}`}>
      {data.map(([n, c]) => (
        <div key={n} title={`${n} 张表 · ${c} 条`}>
          <i style={{ height: `${Math.max(6, (c / top) * 100)}%` }} />
          <span>{n}</span>
        </div>
      ))}
    </div>
  );
}

function Card({ facts, rows, work, onOpen }: { facts: Facts; rows: CatalogQuery[]; work: Workload; onOpen: (hash: string) => void }) {
  const s = useMemo(() => shape(rows), [rows]);
  return (
    <article className="panel ds-card">
      <header className="ds-head">
        <span className="ds-tag">{facts.name}</span>
        <div>
          <h3>{facts.full}</h3>
          <p>{facts.tagline}</p>
        </div>
      </header>
      <p className="ds-about">{facts.about}</p>
      <dl className="ds-facts">
        <div>
          <dt>目录收录</dt>
          <dd>{work.catalog_size} 条</dd>
        </div>
        <div>
          <dt>实际测过</dt>
          <dd>{work.measured} 条</dd>
        </div>
        <div>
          <dt>每条涉及表数</dt>
          <dd>
            {s.min}–{s.max} 张
          </dd>
        </div>
        <div>
          <dt>用到的表</dt>
          <dd>{s.tables} 张</dd>
        </div>
      </dl>
      <div className="ds-chart">
        <div className="kicker">每条查询的表数分布（中位数 {s.median} 张）</div>
        <Hist data={s.hist} />
      </div>
      <ul className="hl-points">
        {facts.traits.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
      <p className="ds-source">{facts.source}</p>
      <p className="ds-role">
        <b>在本项目中：</b>
        {facts.role}总时间比 <b>{times(work.speedup)}×</b>，{work.counts.participating} 条进入路由。
      </p>
      <div className="ds-actions">
        <button type="button" className="key" onClick={() => onOpen(`query/${facts.name}/${facts.name === "JOB" ? "q27" : "q1"}`)}>
          浏览查询
        </button>
        <button type="button" className="key" onClick={() => onOpen(`stats/${facts.name}`)}>
          看统计
        </button>
      </div>
    </article>
  );
}

export function Datasets({ snapshot, catalog, onOpen }: { snapshot: Snapshot; catalog: CatalogFile; onOpen: (hash: string) => void }) {
  const job = catalog.queries.filter((q) => q.benchmark === "JOB");
  const ceb = catalog.queries.filter((q) => q.benchmark === "CEB");
  return (
    <div className="reading ds-page">
      <div className="section-head">
        <div>
          <h2>数据集</h2>
          <RuleNote text={snapshot.rule} />
        </div>
      </div>
      <p className="prose">
        实验用两套查询基准：JOB 与 CEB。它们共用同一份 IMDb 电影数据（21 张表），区别在查询。JOB 是业界公认的“难题集”，CEB 用来确认结论不是只对 JOB 成立。
      </p>
      <div className="ds-grid">
        <Card facts={FACTS.JOB} rows={job} work={snapshot.job} onOpen={onOpen} />
        <Card facts={FACTS.CEB} rows={ceb} work={snapshot.ceb} onOpen={onOpen} />
      </div>
      <Panel title="并排比较" desc="口径相同的几项放在一起。">
        <div className="table-wrap flat">
          <table className="ds-compare">
            <thead>
              <tr>
                <th>项目</th>
                <th>JOB</th>
                <th>CEB</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>数据来源</td>
                <td>IMDb 2013 快照</td>
                <td>同一份 IMDb 快照</td>
              </tr>
              <tr>
                <td>查询来源</td>
                <td>gregrahn/join-order-benchmark</td>
                <td>VLDB26-QDBO 仓库</td>
              </tr>
              <tr>
                <td>目录 / 实测</td>
                <td>
                  {snapshot.job.catalog_size} / {snapshot.job.measured}
                </td>
                <td>
                  {snapshot.ceb.catalog_size} / {snapshot.ceb.measured}
                </td>
              </tr>
              <tr>
                <td>进入路由</td>
                <td>{snapshot.job.counts.participating}</td>
                <td>{snapshot.ceb.counts.participating}</td>
              </tr>
              <tr>
                <td>总时间比</td>
                <td>{times(snapshot.job.speedup)}×</td>
                <td>{times(snapshot.ceb.speedup)}×</td>
              </tr>
              <tr>
                <td>用途</td>
                <td>主基准</td>
                <td>对照基准</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Panel>
      <Panel title="数据与使用边界" desc="跑实验之前先看这几条。">
        <ul className="hl-points">
          <li>IMDb 2013 快照只在构建镜像时装入，许可限于查询优化器的科研与工程复现。</li>
          <li>库内没有声明外键，结构页的连线是基准查询实际使用的引用列。</li>
          <li>绝对毫秒数随 CPU 变化，冻结记录与本机重跑是两套读数。</li>
          <li>文献里 CEB 的数字出自另一套采样与时间口径，不与这里的总时间直接比较。</li>
        </ul>
        <button type="button" className="text-action" onClick={() => onOpen("schema")}>
          看 21 张表的结构
        </button>
      </Panel>
    </div>
  );
}

export function DatasetsEntry({ snapshot, onOpen }: { snapshot: Snapshot; onOpen: (hash: string) => void }) {
  const items: [Bench, Workload][] = [
    ["JOB", snapshot.job],
    ["CEB", snapshot.ceb],
  ];
  return (
    <section className="panel ds-entry" aria-labelledby="ds-entry-h">
      <div className="ds-entry-copy">
        <div className="kicker">数据集</div>
        <h2 id="ds-entry-h">实验用的两套基准从哪来</h2>
        <p>JOB 与 CEB 都跑在同一份 IMDb 电影数据上。JOB 专门暴露连接顺序选错，CEB 用来验证结论不只对 JOB 成立。</p>
        <button type="button" className="key primary" onClick={() => onOpen("datasets")}>
          查看数据集介绍 <kbd className="kbd">g d</kbd>
        </button>
      </div>
      <div className="ds-entry-cards">
        {items.map(([name, work]) => (
          <button key={name} type="button" className="ds-mini" onClick={() => onOpen("datasets")}>
            <span className="ds-tag">{name}</span>
            <b>{FACTS[name].full}</b>
            <span>
              {work.catalog_size} 条 · 总时间比 {times(work.speedup)}×
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
