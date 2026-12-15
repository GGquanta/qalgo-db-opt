import { useEffect, useState } from "react";
import { duration } from "../format";
import { ErrorState, Metric, Panel, SkeletonView } from "../marks";

interface Extension {
  name: string;
  installed: boolean;
  database: string | null;
}

interface Session {
  pid: number;
  state: string;
  query: string;
  duration_s: number | null;
}

interface Status {
  postgres: {
    ok: boolean;
    error?: string;
    version?: string;
    uptime_s?: number;
    settings?: Record<string, string>;
    extensions?: Extension[];
    databases?: { name: string; bytes: number }[];
    sessions?: Session[];
  };
  live: { present: boolean };
}

const SETTING_LABEL: Record<string, [string, string]> = {
  shared_buffers: ["shared_buffers", "共享缓冲区"],
  work_mem: ["work_mem", "单算子内存"],
  max_parallel_workers: ["max_parallel_workers", "并行 worker 上限"],
  max_parallel_workers_per_gather: ["per_gather", "每查询并行度"],
  shared_preload_libraries: ["preload", "预加载库"],
};

function bytes(value: number): string {
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)} GB`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(1)} MB`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(0)} KB`;
  return `${value} B`;
}

export function ServiceView() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [cancelling, setCancelling] = useState<number | null>(null);

  async function load() {
    try {
      const response = await fetch("/api/status", { cache: "no-store" });
      const body = (await response.json()) as Status & { error?: string };
      if (!response.ok) {
        setError(body.error || "状态没有读到");
        return;
      }
      setError("");
      setStatus(body);
    } catch {
      setError("状态接口没有连上");
    }
  }

  useEffect(() => {
    let stop = false;
    const tick = () => {
      if (!stop) void load();
    };
    tick();
    const id = window.setInterval(tick, 5000);
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }, []);

  async function cancel(pid: number) {
    setCancelling(pid);
    try {
      await fetch(`/api/sessions/${pid}/cancel`, { method: "POST" });
    } finally {
      setCancelling(null);
      await load();
    }
  }

  if (error && !status) return <ErrorState title="服务状态没有读到" detail={error} action="重新读取" onAction={() => void load()} />;
  if (!status) return <SkeletonView label="读取服务状态" />;
  const postgres = status.postgres;
  const databases = postgres.databases ?? [];
  const extensions = postgres.extensions ?? [];
  const sessions = postgres.sessions ?? [];
  const installed = extensions.filter((item) => item.installed).length;
  const biggest = databases.reduce((max, item) => Math.max(max, item.bytes), 1);
  const totalBytes = databases.reduce((sum, item) => sum + item.bytes, 0);
  const busy = sessions.filter((item) => item.state === "active").length;
  const version = postgres.version?.match(/PostgreSQL\s+([\d.]+)/i)?.[1] ?? postgres.version ?? "—";

  return (
    <div className="grid svc">
      <div className="section-head">
        <div>
          <h2>服务</h2>
          <p className="intent">这台机器上的 PostgreSQL 实时状态，每 5 秒自动刷新一次。</p>
        </div>
        <div className="svc-live">
          <span className={`pulse-dot ${postgres.ok ? "ok" : "bad"}`} aria-hidden="true" />
          <span>{postgres.ok ? "已连接" : "未连接"}</span>
          <button type="button" className="text-action" onClick={() => void load()}>
            立即刷新
          </button>
        </div>
      </div>
      {error && (
        <p className="notice bad" role="alert">
          {error}
        </p>
      )}
      {!postgres.ok ? (
        <ErrorState title="数据库没有连上" detail={postgres.error} action="重新读取" onAction={() => void load()} />
      ) : (
        <>
          <section className="plate svc-hero" aria-label="概览">
            <div className="svc-hero-main">
              <span className="kicker">PostgreSQL</span>
              <p className="svc-version">
                {version}
              </p>
              <p className="caption">
                {postgres.uptime_s != null ? `已运行 ${duration(postgres.uptime_s * 1000)}` : "运行时长未知"}
                {" · "}
                {status.live.present ? "本机已有 live.json" : "本机还没有 live.json"}
              </p>
            </div>
            <div className="svc-hero-stats">
              <Metric label="数据库" value={databases.length} note={`共 ${bytes(totalBytes)}`} />
              <Metric label="扩展" value={installed} unit={`/ ${extensions.length}`} note="已安装" />
              <Metric label="会话" value={sessions.length} note={busy ? `${busy} 条正在执行` : "全部空闲"} />
            </div>
          </section>

          <Panel title="运行参数" desc="影响执行计划与并行度的关键设置。">
            <dl className="svc-settings">
              {Object.entries(SETTING_LABEL).map(([key, [name, label]]) => (
                <div key={key} className="svc-setting">
                  <dt>
                    {label}
                    <span className="mono">{name}</span>
                  </dt>
                  <dd className="mono" title={postgres.settings?.[key] || ""}>
                    {postgres.settings?.[key] || "—"}
                  </dd>
                </div>
              ))}
            </dl>
          </Panel>

          <div className="grid two">
            <Panel title="扩展" desc="安装在哪个库里。">
              <ul className="svc-ext">
                {extensions.map((item) => (
                  <li key={item.name}>
                    <span className={`dot ${item.installed ? "ok" : "off"}`} aria-hidden="true" />
                    <b className="mono">{item.name}</b>
                    {item.installed ? <span className="badge faster mono">{item.database}</span> : <span className="badge">未安装</span>}
                  </li>
                ))}
                {extensions.length === 0 && <li className="caption">没有读到扩展信息。</li>}
              </ul>
            </Panel>
            <Panel title="数据库" desc="模板库不列出。条长按最大的库归一。" bodyClass="flush">
              <ul className="svc-dbs">
                {databases.map((item) => (
                  <li key={item.name}>
                    <div>
                      <b className="mono">{item.name}</b>
                      <span className="mono">{bytes(item.bytes)}</span>
                    </div>
                    <span className="track" aria-hidden="true">
                      <i style={{ width: `${Math.max(2, (item.bytes / biggest) * 100)}%` }} />
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          </div>

          <Panel
            title="会话"
            desc="取消只停掉那条查询，不关数据库。"
            actions={<span className="badge mono">{sessions.length} 条</span>}
            bodyClass={sessions.length ? "flush" : ""}
          >
            {sessions.length === 0 ? (
              <div className="svc-empty">
                <span className="dot ok" aria-hidden="true" />
                <p className="caption">当前没有其他客户端会话，一切安静。</p>
              </div>
            ) : (
              <div className="table-wrap flat">
                <table className="table-result">
                  <thead>
                    <tr>
                      <th>pid</th>
                      <th>状态</th>
                      <th>时长</th>
                      <th>语句</th>
                      <th aria-label="操作"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {sessions.map((item) => (
                      <tr key={item.pid}>
                        <td className="mono">{item.pid}</td>
                        <td>
                          <span className={`badge ${item.state === "active" ? "short" : ""}`}>{item.state || "—"}</span>
                        </td>
                        <td className="mono">{item.duration_s == null ? "—" : duration(item.duration_s * 1000)}</td>
                        <td className="mono" title={item.query}>
                          {item.query || "—"}
                        </td>
                        <td>
                          <button type="button" className="text-action danger sm" disabled={cancelling === item.pid} onClick={() => void cancel(item.pid)}>
                            {cancelling === item.pid ? "取消中" : "取消"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
