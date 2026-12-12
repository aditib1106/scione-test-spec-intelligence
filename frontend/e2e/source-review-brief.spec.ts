import { expect, test } from "@playwright/test";
import type { SpecificationData } from "../src/types";

test("a short dry-film requirement shows its condition, both criteria and their PDF sources together", async ({
  page,
  request,
}, testInfo) => {
  const reset = await request.post("/api/workspace/reset", {
    data: { acknowledged: true },
  });
  expect(reset.ok()).toBeTruthy();
  const imported = await request.post("/api/specifications/worked-example");
  expect(imported.ok()).toBeTruthy();
  const { document_id: id } = await imported.json();
  const path = `/api/specifications/${id}`;
  const source = (await (await request.get(path)).json()) as SpecificationData;
  const thickness = source.run!.extraction.requirements.find(
    (item) => item.original_test_name === "Dry film thickness",
  )!;
  const condition =
    "Record total dry film build and the separate topcoat thickness";
  // The test's method cites page 2. Only page 1 supports this condition.
  thickness.evidence = [
    {
      page: 1,
      quote: condition + "; the latter must be between 42 and 55 µm.",
    },
    {
      page: 2,
      quote: "Dry film thickness: ISO 60152:2025 on OEM steel finish.",
    },
  ];
  thickness.conditions = [{ name: "Measurement", raw_value: condition }];
  const normalized = source.normalized_requirements![thickness.id];
  // Keep the worked example's claim IDs and citations for the real PDF locator.
  const topcoat = normalized.claims.find(
    (claim) =>
      claim.parameter_id === "topcoat_thickness" && claim.operator === "range",
  )!;
  const total = normalized.claims.find(
    (claim) =>
      claim.parameter_id === "film_thickness" && claim.kind === "reporting",
  )!;
  normalized.claims = [
    {
      ...topcoat,
      display_value: "42–55 µm",
      stage: "measurement",
      source_context: "on every panel",
    },
    {
      ...total,
      display_value: "total dry film build",
      stage: "measurement",
      source_context: null,
    },
  ];
  source.review!.decisions = {};
  source.assessments[thickness.id] = { state: "needs_attention", reasons: [] };
  await page.route(`**${path}`, (route) => route.fulfill({ json: source }));
  if (testInfo.project.name === "desktop")
    await page.setViewportSize({ width: 1507, height: 724 });
  await page.goto(`/specifications?document=${id}&requirement=${thickness.id}`);
  const review = page.getByRole("region", { name: "Extracted test review" });
  const conditions = review.getByRole("region", {
    name: "Conditions",
    exact: true,
  });
  const specification = review.getByRole("region", {
    name: "Test specification",
    exact: true,
  });
  await expect(conditions.getByText(condition, { exact: true })).toBeVisible();
  await expect(
    conditions.getByRole("button", {
      name: "View condition source on PDF page 1",
    }),
  ).toBeVisible();
  await expect(
    conditions.getByRole("button", {
      name: "View condition source on PDF page 2",
    }),
  ).toHaveCount(0);
  await expect(
    review.getByRole("tablist", { name: "Requirement groups" }),
  ).toHaveCount(0);
  const table = specification.getByRole("table", {
    name: "Test specification parameters",
  });
  const rows = table.locator("tbody tr:has(td)");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("42–55 µm");
  await expect(rows.nth(0)).toContainText("on every panel");
  await expect(rows.nth(1)).toContainText("total dry film build");
  const confirm = review.getByRole("button", {
    name: "Confirm & next",
    exact: true,
  });
  if (testInfo.project.name === "desktop") {
    await expect(conditions).toBeInViewport({ ratio: 1 });
    await expect(rows.nth(1)).toBeInViewport({ ratio: 1 });
    await expect(confirm).toBeInViewport({ ratio: 1 });
    const rowBox = (await rows.nth(1).boundingBox())!;
    const confirmBox = (await confirm.boundingBox())!;
    const gap = confirmBox.y - (rowBox.y + rowBox.height);
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThan(48);
  }
  const citedPage = topcoat.source_pages[0];
  const preview = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === `${path}/pages/${citedPage}` &&
      url.searchParams.get("requirement_id") === thickness.id &&
      url.searchParams.get("field") === "criterion" &&
      url.searchParams.get("claim_id") === topcoat.id
    );
  });
  await rows
    .nth(0)
    .getByRole("button", {
      name: `View test specification source on PDF page ${citedPage} for ${topcoat.label}`,
      exact: true,
    })
    .click();
  const located = await preview;
  expect(located.ok()).toBeTruthy();
  expect(located.headers()["x-highlight-scope"]).toBe("parameter");
  await expect(
    page.getByRole("img", { name: new RegExp(`^PDF page ${citedPage}\\b`) }),
  ).toBeVisible();
});
