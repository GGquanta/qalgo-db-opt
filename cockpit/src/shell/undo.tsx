import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

export interface ToastState {
  text: string;
  at: number;
  n: number;
  /** the toast offers an undo button only when it describes an undoable action */
  undoable: boolean;
}

interface Entry {
  label: string;
  undo: () => void;
}

export interface UndoApi {
  push: (label: string, undo: () => void) => void;
  undo: () => void;
  say: (text: string) => void;
  count: number;
  toast: ToastState | null;
}

const MERGE_MS = 1500;
const LIFE_MS = 4000;

export function useUndoStore(): UndoApi {
  const stack = useRef<Entry[]>([]);
  const [count, setCount] = useState(0);
  const [toast, setToast] = useState<ToastState | null>(null);

  useEffect(() => {
    if (!toast) return undefined;
    const id = window.setTimeout(() => setToast((current) => (current?.at === toast.at ? null : current)), LIFE_MS);
    return () => window.clearTimeout(id);
  }, [toast]);

  const push = useCallback((label: string, undo: () => void) => {
    stack.current = [...stack.current, { label, undo }].slice(-40);
    setCount(stack.current.length);
    const now = Date.now();
    setToast((current) => {
      if (current && current.undoable && now - current.at < MERGE_MS) {
        const n = current.n + 1;
        return { text: `已改 ${n} 处`, at: now, n, undoable: true };
      }
      return { text: label, at: now, n: 1, undoable: true };
    });
  }, []);

  const undo = useCallback(() => {
    const entry = stack.current[stack.current.length - 1];
    if (!entry) {
      setToast({ text: "没有可撤销的一步", at: Date.now(), n: 1, undoable: false });
      return;
    }
    stack.current = stack.current.slice(0, -1);
    setCount(stack.current.length);
    entry.undo();
    setToast({ text: `已撤销：${entry.label}`, at: Date.now(), n: 1, undoable: false });
  }, []);

  const say = useCallback((text: string) => {
    setToast({ text, at: Date.now(), n: 1, undoable: false });
  }, []);

  return useMemo(() => ({ push, undo, say, count, toast }), [push, undo, say, count, toast]);
}

const Context = createContext<UndoApi | null>(null);
export const UndoProvider = Context.Provider;

export function useUndo(): UndoApi {
  const api = useContext(Context);
  if (!api) throw new Error("UndoProvider missing");
  return api;
}
