import { SidebarLeft } from "reicon-react";
import { Kbd } from "../marks";
import { GROUPS, SECTIONS, type Place, type SectionId } from "./place";
import type { Pin } from "./pins";

export function Sidebar({
  place,
  collapsed,
  onToggle,
  onSection,
  pins,
  recent,
  onQuery,
}: {
  place: Place;
  collapsed: boolean;
  onToggle: () => void;
  onSection: (id: SectionId) => void;
  pins: Pin[];
  recent: Pin[];
  onQuery: (benchmark: "JOB" | "CEB", id: string) => void;
}) {
  const byId = new Map(SECTIONS.map((item) => [item[0], item]));
  const recentOnly = recent.filter((item) => !pins.some((pin) => pin.benchmark === item.benchmark && pin.id === item.id)).slice(0, 4);
  return (
    <aside className="side-nav" aria-label="侧栏">
      <div className="side-head">
        <div className="mark">
          <img className="mark-glyph" src="/logo.png" width={36} height={36} alt="" />
          <span className="mark-name">
            量子退火
            <small>数据库查询优化演示</small>
          </span>
        </div>
        <button type="button" className="side-toggle" onClick={onToggle} aria-label={collapsed ? "展开侧栏" : "折叠侧栏"} aria-pressed={collapsed} title="折叠侧栏  [">
          <SidebarLeft size={16} weight="Outline" />
        </button>
      </div>
      <nav className="side-scroll" aria-label="板块">
        {GROUPS.map(([name, ids]) => (
          <div className="side-group" key={name}>
            <span className="side-label">{name}</span>
            {ids.map((id) => {
              const item = byId.get(id);
              if (!item) return null;
              const [, label, Icon, key] = item;
              return (
                <button key={id} type="button" className="side-item" aria-current={place.section === id} onClick={() => onSection(id)} title={collapsed ? `${label}  g ${key}` : undefined}>
                  <Icon size={16} weight="Outline" />
                  <span className="side-text">{label}</span>
                  <Kbd>g {key}</Kbd>
                </button>
              );
            })}
          </div>
        ))}
        <div className="side-group side-sub">
          <span className="side-label">已钉住</span>
          {pins.length === 0 ? (
            <p className="side-empty">在查询页按 p 钉住常看的查询，它们会停在这里。</p>
          ) : (
            pins.map((item) => (
              <button key={`${item.benchmark}-${item.id}`} type="button" className="side-item" onClick={() => onQuery(item.benchmark, item.id)}>
                <b>{item.benchmark}</b>
                <span className="side-text">{item.id}</span>
              </button>
            ))
          )}
        </div>
        {recentOnly.length > 0 && (
          <div className="side-group side-sub">
            <span className="side-label">最近打开</span>
            {recentOnly.map((item) => (
              <button key={`${item.benchmark}-${item.id}`} type="button" className="side-item" onClick={() => onQuery(item.benchmark, item.id)}>
                <b>{item.benchmark}</b>
                <span className="side-text">{item.id}</span>
              </button>
            ))}
          </div>
        )}
      </nav>
    </aside>
  );
}
