import { useEffect, useState } from "react";
import {
  Activity,
  Atom,
  Book,
  Chart,
  Clock,
  Cpu,
  Database,
  Hierarchy,
} from "reicon-react";
import type { LiveRun, Snapshot } from "./types";
import { Boundary, DataSets, Literature, Method, Overview, Paths, Results } from "./panels";

const SECTIONS = [
  ["overview", "总览", Activity],
  ["literature", "文献", Book],
  ["data", "数据", Database],
  ["method", "方法", Cpu],
  ["path", "路径", Hierarchy],
  ["result", "结果", Chart],
  ["boundary", "边界", Atom],
] as const;

type SectionId = (typeof SECTIONS)[number][0];

function useClock(): string {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);
  return now.toLocaleTimeString("en-GB", { hour12: false });
}

function sectionFromHash(): SectionId {
  const id = window.location.hash.replace("#", "");
  return SECTIONS.some((item) => item[0] === id) ? (id as SectionId) : "overview";
}

export function App() {
  const [section, setSection] = useState<SectionId>(sectionFromHash);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [live, setLive] = useState<LiveRun | null>(null);
  const [failed, setFailed] = useState(false);
  const clock = useClock();

  useEffect(() => {
    const onHash = () => setSection(sectionFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    fetch("/data/snapshot.json")
      .then((response) => {
        if (!response.ok) throw new Error(String(response.status));
        return response.json();
      })
      .then((data: Snapshot) => setSnapshot(data))
      .catch(() => setFailed(true));
    fetch("/data/live.json")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: LiveRun | null) => setLive(data))
      .catch(() => setLive(null));
  }, []);

  const host = snapshot?.host;

  return (
    <div className="shell">
      <header className="top">
        <div className="mark">
          QALGO <span>DB-OPT</span>
        </div>
        <div className="spec">
          <span>
            <b>{host?.engine ?? "PostgreSQL"}</b>
          </span>
          <span>SB {host?.shared_buffers ?? "128MB"}</span>
          <span>WM {host?.work_mem ?? "32MB"}</span>
          <span>并行 {host?.parallel ?? "关闭"}</span>
          <span>
            {host ? `${host.reads}×${host.steps}` : "64×80"} / seed {host?.seed ?? 0}
          </span>
        </div>
        <div className="clock">
          <Clock size={16} weight="Outline" /> {clock}
        </div>
      </header>
      <nav className="rail">
        {SECTIONS.map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            aria-current={section === id}
            onClick={() => {
              window.location.hash = id;
              setSection(id);
            }}
          >
            <Icon size={16} weight="Outline" />
            {label}
          </button>
        ))}
      </nav>
      {snapshot && (
        <div className="rule">
          <em>规则</em>
          <span>{snapshot.rule}</span>
        </div>
      )}
      <main className="stage">
        {failed && <div className="state">记录没有读到</div>}
        {!failed && !snapshot && <div className="state">读取记录</div>}
        {snapshot && section === "overview" && <Overview snapshot={snapshot} live={live} />}
        {snapshot && section === "literature" && <Literature snapshot={snapshot} />}
        {snapshot && section === "data" && <DataSets snapshot={snapshot} />}
        {snapshot && section === "method" && <Method snapshot={snapshot} />}
        {snapshot && section === "path" && <Paths snapshot={snapshot} />}
        {snapshot && section === "result" && <Results snapshot={snapshot} />}
        {snapshot && section === "boundary" && <Boundary snapshot={snapshot} />}
      </main>
    </div>
  );
}
