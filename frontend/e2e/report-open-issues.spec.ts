import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import type {
  ComparisonCheck,
  ComparisonData,
  ComparisonRequirement,
  CustomerClarificationEvent,
} from "../src/comparisonTypes";

const cycling = "Thermal cycling";
const immersion = "Water immersion";
const firstMethod = "ISO 123";
const secondMethod = "ISO 123:2025";

function check(
  label: string,
  requested: string,
  status: ComparisonCheck["status"],
  kind = "condition",
): ComparisonCheck {
  return {
    label,
    requested,
    status,
    kind,
    parameter_id: kind === "source" ? "source_review" : label.toLowerCase(),
    stage: null,
    unit: null,
    declared: status === "gap" ? "Maximum 50 °C" : null,
    reason: `Saved finding for ${requested}.`,
    source_pages: [2],
    requirement_claim: {
      raw_text: `Original specification wording for ${requested}.`,
      normalization_state: "normalized",
    },
  };
}

function requirement(
  id: string,
  test_name: string,
  methods: string[],
  checks: ComparisonCheck[],
  status: ComparisonRequirement["comparison"]["status"],
): ComparisonRequirement {
  return {
    requirement_id: id,
    test_name,
    methods,
    capability_id: null,
    source_review_state: "confirmed",
    comparison: { status, checks },
  };
}

async function openReport(
  page: Page,
  request: APIRequestContext,
  requirements: ComparisonRequirement[],
  metadata: Pick<ComparisonData, "source_run_id"> = {},
) {
  const receipt = await request.post("/api/specifications/worked-example");
  expect(receipt.ok()).toBeTruthy();
  const { document_id: id } = await receipt.json();
  const path = `/api/comparisons/${id}`;
  const original = await request.get(path);
  expect(original.ok()).toBeTruthy();
  const report: ComparisonData = { ...(await original.json()), ...metadata };
  report.requirements = requirements;
  report.assessment_reviews = {};
  report.customer_clarifications = {};
  report.summary = {};
  for (const row of requirements) {
    const key = row.comparison.status;
    report.summary[key] = (report.summary[key] ?? 0) + 1;
  }
  await page.route(`**${path}`, (route) => route.fulfill({ json: report }));
  const mutations: string[] = [];
  page.on("request", (sent) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(sent.method())) {
      mutations.push(`${sent.method()} ${new URL(sent.url()).pathname}`);
    }
  });
  await page.goto(`/reports?document=${id}`);
  const tab = page.getByRole("tab", { name: "Open issues", exact: true });
  await tab.click();
  return {
    tab,
    region: page.getByRole("region", { name: "Open issues", exact: true }),
    table: page.getByRole("table", { name: "Open requirement checks" }),
    mutations,
  };
}

async function revealFilters(page: Page) {
  const filters = page.getByRole("button", {
    name: "Filter checks",
    exact: true,
  });
  if (
    (await filters.isVisible()) &&
    (await filters.getAttribute("aria-expanded")) === "false"
  ) {
    await filters.click();
  }
}

test("a long route clarification leads with the finding and reveals its PDF evidence on demand", async ({
  page,
  request,
}, testInfo) => {
  const title = "Scored-grid paint retention (cross-cut adhesion)";
  const requested =
    "must identify the cutting spacing, tape, scoring and rating scale before any results are compared";
  const reason =
    "ASTM D1037-20 route identification is not declared; lab offers only ISO 60038:2021.";
  const routeCheck: ComparisonCheck = {
    ...check("Source detail", requested, "unknown"),
    id: "route-identification",
    comparison_basis: "semantic_alignment",
    comparison_metadata: [{ semantic_inference: true, reason }],
    reason,
    requirement_claim: {
      normalization_state: "normalized",
      raw_text: requested,
      source_context: "ASTM D1037-20 route",
    },
  };
  const { table, mutations } = await openReport(page, request, [
    requirement(
      "req_001",
      title,
      ["ISO 60038:2021"],
      [routeCheck],
      "needs_information",
    ),
  ]);
  const trigger = table.getByRole("button", {
    name: `Review check: ${requested} for ${title}`,
    exact: true,
  });
  await trigger.click();
  const drawer = page.getByRole("dialog", {
    name: "Reason for Source detail",
    exact: true,
  });
  await expect(
    drawer.getByRole("heading", { name: "ASTM D1037-20 route", exact: true }),
  ).toBeVisible();
  const attribution = drawer.getByRole("group", { name: "Assessment reason" });
  await expect(attribution.getByText("AI", { exact: true })).toBeVisible();
  await expect(attribution.getByText(reason, { exact: true })).toBeVisible();
  await expect(
    drawer.getByText("Needs information", { exact: true }),
  ).toBeVisible();
  const value = drawer.getByText(requested, { exact: true });
  const declaration = drawer.getByText("No matching lab declaration recorded", {
    exact: true,
  });
  await expect(value).toBeHidden();
  await expect(declaration).toBeHidden();
  await page.screenshot({
    path: testInfo.outputPath("finding-route-overview.png"),
    animations: "disabled",
  });

  await drawer
    .getByText("Comparison & evidence · Page 2", { exact: true })
    .click();
  await expect(value).toHaveCount(1);
  await expect(value).toBeVisible();
  await expect(declaration).toBeVisible();
  const source = drawer.getByRole("link", {
    name: "Open PDF page 2",
    exact: true,
  });
  await expect(source).toHaveAttribute(
    "href",
    /\/specifications\?document=[^&]+&requirement=req_001&page=2$/,
  );
  await expect(source).toHaveAttribute("target", "_blank");
  await page.screenshot({
    path: testInfo.outputPath("finding-route-evidence.png"),
    animations: "disabled",
  });
  const popup = page.waitForEvent("popup");
  await source.click();
  const pdf = await popup;
  await expect(
    pdf.getByRole("heading", { name: "PDF review", exact: true }),
  ).toBeVisible();
  await expect(pdf.getByLabel("Page of 2", { exact: true })).toHaveValue("2");
  await pdf.close();
  await drawer
    .getByRole("button", { name: "Close explanation", exact: true })
    .click();
  await expect(trigger).toBeFocused();
  expect(mutations).toEqual([]);
});

