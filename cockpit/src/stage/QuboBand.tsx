import type { CatalogQuery } from "../types";

export function QuboBand({ query, step }: { query: CatalogQuery; step: number }) {
  const shape = query.qubo;
  const total = Math.max(shape.V + shape.PRED + shape.SLACK, 1);
  const bands = [
    ["V", shape.V, "关系"],
    ["PRED", shape.PRED, "谓词"],
    ["SLACK", shape.SLACK, "松弛"],
  ] as const;
  const columns = Math.max(shape.J, 1);
  const aliases = query.order?.map((index) => query.aliases[index] ?? String(index)) ?? [];
  return (
    <div className="qubo">
      <div className="qubo-bar" aria-hidden="true">
        {bands.map(([key, count]) => (
          <span key={key} className={key.toLowerCase()} style={{ width: `${(count / total) * 100}%` }}>
            {key}
          </span>
        ))}
      </div>
      <div className="qubo-meta">
        {bands.map(([key, count, label]) => (
          <span key={key}>
            {label} {count}
          </span>
        ))}
      </div>
      {shape.J < 1 ? (
        <p className="caption">关系少于 3 张，连接顺序没有 QUBO 变量。</p>
      ) : (
        <div className="qubo-cols">
          {Array.from({ length: columns }, (_, index) => (
            <span key={index} className={index === step - 1 ? "on" : ""}>
              {aliases[index + 1] ?? "·"}
            </span>
          ))}
        </div>
      )}
      <p className="caption">
        每一列是一个连接步，标签是解码后落在这一列的别名。首表和末表由剩余关系确定，不单独占列。采样比特没有入库。
      </p>
    </div>
  );
}
