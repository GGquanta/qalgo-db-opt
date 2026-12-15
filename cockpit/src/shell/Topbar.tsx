import { Menu, Search } from "reicon-react";
import { Kbd } from "../marks";
import { groupOf, labelOf, type Place } from "./place";

export function Topbar({
  place,
  action,
  onAction,
  onPalette,
  onMenu,
}: {
  place: Place;
  action: string;
  onAction: () => void;
  onPalette: () => void;
  onMenu: () => void;
}) {
  const withQuery = place.section === "query" || place.section === "flow";
  const manage = place.section === "service" || place.section === "sql";
  const group = groupOf(place.section);
  return (
    <header className="topbar">
      <button type="button" className="side-toggle menu-btn" onClick={onMenu} aria-label="打开导航">
        <Menu size={16} weight="Outline" />
      </button>
      <nav className="crumbs" aria-label="位置">
        <ol>
          {group && <li>{group}</li>}
          <li>{labelOf(place.section)}</li>
          {withQuery && (
            <li className="ctx-name">
              {place.benchmark} {place.query}
            </li>
          )}
          {place.section === "schema" && <li className="ctx-name">{place.table}</li>}
          {place.section === "stats" && <li className="ctx-name">{place.stats}</li>}
        </ol>
      </nav>
      <span className="topbar-spacer" />
      <button type="button" className="key" onClick={onAction} title="当前位置的下一步">
        {action}
        {!manage && (
          <span className="mono st-hide-s">
            {place.benchmark} {place.query}
          </span>
        )}
      </button>
      <button type="button" className="cmd-trigger" onClick={onPalette} aria-label="打开指令">
        <Search size={14} weight="Outline" />
        <span>搜索或输入指令</span>
        <Kbd>/</Kbd>
      </button>
    </header>
  );
}