test("open issues show each included finding once and combine issue, method, and text filters", async ({
  page,
  request,
}) => {
  const hidden = check("Excluded temperature", "105 °C", "gap");
  const { table, region, mutations } = await openReport(page, request, [
    requirement(
      "cycle",
      cycling,
      [firstMethod, secondMethod],
      [
        check("Temperature", "75 °C", "gap"),
        check("Temperature", "45 °C", "unknown"),
        check("Panel finish", "Matte", "supported"),
        check("Operator note", "Use gloves", "informational"),
      ],
      "partially_matched",
    ),
    requirement(
      "water",
      immersion,
      [firstMethod],
      [
        check("Duration", "2 h", "unknown"),
        check("Source text", "Check printed value", "unknown", "source"),
      ],
      "needs_information",
    ),
    requirement(
      "wash",
      "Wash resistance",
      [],
      [check("Wash cycles", "100 washes", "unknown")],
      "needs_information",
    ),
    {
      ...requirement(
        "excluded-source",
        "Source exclusion",
        [],
        [hidden],
        "excluded",
      ),
      source_review_state: "excluded",
    },
    {
      ...requirement(
        "excluded-scope",
        "Scope exclusion",
        [],
        [hidden],
        "not_matched",
      ),
      report_scope_exclusion: {
        note: "Outside quote",
        occurred_at: "2026-11-30",
      },
    },
  ]);
  const rows = table.getByRole("row").filter({ has: page.getByRole("button") });
  await revealFilters(page);
  const type = region.getByRole("combobox", { name: "Issue type" });
  const method = region.getByRole("combobox", { name: "Method", exact: true });
  const search = region.getByRole("searchbox", { name: "Search test or item" });
  const view = (name: string) =>
    table.getByRole("button", { name, exact: true });

  await expect(rows).toHaveCount(5);
  await expect(region.getByText("Page 1 of 1", { exact: true })).toBeVisible();
  await search.fill("ISO123:2025");
  await expect(rows).toHaveCount(2);
  await search.clear();
  await expect(table.getByText(cycling, { exact: true })).toHaveCount(1);
  const cycleGroup = table.getByRole("rowgroup").filter({
    has: page.getByText(cycling, { exact: true }),
  });
  await expect(cycleGroup.getByRole("button")).toHaveCount(2);
  await expect(cycleGroup).toContainText(`${firstMethod} · ${secondMethod}`);
  await expect(table).not.toContainText(
    /Panel finish|Operator note|Excluded temperature/,
  );
  await type.selectOption({ label: "Check source PDF" });
  await view(`Review check: Source text for ${immersion}`).click();
  const sourceDrawer = page.getByRole("dialog", {
    name: "Reason for Source text",
  });
  const sourceLink = sourceDrawer.getByRole("link", {
    name: "Review source PDF in a new tab",
  });
  await expect(sourceLink).toHaveAttribute(
    "href",
    /\/specifications\?document=[^&]+&requirement=water&page=2$/,
  );
  await expect(sourceLink).toHaveAttribute("target", "_blank");
  await sourceDrawer.getByRole("button", { name: "Close explanation" }).click();
  await expect(rows).toHaveCount(1);
  await expect(
    view(`Review check: Source text for ${immersion}`),
  ).toBeVisible();

  await type.selectOption({ label: "Needs clarification" });
  await expect(rows).toHaveCount(3);
  await method.selectOption({ label: secondMethod });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("45 °C");
  await type.selectOption({ label: "Capability gap" });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("75 °C");
  await expect(rows).toContainText("Maximum 50 °C");
  await method.selectOption({ label: firstMethod });
  await expect(rows).toHaveCount(1);
  await expect(view(`Review check: Temperature for ${cycling}`)).toBeVisible();

  await type.selectOption({ label: "All issue types" });
  await expect(rows).toHaveCount(4);
  await search.fill("duration");
  await expect(rows).toHaveCount(1);
  await expect(view(`Review check: Duration for ${immersion}`)).toBeVisible();
  await search.fill("unrelated test");
  await expect(rows).toHaveCount(0);
  await expect(
    region.getByText("No open checks match these filters."),
  ).toBeVisible();
  await search.fill(immersion);
  await expect(rows).toHaveCount(2);
  await search.clear();
  await method.selectOption({ label: "No method recorded" });
  await expect(rows).toHaveCount(1);
  await expect(
    view("Review check: Wash cycles for Wash resistance"),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(1);
  expect(mutations).toEqual([]);
});

test("a later page survives drill-down and returning to the issue list", async ({
  page,
  request,
}) => {
  // 23 tests with 20 checks plus a 12-check test that continues onto page 48.
  const requirements = Array.from({ length: 24 }, (_, index) => {
    const final = index === 23;
    const checks = Array.from({ length: final ? 12 : 20 }, (_, step) =>
      check(`Cycle step ${step + 1}`, `Step ${step + 1}`, "unknown"),
    );
    return requirement(
      `cycle-${index + 1}`,
      final ? cycling : `Coating cycle ${index + 1}`,
      [firstMethod],
      checks,
      "needs_information",
    );
  });
  const { table, region, tab, mutations } = await openReport(
    page,
    request,
    requirements,
  );
  await revealFilters(page);
  const type = region.getByRole("combobox", { name: "Issue type" });
  await type.selectOption({ label: "Needs clarification" });
  const pages = region.getByRole("combobox", { name: "Issue page" });
  const rows = table.getByRole("row").filter({ has: page.getByRole("button") });
  const previous = region.getByRole("button", {
    name: "Previous page of open checks",
  });
  const next = region.getByRole("button", { name: "Next page of open checks" });
  await expect(pages.locator("option")).toHaveCount(48);
  await expect(previous).toBeDisabled();
  await expect(next).toBeInViewport();
  if ((page.viewportSize()?.width ?? 0) < 600) {
    await page.evaluate(() =>
      window.scrollTo(0, document.documentElement.scrollHeight / 2),
    );
    await expect(next).toBeInViewport({ ratio: 1 });
  }
  await next.click();
  await expect(pages).toHaveValue("2");
  await expect(region.getByRole("status")).toHaveText(
    "11–20 of 472 open checks",
  );
  await previous.click();
  await expect(pages).toHaveValue("1");
  await expect(rows).toHaveCount(10);
  await pages.selectOption("24");
  await expect(rows).toHaveCount(10);
  await pages.selectOption("48");
  await expect(next).toBeDisabled();
  await expect(region.getByRole("status")).toHaveText(
    "471–472 of 472 open checks",
  );
  await expect(table.getByText(cycling, { exact: true })).toBeVisible();
  await expect(table.getByText(firstMethod, { exact: true })).toBeVisible();
  await expect(rows).toHaveCount(2);
  const action = rows.last().getByRole("button");
  const label = await action.getAttribute("aria-label");
  await action.click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "View test comparison" })
    .click();
  await tab.click();
  await expect(type.locator("option:checked")).toHaveText(
    "Needs clarification",
  );
  await expect(pages).toHaveValue("48");
  await expect(rows).toHaveCount(2);
  await expect(action).toHaveAccessibleName(label!);
  await region
    .getByRole("combobox", { name: "Test item", exact: true })
    .selectOption("cycle-1");
  await expect(pages).toHaveValue("1");
  await expect(rows).toHaveCount(10);
  await expect(region.getByRole("status")).toHaveText(
    "1–10 of 20 open checks · 472 total",
  );
  expect(mutations).toEqual([]);
});

