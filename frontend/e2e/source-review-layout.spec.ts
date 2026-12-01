import { expect, test } from "@playwright/test";
import type { SpecificationData } from "../src/types";
import { editRequirement } from "./sourceEditor";

test("a new stage has a visible boundary even when it contains a single parameter", async ({
  page,
  request,
}) => {
  const receipt = await request.post("/api/specifications/worked-example");
  expect(receipt.ok()).toBeTruthy();
  const { document_id: id } = await receipt.json();
  const path = `/api/specifications/${id}`;
  const displayed = (await (
    await request.get(path)
  ).json()) as SpecificationData;
  const requirement = displayed.run!.extraction.requirements[0];
  const normalized = displayed.normalized_requirements![requirement.id];
  const first = normalized.claims.find(
    (claim) => claim.kind === "condition" && claim.parameter_id,
  )!;
  normalized.claims = [
    "conditioning",
    "conditioning",
    "conditioning",
    "curing",
  ].map((stage, index) => ({
    ...first,
    id: `stage-example-${index}`,
    stage,
    label: ["Duration", "Temperature", "Relative humidity", "Cure time"][index],
    configuration: null,
    sequence: null,
    source_context: stage,
    source_pages: index === 1 ? [] : [1],
  }));
  await page.route(`**${path}`, (route) => route.fulfill({ json: displayed }));
  await page.goto(
    `/specifications?document=${id}&requirement=${requirement.id}`,
  );
  const table = page.getByRole("table", {
    name: "Condition parameters",
    exact: true,
  });
  await expect(table.locator('th[scope="rowgroup"]')).toHaveText([
    "Conditioning",
    "Curing",
  ]);
  const curing = table.getByRole("rowgroup").filter({ hasText: "Cure time" });
  await expect(curing.getByRole("row")).toHaveCount(2);
  const sourceLink = curing.getByRole("button", {
    name: "View condition source on PDF page 1 for Cure time",
  });
  await expect(sourceLink).toHaveText("Cure time");
  await expect(curing.getByText(/^Page \d+$/)).toHaveCount(0);
  const uncited = table
    .getByRole("row")
    .filter({ has: page.getByText("Temperature", { exact: true }) });
  await expect(uncited.getByText("Temperature", { exact: true })).toBeVisible();
  await expect(uncited.getByRole("button")).toHaveCount(0);
});

test("PDF width follows the reading panel after zoom and navigation resize", async ({
  page,
  request,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "desktop",
    "Desktop navigation width is the relevant layout boundary.",
  );
  const imported = await request.post("/api/specifications/worked-example");
  expect(imported.ok()).toBeTruthy();
  const { document_id: id } = await imported.json();
  await page.goto(`/specifications?document=${id}`);
  const image = page.getByRole("img", { name: /PDF page/ }).first();
  const viewport = page
    .getByRole("region", { name: "Source document scroll area" })
    .first();
  await expect(image).toBeVisible();
  await page
    .getByRole("button", { name: "Zoom in", exact: true })
    .first()
    .click();
  await page
    .getByRole("button", { name: "Fit width", exact: true })
    .first()
    .click();
  await expect
    .poll(async () =>
      Math.abs(
        (await image.boundingBox())!.width -
          (await viewport.evaluate((element) => element.clientWidth)) +
          16,
      ),
    )
    .toBeLessThan(3);
  const initial = (await image.boundingBox())!.width;
  const collapsed = page.getByRole("button", {
    name: "Collapse navigation",
    exact: true,
  });
  if (await collapsed.isVisible()) await collapsed.click();
  else
    await page
      .getByRole("button", { name: "Expand navigation", exact: true })
      .click();
  await expect
    .poll(async () => Math.abs((await image.boundingBox())!.width - initial))
    .toBeGreaterThan(30);
  await expect
    .poll(async () =>
      Math.abs(
        (await image.boundingBox())!.width -
          (await viewport.evaluate((element) => element.clientWidth)) +
          16,
      ),
    )
    .toBeLessThan(3);
  await page.screenshot({
    path: testInfo.outputPath("source-review-width-fit.png"),
    fullPage: true,
  });
});

