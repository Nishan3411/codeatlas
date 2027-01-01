"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, type ComponentProps } from "react";
import { query } from "./api";
import { MAIN_VIEWS } from "./pages";

export type View =
  | "home"
  | "import"
  | "integrations"
  | "settings"
  | "overview"
  | "files"
  | "map"
  | "search"
  | "ask"
  | "deps"
  | "functions"
  | "symbol"
  | "impact"
  | "docs"
  | "history";
export type Place = { view?: View; repo?: string } & Record<string, string | number | null | undefined>;

/**
 * The whole state of the app lives in the query string, so every view can be linked to and the back button works.
 * It also means that the static export needs one page and no server-side routes.
 */
export function useNav() {
  const params = useSearchParams();
  const router = useRouter();
  return useMemo(() => {
    const repo = params.get("repo");
    const asked = params.get("view");
    const view = (repo ? (asked ?? "overview") : asked && MAIN_VIEWS.has(asked) ? asked : "home") as View;
    const href = (place: Place) => `/${query({ repo: place.repo ?? repo, ...place })}`;
    return {
      repo,
      view,
      get: (key: string) => params.get(key),
      /** The current place with some values changed. */
      here: (change: Place = {}): Place => ({ ...Object.fromEntries(params), ...change }),
      href,
      go: (place: Place) => router.push(href(place)),
      replace: (place: Place) => router.replace(href(place), { scroll: false }),
    };
  }, [params, router]);
}
export type Nav = ReturnType<typeof useNav>;

export function To({ place, ...rest }: { place: Place } & Omit<ComponentProps<typeof Link>, "href">) {
  const { href } = useNav();
  return <Link href={href(place)} prefetch={false} {...rest} />;
}

export function SymbolLink({ symbol, children }: { symbol: { path: string; name_line: number; qualname: string }; children?: React.ReactNode }) {
  return (
    <To className="code-link" place={{ view: "symbol", path: symbol.path, line: symbol.name_line }}>
      {children ?? symbol.qualname}
    </To>
  );
}

export function FileLink({ path, line, short }: { path: string; line?: number; short?: boolean }) {
  return (
    <To className="path-link" place={{ view: "files", path, line }} title={path}>
      {short ? path.split("/").pop() : path}
      {line !== undefined && <span className="line-no">:{line}</span>}
    </To>
  );
}
