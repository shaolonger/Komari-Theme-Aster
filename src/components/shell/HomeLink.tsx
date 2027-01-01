import { createContext, useContext, type ReactNode } from "react";
import { Link } from "react-router-dom";

// Sort changes should notify only the inspection controls, never the shell.
export function createHomeOrder() {
  let order: string[] = [];
  const listeners = new Set<() => void>();
  return {
    read: () => order,
    publish(ids: string[]) {
      if (ids === order) return;
      order = ids;
      listeners.forEach(notify => notify());
    },
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => { listeners.delete(notify); };
    },
  };
}
export const HomeOrder = createContext<((ids: string[]) => void) | null>(null);
export const HomeHref = createContext("/");

export function HomeLink({ children, className }: { children: ReactNode; className?: string }) {
  return <Link to={useContext(HomeHref)} className={className}>{children}</Link>;
}
