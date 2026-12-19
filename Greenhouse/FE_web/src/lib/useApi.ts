import { useCallback, useEffect, useState } from "react";
import { api } from "./api.ts";

/** Loads a path, keeps the previous data while it reloads, and says when it failed. */
export function useApi<T>(path: string | null) {
  const [version, setVersion] = useState(0);
  const key = `${version} ${path}`;
  const [last, setLast] = useState<{ key: string; data: T | null; error: unknown }>({ key: "", data: null, error: null });
  useEffect(() => {
    if (path === null) return;
    let isCurrent = true;
    api<T>(path).then(
      (data) => { if (isCurrent) setLast({ key, data, error: null }); },
      (error: unknown) => { if (isCurrent) setLast((l) => ({ key, data: l.data, error })); },
    );
    return () => { isCurrent = false; };
  }, [path, key]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { data: last.data, error: last.error, isLoading: path !== null && last.key !== key, reload };
}
