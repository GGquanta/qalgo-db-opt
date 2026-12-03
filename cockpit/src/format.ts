export function times(value: number, digits = 2): string {
  return value.toFixed(digits);
}

export function duration(ms: number): string {
  if (ms >= 10000) return `${(ms / 1000).toFixed(1)} s`;
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  if (ms >= 100) return `${ms.toFixed(0)} ms`;
  return `${ms.toFixed(1)} ms`;
}

export function methodName(method: string | null): string {
  if (!method) return "—";
  if (method === "goo") return "贪心";
  if (method.includes("simcim")) return "SimCIM";
  if (method.includes("bsb")) return "bSB";
  if (method.includes("dsb")) return "dSB";
  return method;
}

export function bucketName(bucket: string): string {
  switch (bucket) {
    case "faster":
      return "更快";
    case "slower":
      return "更慢";
    case "short":
      return "短查询";
    default:
      return "未参与";
  }
}
