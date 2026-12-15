import { useCallback, useState } from "react";
import type { UndoApi } from "./undo";

export interface Pin {
  benchmark: "JOB" | "CEB";
  id: string;
}

const KEY = "qalgo-pins";

function read(): Pin[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    const data = raw ? (JSON.parse(raw) as Pin[]) : [];
    return Array.isArray(data) ? data.filter((item) => item && typeof item.id === "string") : [];
  } catch {
    return [];
  }
}

function write(pins: Pin[]) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(pins));
  } catch {
    /* storage may be blocked; pins then live for this session only */
  }
}

export function usePins(undo: UndoApi) {
  const [pins, setPins] = useState<Pin[]>(read);

  const set = useCallback((next: Pin[]) => {
    setPins(next);
    write(next);
  }, []);

  const has = useCallback((benchmark: string, id: string) => pins.some((item) => item.benchmark === benchmark && item.id === id), [pins]);

  const toggle = useCallback(
    (benchmark: "JOB" | "CEB", id: string) => {
      const before = pins;
      const exists = before.some((item) => item.benchmark === benchmark && item.id === id);
      const next = exists ? before.filter((item) => !(item.benchmark === benchmark && item.id === id)) : [...before, { benchmark, id }].slice(-8);
      set(next);
      undo.push(exists ? `已取消钉住 ${benchmark} ${id}` : `已钉住 ${benchmark} ${id}`, () => set(before));
    },
    [pins, set, undo],
  );

  return { pins, has, toggle };
}
