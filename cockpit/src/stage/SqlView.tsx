const KEYWORDS = new Set([
  "SELECT",
  "FROM",
  "WHERE",
  "AND",
  "OR",
  "NOT",
  "IN",
  "LIKE",
  "AS",
  "MIN",
  "MAX",
  "COUNT",
  "GROUP",
  "BY",
  "ORDER",
  "HAVING",
  "ON",
  "JOIN",
  "LEFT",
  "INNER",
  "BETWEEN",
  "IS",
  "NULL",
  "DISTINCT",
]);

export function SqlView({
  sql,
  aliases,
  active,
  onAlias,
}: {
  sql: string;
  aliases: string[];
  active: string | null;
  onAlias: (alias: string) => void;
}) {
  const known = new Set(aliases);
  const parts = sql.split(/('(?:''|[^'])*'|\b[A-Za-z_][A-Za-z0-9_]*\b)/g);
  const lines = sql.split("\n").length;
  return (
    <div className="sql-wrap">
      <ol className="gutter mono" aria-hidden="true">
        {Array.from({ length: lines }, (_, index) => (
          <li key={index}>{index + 1}</li>
        ))}
      </ol>
      <pre className="sql mono" tabIndex={0} aria-label="SQL 语句">
        {parts.map((part, index) => {
          if (!part) return null;
          if (part.startsWith("'")) return <span key={index} className="str">{part}</span>;
          if (known.has(part)) {
            return (
              <button key={index} type="button" className={part === active ? "alias on" : "alias"} onClick={() => onAlias(part)}>
                {part}
              </button>
            );
          }
          if (KEYWORDS.has(part.toUpperCase())) return <span key={index} className="kw">{part}</span>;
          return <span key={index}>{part}</span>;
        })}
      </pre>
    </div>
  );
}
