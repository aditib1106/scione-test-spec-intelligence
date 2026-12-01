import type { CatalogMethod } from "./types";

export function compactIdentifier(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[‐‑‒–—−]/g, "-");
}

// Display search only. Keep identifier punctuation and editions distinct.
export function identifierMatcher(query: string) {
  const needle = compactIdentifier(query);
  const isCode = /\d/.test(needle);
  const matches = (value: string) => compactIdentifier(value).includes(needle);
  return (value: string | CatalogMethod | null | undefined) => {
    if (!isCode || !value) return false;
    if (typeof value === "string") return matches(value);
    return (
      matches(value.identifier) ||
      value.aliases.some((alias) => matches(alias.text))
    );
  };
}
