import { Undo } from "reicon-react";
import type { ToastState } from "./undo";

export function Toast({ toast, onUndo }: { toast: ToastState; onUndo: () => void }) {
  return (
    <div className="toast" role="status" key={toast.at}>
      <span>{toast.text}</span>
      {toast.undoable && (
        <button type="button" onClick={onUndo}>
          <Undo size={12} weight="Outline" />
          撤销 <kbd>u</kbd>
        </button>
      )}
      <i className="toast-bar" />
    </div>
  );
}
