import { type AnchorHTMLAttributes, useSyncExternalStore } from "react";

/**
 * Routes live in the URL's hash (`#/pool/0x...`), so a static host serves every page from index.html with no
 * rewrite rules, at a domain's root or under a path.
 */

function subscribe(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function currentPath() {
  const path = window.location.hash.replace(/^#/, "").split("?")[0];
  return path || "/";
}

export function usePath(): string {
  return useSyncExternalStore(subscribe, currentPath);
}

export function navigate(to: string) {
  window.location.hash = to;
}

/** The route's parameters if `path` matches `pattern` (such as `/pool/:poolId`), else null. */
export function matchPath(pattern: string, path: string): Record<string, string> | null {
  const want = pattern.split("/");
  const got = path.split("/");
  if (want.length !== got.length) return null;
  const params: Record<string, string> = {};
  for (const [i, part] of want.entries()) {
    const value = got[i] ?? "";
    if (part.startsWith(":")) {
      if (!value) return null;
      params[part.slice(1)] = decodeURIComponent(value);
    } else if (part !== value) {
      return null;
    }
  }
  return params;
}

export function Link({ to, ...props }: { to: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  return <a href={`#${to}`} {...props} />;
}
