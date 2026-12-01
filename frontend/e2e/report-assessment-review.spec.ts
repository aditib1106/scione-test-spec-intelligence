import { selectReportFilter } from "./workspaceActions";
import { expect, test, type APIRequestContext } from "@playwright/test";
import type { ComparisonData } from "../src/comparisonTypes";

test.use({ actionTimeout: 15_000 });

async function createPilotReport(request: APIRequestContext) {
  expect(
    (
      await request.post("/api/workspace/reset", {
        data: { acknowledged: true },
      })
    ).ok(),
  ).toBeTruthy();
  const lab = await (await request.get("/api/lab")).json();
  expect(
    (
      await request.post("/api/lab/example", {
        data: { version: lab.version, example: "csp301" },
      })
    ).ok(),
  ).toBeTruthy();
  const receipt = await request.post("/api/specifications/worked-example");
  expect(receipt.ok()).toBeTruthy();
  const { document_id: id } = await receipt.json();
  const url = `/api/comparisons/${id}`;
  const response = await request.get(url);
  expect(response.ok()).toBeTruthy();
  const before: ComparisonData = await response.json();
  const target = before.requirements.find((row) =>
    row.comparison.checks.some((check) => check.status === "unknown"),
  )!;
  expect(target).toBeTruthy();
  return { id, url, before, target };
}

