import { useEffect, useRef } from "react";
import { Kbd } from "../marks";
import { SECTIONS } from "./place";

const chord = SECTIONS.map((item) => `${item[3]} ${item[1]}`).join("，");

const KEYS: [string[], string][] = [
  [["/"], "打开指令。也可以按 Ctrl 或 Command 加 K。指令里能直接写：回放 q27、筛选 更慢、去掉 q80。"],
  [["g", SECTIONS.map((item) => item[3]).join(" ")], `先按 g，再按一个字母：${chord}。`],
  [["j", "k"], "在查询列表里下一条、上一条，到头就停。"],
  [["1", "2"], "在查询、流程、统计里切到 JOB、CEB。"],
  [["p"], "钉住当前查询，它会停在侧栏。再按一次取消。"],
  [["c"], "复制当前查询的 Leading 提示。"],
  [["["], "折叠或展开侧栏。"],
  [["u"], "撤销上一步。Ctrl 或 Command 加 Z 同样有效。没有任何确认弹窗，做错了就撤销。"],
  [["?"], "打开这张表。"],
  [["esc"], "关闭指令或这张表，焦点回到刚才的位置。"],
];

export function Help({ onClose }: { onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
  }, []);
  return (
    <>
      <button type="button" className="jump-back" aria-label="关闭快捷键" onClick={onClose} tabIndex={-1} />
      <div className="jump" role="dialog" aria-modal="true" aria-label="快捷键" onKeyDown={(event) => event.key === "Escape" && onClose()}>
        <p className="caption help-intro">键盘先于鼠标。这些键在输入框里不会触发。</p>
        <div className="pal-scroll">
          <ul className="help-list">
            {KEYS.map(([keys, text]) => (
              <li key={keys.join("")}>
                <span>
                  {keys.map((key) => (
                    <Kbd key={key}>{key}</Kbd>
                  ))}
                </span>
                <span>{text}</span>
              </li>
            ))}
          </ul>
        </div>
        <button ref={closeRef} type="button" className="text-action primary" onClick={onClose}>
          知道了
        </button>
      </div>
    </>
  );
}