test("a report with only supported checks and notes shows an empty issues list", async ({
  page,
  request,
}) => {
  const { region, mutations } = await openReport(page, request, [
    requirement(
      "cycle",
      cycling,
      [firstMethod],
      [
        check("Panel finish", "Matte", "supported"),
        check("Operator note", "Use gloves", "informational"),
      ],
      "fully_matched",
    ),
  ]);
  await expect(
    region.getByText("No open requirement checks in this report."),
  ).toBeVisible();
  await expect(
    region.getByRole("button", { name: /^(?:Review|View) check: .* for / }),
  ).toHaveCount(0);
  expect(mutations).toEqual([]);
});

test("keyboard drill-down preserves the exact repeated check, evidence, filter state, and list focus", async ({
  page,
  request,
}) => {
  // Older reports can repeat a parameter label and omit check IDs.
  const cold = check("Temperature", "−20 °C", "unknown");
  const hot = check("Temperature", "70 °C", "unknown");
  const { table, region, tab, mutations } = await openReport(page, request, [
    requirement(
      "water",
      immersion,
      [firstMethod],
      [check("Duration", "2 h", "unknown")],
      "needs_information",
    ),
    requirement(
      "cycle",
      cycling,
      [firstMethod, secondMethod],
      [cold, hot],
      "needs_information",
    ),
  ]);
  // The comparison may already be filtered to a different test when the
  // reviewer follows a finding from the document-wide list.
  await page.getByRole("tab", { name: "Comparison", exact: true }).click();
  await page.getByPlaceholder("Search test or method").fill(immersion);
  await expect(
    page.getByRole("button", { name: cycling, exact: true }),
  ).toHaveCount(0);
  await tab.click();
  await revealFilters(page);
  const type = region.getByRole("combobox", { name: "Issue type" });
  const method = region.getByRole("combobox", { name: "Method", exact: true });
  const search = region.getByRole("searchbox", { name: "Search test or item" });
  await type.selectOption({ label: "Needs clarification" });
  await method.selectOption({ label: secondMethod });
  await search.fill("Temperature");
  const row = table.getByRole("row").filter({ hasText: hot.requested });
  const trigger = row.getByRole("button", {
    name: `Review check: Temperature for ${cycling}`,
    exact: true,
  });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Reason for Temperature" });
  await expect(dialog).toContainText("Why this result?");
  await expect(dialog.getByText(hot.reason, { exact: true })).toBeVisible();
  await expect(dialog).not.toContainText(cold.reason);
  await dialog.getByText(/Specification evidence.*Page 2/).click();
  await expect(
    dialog.getByText(hot.requirement_claim!.raw_text!, { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Space");
  await dialog.getByRole("button", { name: "View test comparison" }).click();
  const detail = page.getByRole("region", { name: "Selected test details" });
  await expect(
    detail.getByRole("heading", { name: cycling, exact: true }),
  ).toBeVisible();
  await expect(
    detail.getByRole("button", { name: "Conditions", exact: true }),
  ).toHaveAttribute("aria-expanded", "true");
  const result = detail
    .getByRole("row")
    .filter({ hasText: hot.requested })
    .getByRole("button", { name: "Reason for Temperature" });
  await expect(result).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog.getByText(hot.reason, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await tab.click();
  await expect(type.locator("option:checked")).toHaveText(
    "Needs clarification",
  );
  await expect(method.locator("option:checked")).toHaveText(secondMethod);
  await expect(search).toHaveValue("Temperature");
  await expect(trigger).toBeVisible();
  expect(mutations).toEqual([]);
});

test("multiple open findings lead to the exact test and can be cleared back to the whole specification", async ({
  page,
  request,
}) => {
  const { region, tab, mutations } = await openReport(page, request, [
    requirement(
      "A",
      cycling,
      [firstMethod],
      [
        check("Duration", "2 h", "supported"),
        check("Panel finish", "Matte", "unknown"),
      ],
      "needs_information",
    ),
    {
      ...requirement(
        "B",
        immersion,
        [firstMethod],
        [
          check("Water temp", "90 °C", "gap"),
          check("Duration", "4 h", "unknown"),
        ],
        "partially_matched",
      ),
      capability_id: "immersion/B",
    },
  ]);
  await page.getByRole("tab", { name: "Comparison", exact: true }).click();
  const detail = page.getByRole("region", { name: "Selected test details" });
  await expect(detail.getByRole("heading", { name: immersion })).toBeVisible();
  await detail
    .getByRole("button", { name: "View 2 open checks for this test" })
    .click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(region.getByRole("status")).toContainText(
    "2 open checks · 3 total",
  );
  await expect(
    region.getByRole("button", {
      name: "Review check: Water temp for Water immersion",
    }),
  ).toBeVisible();
  await expect(
    region.getByRole("button", {
      name: "Review check: Panel finish for Thermal cycling",
    }),
  ).toHaveCount(0);
  await region
    .getByRole("button", {
      name: "Review check: Water temp for Water immersion",
      exact: true,
    })
    .click();
  const reason = page.getByRole("dialog", { name: "Reason for Water temp" });
  const capability = reason.getByRole("link", {
    name: "Review lab capability",
    exact: true,
  });
  await expect(capability).toHaveAttribute(
    "href",
    "/my-lab?capability=immersion%2FB",
  );
  await expect(capability).toHaveAttribute("target", "_blank");
  await reason.getByRole("button", { name: "Close explanation" }).click();
  await revealFilters(page);
  const testItem = region.getByRole("combobox", {
    name: "Test item",
    exact: true,
  });
  await expect(testItem).toHaveValue("B");
  await testItem.selectOption("A");
  await expect(
    region.getByRole("button", {
      name: "Review check: Panel finish for Thermal cycling",
    }),
  ).toBeVisible();
  await region
    .getByRole("button", { name: "Clear filters", exact: true })
    .click();
  await expect(region.getByRole("status")).toHaveText("3 open checks");
  expect(mutations).toEqual([]);
});

test("a single open finding opens its exact reason in the comparison and returns focus to its count", async ({
  page,
  request,
}) => {
  // This legacy report has two identically named checks without individual IDs
  // and no source run against which a question could be recorded.
  const cold = check("Temperature", "−20 °C", "supported");
  const hot = check("Temperature", "70 °C", "unknown");
  const { tab, mutations } = await openReport(
    page,
    request,
    [
      requirement(
        "cycle",
        cycling,
        [firstMethod],
        [cold, hot],
        "needs_information",
      ),
    ],
    { source_run_id: undefined },
  );
  await expect(
    page.getByRole("button", {
      name: `View check: Temperature for ${cycling}`,
      exact: true,
    }),
  ).toBeVisible();
  const comparison = page.getByRole("tab", { name: "Comparison", exact: true });
  await comparison.click();
  const count = page.getByRole("button", {
    name: "View 1 open check for this test",
    exact: true,
  });
  await count.focus();
  await page.keyboard.press("Enter");
  const reason = page.getByRole("dialog", { name: "Reason for Temperature" });
  await expect(reason.getByText(hot.reason, { exact: true })).toBeVisible();
  await expect(reason.getByText(cold.reason, { exact: true })).toHaveCount(0);
  await expect(
    reason.getByRole("button", { name: "Record question", exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(comparison).toHaveAttribute("aria-selected", "true");
  await expect(tab).toHaveAttribute("aria-selected", "false");
  await expect(count).toBeFocused();
  expect(mutations).toEqual([]);
});

test("recording a question from a finding writes once to that test and preserves its machine results", async ({
  page,
  request,
}, testInfo) => {
  expect(
    (
      await request.post("/api/workspace/reset", {
        data: { acknowledged: true },
      })
    ).ok(),
  ).toBe(true);
  const lab = await (await request.get("/api/lab")).json();
  expect(
    (
      await request.post("/api/lab/example", {
        data: { version: lab.version, example: "csp301" },
      })
    ).ok(),
  ).toBe(true);
  const receipt = await request.post("/api/specifications/worked-example");
  expect(receipt.ok()).toBe(true);
  const { document_id } = await receipt.json();
  const path = `/api/comparisons/${document_id}`;
  const before: ComparisonData = await (await request.get(path)).json();
  const target = before.requirements.find((item) =>
    item.comparison.checks.some(
      (c) => c.status === "unknown" && c.kind !== "source",
    ),
  )!;
  const finding = target.comparison.checks.find(
    (c) => c.status === "unknown" && c.kind !== "source",
  )!;
  const mutations: string[] = [];
  page.on("request", (sent) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(sent.method()))
      mutations.push(sent.method() + " " + new URL(sent.url()).pathname);
  });

  await page.goto(`/reports?document=${document_id}`);
  await page.getByRole("tab", { name: "Open issues", exact: true }).click();
  const list = page.getByRole("region", { name: "Open issues", exact: true });
  await revealFilters(page);
  await list
    .getByRole("combobox", { name: "Test item", exact: true })
    .selectOption(target.requirement_id);
  await list
    .getByRole("combobox", { name: "Issue type", exact: true })
    .selectOption({ label: "Needs clarification" });
  const row = list.locator("tbody tr.issue-check").first();
  await row.getByRole("button").click();
  const reason = page.getByRole("dialog", {
    name: `Reason for ${finding.label}`,
    exact: true,
  });
  const record = reason.getByRole("button", {
    name: "Record question",
    exact: true,
  });
  await record.click();
  const form = page.getByRole("form", { name: "Record question", exact: true });
  const text = form.getByRole("textbox", { name: /Question/ });
  await expect(text).toBeVisible();
  const supplied = (finding.requested || finding.label).trim().slice(0, 20);
  expect(await text.inputValue()).toContain(supplied);
  await text.fill("This draft should not be saved.");
  await form.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(form).not.toBeVisible();
  await expect(reason).toBeVisible();
  expect(mutations).toEqual([]);

  // Use the other finding entry point for the actual save.
  await reason
    .getByRole("button", { name: "View test comparison", exact: true })
    .click();
  const detail = page.getByRole("region", {
    name: "Selected test details",
    exact: true,
  });
  await expect(
    detail.getByRole("heading", { name: target.test_name, exact: true }),
  ).toBeVisible();
  await expect(page.locator(":focus")).toHaveAccessibleName(
    `Reason for ${finding.label}`,
  );
  await page.keyboard.press("Enter");
  await record.click();
  const question =
    "Which test conditions does the customer require for this measurement?";
  await text.fill(question);
  const write = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === `${path}/clarifications`,
  );
  await form
    .getByRole("button", { name: "Save question", exact: true })
    .click();
  const response = await write;
  expect(response.ok()).toBe(true);
  expect(response.request().postDataJSON()).toMatchObject({
    event_kind: "question",
    origin_scope: "check",
    text: question,
    requirement_id: target.requirement_id,
    comparison_id: before.comparison_id,
  });
  const after: ComparisonData = await (await request.get(path)).json();
  expect(
    after.customer_clarifications?.[target.requirement_id]?.events,
  ).toEqual([
    expect.objectContaining({
      event_kind: "question",
      text: question,
      requirement_id: target.requirement_id,
      origin: expect.objectContaining({
        scope: "check",
        check_index: target.comparison.checks.indexOf(finding),
        label: finding.label,
      }),
    }),
  ]);
  expect(after.requirements).toEqual(before.requirements);
  expect(after.assessment_reviews).toEqual(before.assessment_reviews);
  expect(after.summary).toEqual(before.summary);
  expect(mutations).toEqual([`POST ${path}/clarifications`]);
  await page.reload();
  await page.getByRole("tab", { name: "Comparison", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Requested tests" })
    .getByRole("button", { name: target.test_name, exact: true })
    .click();
  await page
    .getByRole("button", { name: "Customer clarifications", exact: true })
    .click();
  const thread = page.getByRole("dialog", {
    name: "Customer clarifications",
    exact: true,
  });
  const savedQuestion = thread
    .getByRole("listitem")
    .filter({ hasText: question });
  const sourceLink = savedQuestion.getByRole("button", {
    name: /^View requirement:/,
  });
  await expect(sourceLink).toBeVisible();
  await expect(
    savedQuestion.getByText(question, { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("question-origin-in-test.png"),
    animations: "disabled",
  });
  await sourceLink.click();
  await expect(thread).not.toBeVisible();
  await expect(page.locator(":focus")).toHaveAccessibleName(
    `Reason for ${finding.label}`,
  );
  await expect(page.locator(".reading-row:focus-within")).toHaveCSS(
    "outline-style",
    "solid",
  );
  expect(mutations).toEqual([`POST ${path}/clarifications`]);

  // Return to this check from the whole-test log and continue the same conversation.
  await page.keyboard.press("Enter");
  const pending = reason.getByRole("button", {
    name: "View question · Awaiting reply",
    exact: true,
  });
  await pending.click();
  await expect(thread.getByRole("listitem")).toHaveCount(1);
  await expect(thread.getByText(question, { exact: true })).toBeVisible();
  await expect(form).not.toBeVisible();
  const another = thread.getByRole("button", {
    name: "Record another question",
    exact: true,
  });
  await another.click();
  await form.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(another).toBeVisible();
  await another.click();
  const second = "Should we report this check for each lot separately?";
  await text.fill(second);
  await form
    .getByRole("button", { name: "Save question", exact: true })
    .click();

  const pluralPending = reason.getByRole("button", {
    name: "View questions · Awaiting reply",
    exact: true,
  });
  const replyForm = page.getByRole("form", {
    name: "Record customer reply",
    exact: true,
  });
  for (const [wording, reply] of [
    [question, "Use the conditions specified for the initial measurement."],
    [second, "Yes. Report each production lot separately."],
  ]) {
    await pluralPending.click();
    const card = thread.getByRole("listitem").filter({ hasText: wording });
    await card.getByRole("button", { name: /^Record reply/ }).click();
    await replyForm
      .getByRole("textbox", { name: /Customer reply/ })
      .fill(reply);
    await replyForm
      .getByRole("button", { name: "Save reply", exact: true })
      .click();
  }
  await reason
    .getByRole("button", { name: "View replies", exact: true })
    .click();
  await expect(thread.getByRole("listitem")).toHaveCount(2);
  await expect(
    thread.getByRole("listitem").filter({ hasText: second }),
  ).toContainText("Yes. Report each production lot separately.");
  await page.screenshot({
    path: testInfo.outputPath("requirement-replies-from-check.png"),
    animations: "disabled",
  });
  const final: ComparisonData = await (await request.get(path)).json();
  const events = final.customer_clarifications![target.requirement_id].events;
  expect(events).toHaveLength(4);
  const questions = events.filter((event) => event.event_kind === "question");
  expect(questions.map((event) => event.origin)).toEqual([
    questions[0].origin,
    questions[0].origin,
  ]);
  expect(
    events
      .filter((event) => event.event_kind === "customer_reply")
      .map((event) => event.question_id),
  ).toEqual(questions.map((event) => event.event_id));
  expect(final.check_dispositions).toEqual(before.check_dispositions);
  expect(final.requirements).toEqual(before.requirements);
  expect(mutations).toEqual(Array(4).fill(`POST ${path}/clarifications`));
});

test("opening a finding reads the newest thread and keeps a same-name check, whole-test and legacy questions separate", async ({
  page,
  request,
}) => {
  const hot = {
    ...check("Temperature", "80 °C", "unknown"),
    id: "hot",
    stage: "hot hold",
  };
  const cold = {
    ...check("Temperature", "20 °C", "unknown"),
    id: "cold",
    stage: "cold hold",
  };
  const testItem = requirement(
    "req-cycle",
    cycling,
    [firstMethod],
    [hot, cold],
    "needs_information",
  );
  const { table, mutations } = await openReport(page, request, [testItem]);
  const id = new URL(page.url()).searchParams.get("document")!;
  const path = `/api/comparisons/${id}`;
  const report: ComparisonData = await (await request.get(path)).json();
  const identity = {
    document_id: id,
    comparison_id: report.comparison_id,
    input_fingerprint: report.report_input_fingerprint!,
    source_run_id: report.source_run_id!,
    requirement_id: testItem.requirement_id,
  };
  const questions: CustomerClarificationEvent[] = [
    "Confirm the load during the hot hold?",
    "Confirm the load during the cold hold?",
    "What date is due?",
    "Legacy note",
    "Earlier hot hold question",
  ].map((text, index) => {
    const field = index === 1 ? cold : hot;
    const eventId = `question-${index + 1}`;
    return {
      ...identity,
      version: index + 1,
      event_id: eventId,
      question_id: eventId,
      client_request_id: eventId,
      event_kind: "question",
      text,
      contact: "",
      actor: "reviewer",
      created_at: "2026-11-30T10:00:00Z",
      input_fingerprint: index === 4 ? "earlier" : identity.input_fingerprint,
      origin:
        index === 3
          ? undefined
          : index === 2
            ? { scope: "test" }
            : {
                scope: "check",
                check_id: field.id,
                check_index: index === 1 ? 1 : 0,
                label: field.label,
                context: field.stage,
                requested: field.requested,
              },
    };
  });
  let reads = 0;
  await page.route(`**${path}/clarifications?**`, (route) => {
    reads++;
    return route.fulfill({
      json: { ...identity, version: questions.length, events: questions },
    });
  });
  await table
    .getByRole("row")
    .filter({ hasText: "80 °C" })
    .getByRole("button")
    .click();
  const panel = page.getByRole("dialog", {
    name: "Reason for Temperature",
    exact: true,
  });
  await expect(
    panel.getByRole("button", { name: "Record question", exact: true }),
  ).toBeVisible();
  expect(reads).toBe(0);
  await panel
    .getByRole("button", { name: "Record question", exact: true })
    .click();
  const conversation = page.getByRole("dialog", {
    name: "Customer clarifications",
    exact: true,
  });
  await expect(conversation.getByRole("listitem")).toHaveCount(1);
  await expect(
    conversation.getByText(questions[0].text, { exact: true }),
  ).toBeVisible();
  for (const other of questions.slice(1))
    await expect(
      conversation.getByText(other.text, { exact: true }),
    ).toHaveCount(0);
  await expect(
    conversation.getByRole("form", { name: "Record question", exact: true }),
  ).toHaveCount(0);
  expect(reads).toBe(1);
  expect(mutations).toEqual([]);
});

test("shared PDF wording is read once and retains each test's independent finding", async ({
  page,
  request,
}) => {
  const quote =
    "Send six 500 × 500 mm pieces from each of three production dye lots.";
  function cited(
    label: string,
    status: "unknown" | "gap",
    stage: string,
    pages: number[],
    text = quote,
  ): ComparisonCheck {
    return {
      ...check(label, label, status),
      stage,
      source_pages: pages,
      requirement_claim: { normalization_state: "normalized", raw_text: text },
    };
  }
  const { region, table, mutations } = await openReport(page, request, [
    requirement(
      "A",
      cycling,
      [firstMethod],
      [
        cited("Sample count", "unknown", "general", [1]),
        cited("Sample length", "unknown", "general", [1]),
        cited("Historic sample", "unknown", "after_cycle", [1]),
        cited("Reprinted requirement", "unknown", "general", [2]),
        cited(
          "Similar wording",
          "unknown",
          "general",
          [1],
          quote.replace("six", "five"),
        ),
      ],
      "needs_information",
    ),
    requirement(
      "B",
      immersion,
      [secondMethod],
      [
        cited("Sample width", "gap", "general", [1]),
        cited("Unlocated instruction", "unknown", "general", []),
      ],
      "partially_matched",
    ),
  ]);
  await expect(region.getByRole("status")).toHaveText("7 open checks");
  const passage = table.getByRole("button", {
    name: /Shared wording · PDF page 1/,
  });
  await expect(passage).toHaveCount(1);
  await expect(passage).toContainText("2 tests · 3 checks");
  await expect(passage).toHaveAttribute("aria-expanded", "false");
  const gap = table.getByRole("button", {
    name: `Review check: Sample width for ${immersion}`,
  });
  await expect(gap).toHaveCount(0);
  await passage.click();
  await expect(passage).toHaveAttribute("aria-expanded", "true");
  await expect(
    table.getByRole("link", { name: "Open PDF page 1" }),
  ).toHaveAttribute(
    "href",
    /\/specifications\?document=[^&]+&requirement=A&page=1$/,
  );
  await expect(gap).toBeVisible();
  const cycleGroup = table.getByRole("rowgroup", {
    name: `${cycling} checks for shared wording on PDF page 1`,
  });
  await expect(cycleGroup.getByText(cycling, { exact: true })).toHaveCount(1);
  await expect(cycleGroup.getByText(firstMethod, { exact: true })).toHaveCount(
    1,
  );
  await expect(
    cycleGroup.getByRole("button", { name: /Review check/ }),
  ).toHaveCount(2);
  const actionBox = await gap.boundingBox();
  expect(actionBox!.height).toBeLessThan(42);
  await gap.click();
  const drawer = page.getByRole("dialog", { name: "Reason for Sample width" });
  await expect(
    drawer.getByText("Maximum 50 °C", { exact: true }),
  ).toBeVisible();
  await drawer.getByRole("button", { name: "Close explanation" }).click();
  await expect(gap).toBeFocused();
  await revealFilters(page);
  await region
    .getByRole("combobox", { name: "Test item", exact: true })
    .selectOption("A");
  await expect(passage).toHaveCount(0);
  await expect(region.getByRole("status")).toContainText("5 open checks");
  await expect(
    table.getByRole("button", {
      name: `Review check: Sample count for ${cycling}`,
    }),
  ).toBeVisible();
  expect(mutations).toEqual([]);
});

test("download includes all filtered checks across pages, escapes spreadsheet formulas and omits excluded work", async ({
  page,
  request,
}) => {
  const checks = Array.from({ length: 13 }, (_, index) =>
    check(`Bath ${index + 1}`, `Target ${index + 1} °C`, "unknown"),
  );
  checks[12] = {
    ...checks[12],
    requested: '=FORMULA("unsafe")',
    reason: 'Check "cold", then warm.',
  };
  const { region, mutations } = await openReport(page, request, [
    requirement("one", cycling, [firstMethod], checks, "needs_information"),
    requirement(
      "two",
      immersion,
      [secondMethod],
      [check("Other reading", "Unique marker outside filter", "gap")],
      "partially_matched",
    ),
    requirement(
      "out",
      "Omitted test",
      [firstMethod],
      [check("Excluded item", "Exclude this record", "gap")],
      "excluded",
    ),
  ]);
  await revealFilters(page);
  await region
    .getByRole("combobox", { name: "Method", exact: true })
    .selectOption({ label: firstMethod });
  await expect(region.getByRole("status")).toHaveText(
    "1–10 of 13 open checks · 14 total",
  );
  await expect(
    region.getByText('=FORMULA("unsafe")', { exact: true }),
  ).toHaveCount(0);
  const downloading = page.waitForEvent("download");
  await region
    .getByRole("button", { name: "Export filtered checks as CSV" })
    .click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^scione-open-checks-.*\.csv$/);
  const stream = await download.createReadStream();
  if (!stream) throw new Error("The CSV download contained no readable data.");
  const parts: Buffer[] = [];
  for await (const part of stream) parts.push(Buffer.from(part));
  const csv = Buffer.concat(parts).toString("utf8");
  const rows = csv
    .replace(/^\uFEFF/, "")
    .trimEnd()
    .split("\r\n");
  expect(rows).toHaveLength(14);
  expect(rows[0]).toContain(
    '"Assessment reason","Source wording","PDF pages","Follow-up"',
  );
  expect(rows[13]).toContain(`"'=FORMULA(""unsafe"")"`);
  expect(rows[13]).toContain('"Check ""cold"", then warm."');
  expect(csv).not.toMatch(/Unique marker outside filter|Exclude this record/);
  expect(mutations).toEqual([]);
});
