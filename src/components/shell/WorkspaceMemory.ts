import { createContext, useContext, useLayoutEffect, useState } from "react";

export const WorkspaceMemory = createContext<Map<string, unknown> | null>(null);

// Explicit opt-in only. Never serialize drafts, query data or credentials.
export function useWorkspaceState<T>(key: string, initial: T | (() => T)) {
  const memory = useContext(WorkspaceMemory);
  const [value, setValue] = useState<T>(() => {
    if (memory?.has(key)) return memory.get(key) as T;
    return typeof initial === "function" ? (initial as () => T)() : initial;
  });
  useLayoutEffect(() => { memory?.set(key, value); }, [memory, key, value]);
  return [value, setValue] as const;
}
