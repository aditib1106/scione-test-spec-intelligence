import { useMemo } from "react";
import { useResource } from "./api";
import type { LibraryDocument } from "./libraryTypes";
import { compareSpecificationDates } from "./specificationDates";

const emptyDocuments: LibraryDocument[] = [];

export function useSpecificationLibrary(enabled = true) {
  const library = useResource<{ documents: LibraryDocument[] }>(
    enabled ? "/api/library" : null,
  );
  const documents = library.data?.documents ?? emptyDocuments;
  const versionGroups = useMemo(() => {
    const groups = new Map<string, LibraryDocument[]>();
    for (const document of documents) {
      const versions = groups.get(document.family_id) ?? [];
      versions.push(document);
      groups.set(document.family_id, versions);
    }
    for (const versions of groups.values())
      versions.sort(compareSpecificationDates);
    return groups;
  }, [documents]);
  const families = useMemo(
    () =>
      [...versionGroups.values()]
        .map((versions) => versions[0])
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at)),
    [versionGroups],
  );
  return { library, documents, versionGroups, families };
}