test("report assessment acceptance and follow-up persist without approving unknown checks", async ({
  page,
  request,
}, testInfo) => {
  const { id, url, before, target } = await createPilotReport(request);
  let writes = 0;
  let releaseResponse = () => {};
  let responseGate = Promise.resolve();
  const holdResponse = () => {
    responseGate = new Promise<void>((resolve) => {
      releaseResponse = resolve;
    });
  };
  await page.route(`**/api/comparisons/${id}/reviews`, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    writes++;
    const response = await route.fetch();
    await responseGate;
    await route.fulfill({ response });
  });
  let modelCalls = 0;
  page.on("request", (sent) => {
    if (sent.method() === "POST" && /\/(?:matching|analyze)$/.test(sent.url()))
      modelCalls++;
  });
  await page.goto(`/reports?document=${id}`);
  const select = () =>
    page
      .getByRole("navigation", { name: "Requested tests" })
      .getByRole("button", { name: target.test_name, exact: true })
      .click();
  await select();
  holdResponse();
  await page
    .getByRole("button", { name: "Mark test as reviewed", exact: true })
    .dblclick();
  await expect.poll(() => writes).toBe(1);
  releaseResponse();
  await expect(page.getByText("Test reviewed", { exact: true })).toBeVisible();
  await expect(page.getByText("Report scope", { exact: true })).toHaveCount(0);
  await page.screenshot({
    path: testInfo.outputPath("report-reviewed-actions.png"),
    animations: "disabled",
  });
  const accepted = (await (await request.get(url)).json()) as ComparisonData;
  expect(accepted.comparison_id).toBe(before.comparison_id);
  expect(accepted.requirements).toEqual(before.requirements);
  expect(accepted.summary).toEqual(before.summary);
  expect(
    accepted.assessment_reviews?.[target.requirement_id].review_status,
  ).toBe("accepted");
  await page.reload();
  await select();
  await expect(page.getByText("Test reviewed", { exact: true })).toBeVisible();
  await selectReportFilter(page, "Not reviewed");
  await expect(
    page
      .getByRole("navigation", { name: "Requested tests" })
      .getByRole("button", {
        name: target.test_name,
        exact: true,
      }),
  ).toHaveCount(0);
  await selectReportFilter(page, "All tests");
  await select();
  await page
    .getByRole("button", { name: "Set next step", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Next step for this test",
    exact: true,
  });
  await dialog.getByLabel("Next step", { exact: true }).click();
  await page
    .getByRole("option", { name: "Ask the customer to clarify", exact: true })
    .click();
  await dialog
    .getByLabel("Follow-up note", { exact: true })
    .fill("Please confirm the missing reporting stage.");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  expect(
    (await (await request.get(`${url}/reviews`)).json()).events,
  ).toHaveLength(1);
  await page
    .getByRole("button", { name: "Set next step", exact: true })
    .click();
  await dialog.getByLabel("Next step", { exact: true }).click();
  await page
    .getByRole("option", { name: "Ask the customer to clarify", exact: true })
    .click();
  await dialog
    .getByLabel("Follow-up note", { exact: true })
    .fill("Please confirm the missing reporting stage.");
  const reviewed = dialog.getByRole("checkbox", {
    name: "Mark test as reviewed",
  });
  await expect(reviewed).toBeChecked();
  await reviewed.uncheck();
  holdResponse();
  await dialog
    .getByRole("button", { name: "Save test review", exact: true })
    .dblclick();
  await expect.poll(() => writes).toBe(2);
  releaseResponse();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByText("Ask the customer to clarify", { exact: true }),
  ).toBeVisible();
  const updated = (await (await request.get(url)).json()) as ComparisonData;
  expect(updated.requirements).toEqual(before.requirements);
  expect(updated.assessment_reviews?.[target.requirement_id]).toMatchObject({
    version: 2,
    review_status: "pending",
    decision: "clarify_customer",
  });
  const history = await request.get(`${url}/reviews?download=true`);
  expect(history.headers()["content-disposition"]).toContain("attachment");
  expect((await history.json()).events).toHaveLength(2);
  await page.screenshot({
    path: testInfo.outputPath("reviewed-assessment.png"),
    animations: "disabled",
  });
  expect(modelCalls).toBe(0);
  const changedLab = await (await request.get("/api/lab")).json();
  changedLab.description =
    "Changed declaration: previous assessment review is historical.";
  expect(
    (await request.put("/api/lab", { data: changedLab })).ok(),
  ).toBeTruthy();
  await page.reload();
  await select();
  await expect(
    page.getByRole("button", { name: "Mark test as reviewed", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Test reviewed", { exact: true })).toHaveCount(0);
});

test("planning customer clarification and marking a test reviewed keep its findings open", async ({
  page,
  request,
}, testInfo) => {
  const { id, url, before, target } = await createPilotReport(request);
  expect(before.assessment_reviews?.[target.requirement_id]).toBeUndefined();
  await page.goto(`/reports?document=${id}`);
  await page
    .getByRole("navigation", { name: "Requested tests" })
    .getByRole("button", { name: target.test_name, exact: true })
    .click();
  const footer = page.getByRole("region", { name: "Test review", exact: true });
  await footer
    .getByRole("button", { name: "Set next step", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Next step for this test",
    exact: true,
  });
  await expect(
    dialog.getByText(target.test_name, { exact: true }),
  ).toBeVisible();
  const markReviewed = dialog.getByRole("checkbox", {
    name: "Mark test as reviewed",
    exact: true,
  });
  await expect(markReviewed).not.toBeChecked();
  await expect(
    dialog.getByRole("button", { name: "Save test review", exact: true }),
  ).toBeDisabled();
  await dialog.getByLabel("Next step", { exact: true }).click();
  await page
    .getByRole("option", { name: "Ask the customer to clarify", exact: true })
    .click();
  const note = "Confirm which method the customer intends to use.";
  await dialog.getByLabel("Follow-up note", { exact: true }).fill(note);
  await dialog
    .getByRole("button", { name: "Save test review", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(footer.getByText(note, { exact: true })).toBeVisible();
  await expect(
    footer.getByRole("button", { name: "Edit next step", exact: true }),
  ).toBeVisible();
  const plan = (await (await request.get(url)).json()) as ComparisonData;
  expect(plan.assessment_reviews?.[target.requirement_id]).toMatchObject({
    version: 1,
    decision: "clarify_customer",
    review_status: "pending",
    note,
  });
  expect(plan.customer_clarifications).toEqual(before.customer_clarifications);
  expect(plan.check_dispositions).toEqual(before.check_dispositions);
  expect(plan.requirements).toEqual(before.requirements);

  await footer
    .getByRole("button", { name: "Mark test as reviewed", exact: true })
    .click();
  await expect(
    footer.getByText("Test reviewed", { exact: true }),
  ).toBeVisible();
  await expect(footer.getByText(note, { exact: true })).toBeVisible();
  const reviewed = (await (await request.get(url)).json()) as ComparisonData;
  expect(reviewed.assessment_reviews?.[target.requirement_id]).toMatchObject({
    version: 2,
    decision: "clarify_customer",
    review_status: "accepted",
    note,
  });
  expect(reviewed.customer_clarifications).toEqual(
    before.customer_clarifications,
  );
  expect(reviewed.check_dispositions).toEqual(before.check_dispositions);
  expect(reviewed.requirements).toEqual(before.requirements);
  expect(reviewed.summary).toEqual(before.summary);
  await page.screenshot({
    path: testInfo.outputPath("test-review-next-step.png"),
    animations: "disabled",
  });

  const status = footer.getByRole("button", {
    name: "Test reviewed",
    exact: true,
  });
  await status.click();
  const reopen = page.getByRole("menuitem", { name: "Return test to review" });
  await expect(reopen).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(status).toBeFocused();
  expect((await (await request.get(url)).json()).assessment_reviews).toEqual(
    reviewed.assessment_reviews,
  );
  await status.click();
  await reopen.click();
  await expect(
    footer.getByRole("button", { name: "Mark test as reviewed" }),
  ).toBeVisible();
  await expect(footer.getByText(note, { exact: true })).toBeVisible();
  const reopened: ComparisonData = await (await request.get(url)).json();
  expect(reopened.assessment_reviews?.[target.requirement_id]).toMatchObject({
    version: 3,
    review_status: "pending",
    decision: "clarify_customer",
    note,
  });
  expect(reopened.check_dispositions).toEqual(reviewed.check_dispositions);
  expect(reopened.customer_clarifications).toEqual(
    reviewed.customer_clarifications,
  );
  expect(reopened.requirements).toEqual(reviewed.requirements);
  expect(reopened.summary).toEqual(reviewed.summary);
});
