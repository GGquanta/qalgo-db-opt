import { useCallback, useEffect, useState } from "react";
import type { Load } from "./StatusBar";

export function useJson<T>(url: string) {
  const [state, setState] = useState<{ data: T | null; status: Load }>({ data: null, status: "loading" });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let off = false;
    setState((current) => ({ ...current, status: "loading" }));
    fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error(String(response.status));
        return response.json() as Promise<T>;
      })
      .then((data) => {
        if (!off) setState({ data, status: "ok" });
      })
      .catch(() => {
        if (!off) setState({ data: null, status: "error" });
      });
    return () => {
      off = true;
    };
  }, [url, tick]);

  const reload = useCallback(() => setTick((value) => value + 1), []);
  return { ...state, reload };
}
