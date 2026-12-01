import type { ComparisonRequirement } from "./comparisonTypes";
import { compactIdentifier } from "./identifierSearch";
import type { Catalog, CatalogMethod } from "./types";

type ReportIdentity = Pick<ComparisonRequirement, "test_name" | "methods">;

function normalizedName(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

function sameMethod(method: CatalogMethod, requested: string) {
  const code = compactIdentifier(requested);
  const listed = compactIdentifier(method.identifier);
  if (!code || !listed) return false;
  // Some catalog rows store the edition separately. A bare code must not select
  // a specific edition that the report did not name.
  if (!method.edition) return code === listed;
  const edition = compactIdentifier(method.edition);
  const separator = listed.startsWith("astm") ? "-" : ":";
  const hasEdition =
    listed.endsWith(separator + edition) ||
    (/^\d{4}(?:-\d{2})?$/.test(edition) && listed.endsWith("-" + edition));
  const qualified = hasEdition ? listed : listed + separator + edition;
  return code === qualified;
}

export function capabilityDraft(identity: ReportIdentity, catalog: Catalog) {
  const name = normalizedName(identity.test_name);
  const named = catalog.tests.filter((test) =>
    [test.name, ...test.aliases.map((alias) => alias.text)].some(
      (label) => name !== "" && normalizedName(label) === name,
    ),
  );
  const methods = [
    ...new Set(identity.methods.map((code) => code.trim()).filter(Boolean)),
  ];
  const exact =
    methods.length === 1
      ? catalog.methods.filter((method) => sameMethod(method, methods[0]))
      : [];
  const linked =
    exact.length === 1
      ? catalog.tests.filter((test) => test.method_ids.includes(exact[0].id))
      : [];
  const test =
    named.length === 1
      ? named[0]
      : !named.length && linked.length === 1
        ? linked[0]
        : null;
  return {
    testId: test?.id ?? "",
    customName: !named.length && !linked.length ? identity.test_name : "",
    methodIds:
      test && exact.length === 1 && test.method_ids.includes(exact[0].id)
        ? [exact[0].id]
        : [],
    sourceName: identity.test_name,
    requestedMethods: methods,
  };
}

export type ReportCapabilityDraft = ReturnType<typeof capabilityDraft>;
