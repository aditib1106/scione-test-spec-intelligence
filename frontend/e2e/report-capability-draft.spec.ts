import { expect, test } from "@playwright/test";
import type { ComparisonData } from "../src/comparisonTypes";
import type { LibraryDetail } from "../src/libraryTypes";
import type { Catalog, LabProfile, Workspace } from "../src/types";
import { capabilityDraft } from "../src/capabilityDraft";

test("report identity prefills one exact method and never selects alternatives or a different edition", () => {
  const catalog: Catalog = {
    id: "test-catalog",
    name: "Methods",
    version: 1,
    synthetic: true,
    source_note: "",
    tests: [
      {
        id: "gloss",
        name: "Gloss",
        description: "",
        aliases: [],
        method_ids: ["method", "later"],
      },
    ],
    methods: [
      {
        id: "method",
        name: "Gloss",
        identifier: "ASTM D1627-16",
        edition: "16",
        aliases: [],
      },
      {
        id: "later",
        name: "Gloss",
        identifier: "ASTM D1627",
        edition: "24",
        aliases: [],
      },
    ],
  };
  const draft = (methods: string[]) =>
    capabilityDraft({ test_name: "Gloss", methods }, catalog);
  expect(draft(["astm D1627‑16"]).methodIds).toEqual(["method"]);
  expect(draft(["ASTM D1627"]).methodIds).toEqual([]);
  expect(draft(["ASTM D1627-17"]).methodIds).toEqual([]);
  expect(draft(["ASTM D1627-16", "Alternative method"]).methodIds).toEqual([]);
});

test("saving a capability from a report records only the lab declaration", async ({
  page,
  request,
}) => {
  expect(
    (
      await request.post("/api/workspace/reset", {
        data: { acknowledged: true },
      })
    ).ok(),
  ).toBeTruthy();
  const imported = await request.post("/api/specifications/worked-example");
  expect(imported.ok()).toBeTruthy();
  const { document_id: id } = await imported.json();
  const { lab: original, catalog }: Workspace = await (
    await request.get("/api/workspace")
  ).json();
  const { document }: LibraryDetail = await (
    await request.get(`/api/library/${id}`)
  ).json();

  const testItem = catalog.tests.find((t) => t.name === "Gloss")!;
  const declared = original.capabilities
    .filter((item) => item.canonical_test_id === testItem.id)
    .flatMap((item) => item.method_ids);
  const method = catalog.methods.find(
    (m) =>
      testItem.method_ids.includes(m.id) &&
      !declared.includes(m.id) &&
      capabilityDraft(
        { test_name: testItem.name, methods: [m.identifier] },
        catalog,
      ).methodIds.includes(m.id),
  )!;
  const comparison: ComparisonData = {
    comparison_id: "fixed-method-gap",
    created_at: document.created_at,
    document,
    lab_name: original.name,
    lab_version: original.version,
    summary: { not_matched: 1 },
    requirements: [
      {
        requirement_id: "req_gloss",
        test_name: testItem.name,
        methods: [method.identifier],
        source_review_state: "ready",
        capability_id: null,
        comparison: {
          status: "not_matched",
          checks: [
            {
              id: "req_gloss_method",
              label: "Test / method",
              parameter_id: "test_method",
              kind: "method",
              stage: "general",
              unit: null,
              requested: method.identifier,
              declared: null,
              status: "gap",
              reason: "Method not listed.",
              source_pages: [1],
            },
            {
              label: "Temperature",
              parameter_id: "temperature",
              kind: "condition",
              stage: "general",
              unit: "°C",
              requested: "125 °C",
              declared: null,
              status: "unknown",
              reason: "No capability recorded.",
              source_pages: [1],
            },
          ],
        },
      },
    ],
  };
  await page.route(`**/api/comparisons/${id}`, (route) =>
    route.fulfill({ json: comparison }),
  );
  await page.goto(`/reports?document=${id}`);
  const add = page.getByRole("button", { name: "Add a lab capability" });
  await add.click();
  const form = page.getByRole("dialog", { name: /Add lab capability/ });
  await expect(
    form.getByRole("combobox", { name: "Test name", exact: true }),
  ).toHaveValue(testItem.name);
  await expect(form.getByLabel("Price", { exact: true })).toBeEmpty();
  await form.getByRole("button", { name: "Save capability" }).click();
  await expect(form).not.toBeVisible();
  const saved: LabProfile = await (await request.get("/api/lab")).json();
  const added = saved.capabilities.filter(
    (c) => !original.capabilities.some((o) => o.id === c.id),
  );
  expect(added).toHaveLength(1);
  expect(added[0]).toMatchObject({
    canonical_test_id: testItem.id,
    method_ids: [method.id],
    atomic_claims: [],
    structured_limits: [],
    price: null,
    declared_constraints: null,
  });
  expect(saved.custom_tests ?? []).toEqual(original.custom_tests ?? []);
  await expect(page).toHaveURL(new RegExp(`/reports\\?document=${id}$`));
  await expect(add).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Review existing capability" }),
  ).toHaveAttribute("href", `/my-lab?capability=${added[0].id}`);
});