test("planning count metadata stays outside operating conditions without rewriting its source role", async ({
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
  const { document_id: documentId } = await imported.json();
  const source = (await (
    await request.get(`/api/specifications/${documentId}`)
  ).json()) as SpecificationData;
  const selected = source.run!.extraction.requirements[0];
  const displayed = structuredClone(source);
  const normalized = displayed.normalized_requirements![selected.id];
  normalized.claims.push({
    id: "display_fixture_lot_count",
    parameter_id: "submitted_lot_count",
    label: "Submitted lot count",
    kind: "condition",
    stage: "general",
    operator: "=",
    value: "2",
    minimum: null,
    maximum: null,
    tolerance: null,
    values: [],
    unit: "lots",
    text_value: null,
    availability: "supported",
    raw_text: "Submit two independently mixed topcoat lots.",
    source_context: "independently mixed topcoat lots",
    source_pages: [1],
    normalization_state: "parsed",
    configuration: null,
    sequence: null,
    source_atom_ids: [],
  });
  // Display-only fixture: this test must never turn presentation grouping into a source edit.
  await page.route(`**/api/specifications/${documentId}`, async (route) => {
    await route.fulfill({ json: displayed });
  });
  await page.goto(
    `/specifications?document=${documentId}&requirement=${selected.id}`,
  );
  const operating = page.getByRole("table", { name: "Condition parameters" });
  await expect(
    operating.getByText("Submitted lot count", { exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", {
      name: "View extraction evidence",
      exact: true,
    })
    .click();
  await page
    .getByRole("tab", { name: "Sample & instructions", exact: true })
    .click();
  await expect(
    page.getByText("Submitted lot count", { exact: true }),
  ).toBeVisible();
  const dialog = await editRequirement(
    page,
    "Sample plan",
    "Submitted lot count",
  );
  await expect(
    dialog.getByRole("tab", { name: "Sample plan", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    dialog.getByText("Sample plan / instruction", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByLabel("Value", { exact: true })).toHaveValue("2");
  await dialog.getByRole("tab", { name: "Conditions", exact: true }).click();
  await dialog.getByLabel("Choose requirement", { exact: true }).click();
  await expect(
    page
      .getByRole("option")
      .filter({ has: page.getByText("Submitted lot count", { exact: true }) }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  const after = await (
    await request.get(`/api/specifications/${documentId}`)
  ).json();
  expect(after.facts_version).toBe(source.facts_version);
  expect(after.run).toEqual(source.run);
  expect(normalized.claims.at(-1)!.kind).toBe("condition");
});

test("review keeps a tall PDF, separates parameters from prose, and opens one focused edit", async ({
  page,
  request,
}, testInfo) => {
  expect(
    (
      await request.post("/api/workspace/reset", {
        data: { acknowledged: true },
      })
    ).ok(),
  ).toBeTruthy();
  const imported = await request.post("/api/specifications/worked-example");
  expect(imported.ok()).toBeTruthy();
  const { document_id: documentId } = await imported.json();
  const source = (await (
    await request.get(`/api/specifications/${documentId}`)
  ).json()) as SpecificationData;
  const selected = source.run!.extraction.requirements[0];
  const claims = source.normalized_requirements![selected.id].claims;
  const parameter = claims.find(
    (claim) => claim.kind === "condition" && claim.parameter_id,
  )!;
  expect(parameter).toBeTruthy();
  if (testInfo.project.name === "desktop")
    await page.setViewportSize({ width: 1440, height: 760 });
  await page.goto(
    `/specifications?document=${documentId}&requirement=${selected.id}`,
  );
  const table = page.getByRole("table", { name: "Condition parameters" });
  await expect(table).toBeVisible();
  await expect(
    table.getByText(parameter.label, { exact: true }).first(),
  ).toBeVisible();
  const evidence = page.getByRole("button", {
    name: "View extraction evidence",
    exact: true,
  });
  const waitForAccordions = () =>
    expect
      .poll(() =>
        page
          .locator(".MuiCollapse-root")
          .evaluateAll((nodes) =>
            nodes.every(
              (node) =>
                node.classList.contains("MuiCollapse-entered") ||
                node.classList.contains("MuiCollapse-hidden"),
            ),
          ),
      )
      .toBe(true);
  await expect(evidence).toHaveAttribute("aria-expanded", "false");
  await waitForAccordions();
  const identities = page.getByRole("region", {
    name: "Test and method",
    exact: true,
  });
  // The chosen name is the selector itself. It only appears once in the visible workbench.
  const visibleName = await identities
    .getByRole("heading", { level: 2 })
    .innerText();
  await expect(
    identities.getByRole("combobox", { name: "Selected test" }),
  ).toHaveValue(visibleName);
  await expect(
    page
      .getByRole("region", { name: "Extracted test review" })
      .getByText(visibleName, { exact: true })
      .filter({ visible: true }),
  ).toHaveCount(1);
  await expect(
    table.getByRole("columnheader", { name: "Parameter & PDF source" }),
  ).toBeVisible();
  await expect(identities.getByRole("heading", { level: 2 })).toHaveAttribute(
    "title",
    selected.original_test_name,
  );
  await expect(identities.getByText("Method", { exact: true })).toBeVisible();
  const fieldSources = page.getByRole("group", {
    name: "Test and method sources",
  });
  await expect(fieldSources).not.toBeVisible();
  await expect(identities).toContainText(selected.requested_methods[0].code);
  // Read one layout frame. Separate boundingBox calls can straddle the
  // analysis-settings collapse and falsely reverse the nearby elements.
  await expect
    .poll(() =>
      evidence.evaluate((button) => {
        const identity = document.querySelector(
          'section[aria-label="Test and method"]',
        )!;
        const selector = identity.querySelector('[role="combobox"]')!;
        const parameters = document.querySelector(
          'table[aria-label="Condition parameters"]',
        )!;
        return (
          Boolean(
            identity.compareDocumentPosition(button) &
            Node.DOCUMENT_POSITION_FOLLOWING,
          ) &&
          identity.getBoundingClientRect().bottom <=
            button.getBoundingClientRect().top + 1 &&
          selector.getBoundingClientRect().width >=
            identity.getBoundingClientRect().width * 0.95 &&
          button.getBoundingClientRect().bottom <=
            parameters.getBoundingClientRect().top
        );
      }),
    )
    .toBe(true);
  await evidence.click();
  await expect(evidence).toHaveAttribute("aria-expanded", "true");
  await expect(
    fieldSources.getByRole("button", { name: /^View name source on PDF page/ }),
  ).toHaveText(/^Test name · page \d+$/);
  await expect(
    fieldSources.getByRole("button", {
      name: /^View method source on PDF page/,
    }),
  ).toHaveText(/^Method · page \d+$/);
  await expect(
    page.getByText(selected.evidence[0].quote, { exact: true }).first(),
  ).toBeVisible();
  const evidencePages = new Set(selected.evidence.map((item) => item.page));
  expect(evidencePages.size).toBeLessThan(selected.evidence.length);
  await expect(
    page.getByRole("button", {
      name: /^Locate extraction evidence on PDF page/,
    }),
  ).toHaveCount(evidencePages.size);
  for (const { quote } of selected.evidence) {
    await expect(
      page.locator("blockquote").filter({ hasText: quote }).first(),
    ).toBeVisible();
  }
  await waitForAccordions();
  await page.screenshot({
    path: testInfo.outputPath("extraction-evidence.png"),
    animations: "disabled",
  });
  await page
    .getByRole("button", {
      name: `Locate extraction evidence on PDF page ${selected.evidence[0].page}`,
      exact: true,
    })
    .first()
    .click();
  await expect(
    page.getByRole("img", { name: /PDF page/ }).first(),
  ).toBeVisible();
  await evidence.click();
  await expect(
    page.getByRole("button", {
      name: "Original specification wording",
      exact: true,
    }),
  ).toHaveCount(0);
  const locator = table
    .getByRole("button", {
      name: `View condition source on PDF page ${parameter.source_pages[0]} for ${parameter.label}`,
      exact: true,
    })
    .first();
  const response = page.waitForResponse(
    (res) =>
      res.url().includes(`/api/specifications/${documentId}/pages/`) &&
      res.url().includes(`claim_id=${encodeURIComponent(parameter.id)}`),
  );
  await locator.click();
  const rendered = await response;
  expect(rendered.ok()).toBeTruthy();
  expect(["parameter", "item"]).toContain(
    rendered.headers()["x-highlight-scope"],
  );
  await expect(
    page.getByRole("img", { name: /PDF page/ }).first(),
  ).toBeVisible();
  if (testInfo.project.name === "desktop") {
    const viewport = page.getByRole("region", {
      name: "Source document scroll area",
    });
    // The workbench now uses available laptop height instead of overflowing
    // below the viewport to maintain a fixed 680px panel.
    await expect
      .poll(() =>
        viewport.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          const actions = document.querySelector(
            '[aria-label="Source review actions"]',
          )!;
          const footer = actions.getBoundingClientRect();
          return (
            bounds.height >= 280 &&
            bounds.bottom <= innerHeight &&
            footer.top >= 0 &&
            footer.bottom <= innerHeight
          );
        }),
      )
      .toBe(true);
    await viewport.evaluate((element) => {
      element.scrollTop = 30;
    });
    await page.getByRole("tab", { name: /^Test specification \(/ }).click();
    expect(await viewport.evaluate((element) => element.scrollTop)).toBe(30);
    await page.getByRole("tab", { name: /^Conditions \(/ }).click();
  }
  await expect(
    page.getByRole("button", { name: /^Edit parameter / }),
  ).toHaveCount(0);
  const dialog = await editRequirement(page, "Conditions", parameter.label);
  await expect(
    dialog.getByRole("tab", { name: "Conditions", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    dialog.getByText("Edit one requirement", { exact: true }),
  ).toHaveCount(1);
  await expect(dialog.getByLabel("Parameter", { exact: true })).toBeVisible();
  await expect(
    dialog.getByText(parameter.raw_text, { exact: true }).first(),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("source-editor-focused.png"),
    animations: "disabled",
  });
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.screenshot({
    path: testInfo.outputPath("source-review-single-edit.png"),
    animations: "disabled",
  });
  const after = (await (
    await request.get(`/api/specifications/${documentId}`)
  ).json()) as SpecificationData;
  expect(after.facts_version).toBe(source.facts_version);
  expect(after.run!.raw_response).toBe(source.run!.raw_response);
  const dimensions = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth,
  }));
  expect(dimensions.width).toBeLessThanOrEqual(dimensions.viewport + 1);
});

test("a source-backed numeric draft can be corrected without duplicating its native atom", async ({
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
  const { document_id: documentId } = await imported.json();
  const url = `/api/specifications/${documentId}`;
  const original = (await (await request.get(url)).json()) as SpecificationData;
  const selected = original.run!.extraction.requirements[0];
  const evidence = selected.evidence.find((item) =>
    item.quote.includes("five cycles"),
  )!;
  const nativeId = "human_atom_unclear_cycles";
  const requirements = structuredClone(original.run!.extraction.requirements);
  requirements[0].atomic_claims = [
    {
      id: nativeId,
      parameter_id: null,
      label: "Cycles",
      kind: "condition",
      stage: "thermal_cycle",
      operator: "=",
      value: "5",
      minimum: null,
      maximum: null,
      tolerance: null,
      values: [],
      unit: "cycles",
      text_value: null,
      availability: "supported",
      raw_text: evidence.quote,
      source_pages: [evidence.page],
      normalization_state: "unresolved",
      configuration: null,
      sequence: null,
    },
  ];
  const seeded = await request.post(`${url}/facts`, {
    data: {
      run_id: original.run!.run_id,
      expected_version: original.facts_version ?? 0,
      expected_review_version: original.review!.version,
      requirements,
      note: "Prepare an unclassified but source-backed numeric draft for a browser correction test.",
    },
  });
  expect(seeded.ok(), await seeded.text()).toBeTruthy();
  const before = (await seeded.json()) as SpecificationData;
  const guarded = before.normalized_requirements![selected.id].claims.find(
    (claim) => claim.source_atom_ids?.includes(nativeId),
  )!;
  expect(guarded.parameter_id).toBe("cycles");
  await page.goto(
    `/specifications?document=${documentId}&requirement=${selected.id}`,
  );
  const table = page.getByRole("table", { name: "Condition parameters" });
  const row = table
    .getByRole("row")
    .filter({ has: page.getByText("Cycles", { exact: true }) })
    .first();
  await expect(row.getByText("5 cycles", { exact: true })).toBeVisible();
  const dialog = await editRequirement(page, "Conditions", "Cycles");
  await dialog.getByLabel("Parameter", { exact: true }).click();
  await page.getByRole("option", { name: "Cycle count", exact: true }).click();
  await dialog.getByLabel("Value", { exact: true }).fill("999");
  await dialog
    .getByRole("button", { name: "Save corrected draft", exact: true })
    .click();
  await expect(dialog.getByRole("alert")).toContainText(
    "not in this parameter's source quotation",
  );
  const rejected = (await (await request.get(url)).json()) as SpecificationData;
  expect(rejected.facts_version).toBe(before.facts_version);
  await dialog.getByLabel("Value", { exact: true }).fill("5");
  await dialog
    .getByRole("button", { name: "Save corrected draft", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  const after = (await (await request.get(url)).json()) as SpecificationData;
  const atoms = after.run!.extraction.requirements[0].atomic_claims!;
  expect(atoms).toHaveLength(1);
  expect(atoms[0].id).toBe(nativeId);
  const registry = await (await request.get("/api/parameters")).json();
  expect(atoms[0].parameter_id).toBe(
    registry.parameters.find(
      (item: { label: string }) => item.label === "Cycle count",
    ).id,
  );
  expect(atoms[0].value).toBe("5");
  expect(atoms[0].availability).toBe("supported");
  expect(atoms[0].raw_text).toBe(evidence.quote);
  expect(atoms[0].source_pages).toEqual([evidence.page]);
  expect(after.facts_version).toBe((before.facts_version ?? 0) + 1);
  expect(after.run!.raw_response).toBe(original.run!.raw_response);
  expect(after.facts_revision!.note).toBe(
    "User edited extracted test information.",
  );
});
