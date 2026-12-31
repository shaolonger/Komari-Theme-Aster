import { createContext, useContext, type ReactNode } from "react";
import { Link } from "react-router-dom";

export const HomeHref = createContext("/");

export function HomeLink({ children, className }: { children: ReactNode; className?: string }) {
  return <Link to={useContext(HomeHref)} className={className}>{children}</Link>;
}
