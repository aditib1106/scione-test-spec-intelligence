import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import type { ComparisonData } from "../src/comparisonTypes";

async function createReport(request: APIRequestContext) {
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
  const imported = await (
    await request.post("/api/specifications/worked-example")
  ).json();
  const path = `/api/comparisons/${imported.document_id}`;
  const initial = (await (await request.get(path)).json()) as ComparisonData;
  return { url: `/reports?document=${imported.document_id}`, path, initial };
}

test("a reopened finding keeps the outcome, pending question and lab link readable in a short drawer", async ({
  page,
  request,
}, testInfo) => {
  const { url, path, initial } = await createReport(request);
  const target = initial.requirements.find((row) =>
    row.comparison.checks.some((check) => check.label === "Gloss retention"),
  )!;
  const check = target.comparison.checks.find(
    (row) => row.label === "Gloss retention",
  )!;
  const identity = {
    comparison_id: initial.comparison_id,
    input_fingerprint: initial.report_input_fingerprint,
    requirement_id: target.requirement_id,
    check_id: check.id,
  };
  const question =
    "Does the gloss retention limit apply to each panel or to the mean of the submitted panels?";
  expect(
    (
      await request.post(`${path}/clarifications`, {
        data: {
          ...identity,
          expected_version: 0,
          client_request_id: randomUUID(),
          event_kind: "question",
          origin_scope: "check",
          text: question,
        },
      })
    ).ok(),
  ).toBeTruthy();
  const reason =
    "The customer requested another review after the second panel fell below the agreed gloss retention limit. " +
    "We are waiting for written confirmation of whether the acceptance limit applies to each individual panel or the mean. " +
    "Keep the finding open until the customer confirms the reporting basis for this submission.";
  for (const [version, [disposition, note]] of [
    [
      "agreed_gap",
      "The lab and customer accepted the difference for the first submission.",
    ],
    ["reopened", reason],
  ].entries()) {
    expect(
      (
        await request.post(`${path}/check-dispositions`, {
          data: {
            ...identity,
            expected_version: version,
            client_request_id: randomUUID(),
            disposition,
            note,
          },
        })
      ).ok(),
    ).toBeTruthy();
  }

  const viewport = { width: page.viewportSize()!.width, height: 520 };
  await page.setViewportSize(viewport);
  await page.goto(url);
  await page.getByRole("tab", { name: "Open issues" }).click();
  await page.getByLabel("Search test or item").fill(check.label);
  const trigger = page.getByRole("button", {
    name: `Review check: ${check.label} for ${target.test_name}`,
  });
  await trigger.click();
  const drawer = page.getByRole("dialog", {
    name: `Reason for ${check.label}`,
  });
  const followup = drawer.getByRole("region", {
    name: "Follow-up for this finding",
  });
  const record = followup.getByRole("button", {
    name: "Record agreed outcome",
  });
  const pending = followup.getByRole("button", {
    name: "View question · Awaiting reply",
  });
  const lab = followup.getByRole("link", { name: "Review lab capability" });
  await expect(followup.getByText("Reopened", { exact: true })).toBeVisible();
  await expect(lab).toHaveAttribute(
    "href",
    `/my-lab?capability=${target.capability_id}`,
  );
  await lab.scrollIntoViewIfNeeded();
  const noteBox = (await followup
    .getByText(reason, { exact: true })
    .boundingBox())!;
  const bylineBox = (await followup
    .getByText("Local reviewer", { exact: true })
    .boundingBox())!;
  const recordBox = (await record.boundingBox())!;
  const questionBox = (await pending.boundingBox())!;
  const labBox = (await lab.boundingBox())!;
  expect(bylineBox.y).toBeGreaterThanOrEqual(noteBox.y + noteBox.height);
  expect(recordBox.y).toBeGreaterThanOrEqual(bylineBox.y + bylineBox.height);
  expect(questionBox.y).toBeGreaterThanOrEqual(recordBox.y + recordBox.height);
  expect(Math.abs(labBox.y - questionBox.y)).toBeLessThan(2);
  expect(labBox.x + labBox.width).toBeLessThanOrEqual(viewport.width);
  await page.screenshot({
    path: testInfo.outputPath("reopened-follow-up.png"),
    animations: "disabled",
  });

  await pending.click();
  const conversation = page.getByRole("dialog", {
    name: "Customer clarifications",
  });
  await expect(conversation.getByText(question, { exact: true })).toBeVisible();
  await conversation
    .getByRole("button", { name: "Close customer clarifications" })
    .click();
  await expect(pending).toBeFocused();

  await followup.getByRole("button", { name: "Read full note" }).click();
  await expect(followup.getByText(reason, { exact: true })).toBeVisible();
  await followup.getByRole("button", { name: "Outcome history" }).click();
  const history = followup.getByRole("region", {
    name: "Earlier follow-up outcomes",
  });
  await expect(history.getByText("Agreed gap", { exact: true })).toBeVisible();
  await history.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("reopened-follow-up-history.png"),
    animations: "disabled",
  });
  await drawer.locator("summary").click();
  const source = drawer.getByRole("link", { name: /^Open PDF page/ }).first();
  await source.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("reopened-finding-evidence.png"),
    animations: "disabled",
  });

  await record.click();
  const editor = page.getByRole("dialog", { name: "Record agreed outcome" });
  await expect(
    editor.getByRole("combobox", { name: /^Outcome\b/ }),
  ).toBeFocused();
  await expect(editor).toBeInViewport({ ratio: 1 });
  await expect(
    editor.getByRole("button", { name: "Save outcome" }),
  ).toBeInViewport({ ratio: 1 });
  await page.screenshot({
    path: testInfo.outputPath("reopened-finding-editor.png"),
    animations: "disabled",
  });
  await editor.getByRole("button", { name: "Cancel" }).click();
  await expect(record).toBeFocused();
  await drawer.getByRole("button", { name: "Close explanation" }).click();
  await expect(trigger).toBeFocused();
});

test("the comparison popover opens a centered outcome editor near the bottom of a short viewport", async ({
  page,
  request,
}, testInfo) => {
  const { url, initial } = await createReport(request);
  const viewport = { width: page.viewportSize()!.width, height: 520 };
  await page.setViewportSize(viewport);
  let writes = 0;
  page.on("request", (sent) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(sent.method())) writes++;
  });
  const target = initial.requirements.find((row) =>
    row.comparison.checks.some(
      (check) =>
        check.kind === "condition" &&
        (check.status === "gap" || check.status === "unknown"),
    ),
  )!;
  await page.goto(url);
  await page
    .getByRole("navigation", { name: "Requested tests" })
    .getByRole("button", { name: target.test_name, exact: true })
    .click();
  const details = page.getByRole("region", { name: "Selected test details" });
  await details
    .getByRole("button", { name: "Conditions", exact: true })
    .click();
  const result = details
    .getByRole("rowgroup", { name: /conditions comparison$/ })
    .getByRole("button", { name: /^Reason for/ })
    .filter({ hasText: /Gap|Needs information/ })
    .last();
  await result.evaluate((element) => element.scrollIntoView({ block: "end" }));
  const checkLabel = (await result.getAttribute("aria-label"))!.replace(
    /^Reason for /,
    "",
  );
  await result.click();
  const popover = page.getByRole("dialog", { name: /^Reason for/ });
  const record = popover.getByRole("button", { name: "Record agreed outcome" });
  await record.click();
  const editor = page.getByRole("dialog", {
    name: "Record agreed outcome",
    exact: true,
  });
  await expect(editor.getByText(checkLabel, { exact: true })).toBeVisible();
  const outcome = editor.getByRole("combobox", { name: /^Outcome\b/ });
  await expect(outcome).toBeFocused();
  await outcome.click();
  await page.getByRole("option", { name: "Keep as an agreed gap" }).click();
  await editor.getByLabel("Agreement note").fill("A draft line.\n".repeat(80));
  await expect(editor).toBeInViewport({ ratio: 1 });
  const box = (await editor.boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - viewport.width / 2)).toBeLessThan(4);
  expect(Math.abs(box.y + box.height / 2 - viewport.height / 2)).toBeLessThan(
    4,
  );
  const save = editor.getByRole("button", { name: "Save outcome" });
  const cancel = editor.getByRole("button", { name: "Cancel" });
  await expect(save).toBeEnabled();
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await page.screenshot({
    path: testInfo.outputPath("comparison-outcome-dialog.png"),
    animations: "disabled",
  });
  await cancel.click();
  await expect(editor).toBeHidden();
  await expect(record).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(result).toBeFocused();
  expect(writes).toBe(0);
});

test("a lab can waive one finding, see it in Handled, and reopen it without changing the comparison", async ({
  page,
  request,
}, testInfo) => {
  const { url, path, initial } = await createReport(request);
  let modelWrites = 0;
  let outcomeWrites = 0;
  page.on("request", (r) => {
    if (
      r.method() === "POST" &&
      new URL(r.url()).pathname === `${path}/check-dispositions`
    )
      outcomeWrites++;
    if (
      r.method() === "POST" &&
      /\/(analysis|matching)$/.test(new URL(r.url()).pathname)
    )
      modelWrites++;
  });
  await page.goto(url);
  const issuesTab = page.getByRole("tab", { name: "Open issues" });
  await issuesTab.click();
  const issues = page.getByRole("region", { name: "Open issues", exact: true });
  const sharedWording = issues
    .getByRole("button", { name: /^Shared wording/ })
    .first();
  await sharedWording.click();
  await expect(sharedWording).toHaveAttribute("aria-expanded", "true");
  await page.screenshot({
    path: testInfo.outputPath("shared-source-review.png"),
    animations: "disabled",
  });
  await sharedWording.click();
  const review = issues.getByRole("button", { name: /^Review check:/ });
  await review.first().click();
  const drawer = page.getByRole("dialog", { name: /Reason for/ });
  const followup = drawer.getByRole("region", {
    name: "Follow-up for this finding",
  });
  await followup.getByRole("button", { name: "Record agreed outcome" }).click();
  const recordDialog = page.getByRole("dialog", {
    name: "Record agreed outcome",
    exact: true,
  });
  const save = recordDialog.getByRole("button", { name: "Save outcome" });
  await expect(save).toBeDisabled();
  await recordDialog.getByRole("combobox", { name: /^Outcome\b/ }).click();
  await page
    .getByRole("option", { name: "Customer waived this requirement" })
    .click();
  const note = [
    "The customer waived this check for the pilot batch.",
    "This agreement applies to the samples in the current submission.",
    "The original requirement remains in the source specification.",
    "Review the scope again for the next submission.",
  ].join("\n");
  await recordDialog.getByLabel("Agreement note").fill(note);
  await save.click();
  await expect(recordDialog).toBeHidden();
  const reopen = followup.getByRole("button", { name: "Reopen follow-up" });
  await expect(reopen).toBeFocused();
  const showFullNote = followup.getByRole("button", { name: "Read full note" });
  await expect(showFullNote).toHaveAttribute("aria-expanded", "false");
  await showFullNote.click();
  await expect(
    followup.getByRole("button", { name: "Show less" }),
  ).toHaveAttribute("aria-expanded", "true");
  await expect(followup.getByText(note, { exact: true })).toBeVisible();
  const recorded = (await (await request.get(path)).json()) as ComparisonData;
  expect(recorded.comparison_id).toBe(initial.comparison_id);
  expect(recorded.summary).toEqual(initial.summary);
  expect(recorded.requirements).toEqual(initial.requirements);
  expect(recorded.export_snapshot_id).not.toEqual(initial.export_snapshot_id);
  const event = Object.values(recorded.check_dispositions ?? {}).flatMap(
    Object.values,
  );
  expect(event).toHaveLength(1);
  expect(event[0]).toMatchObject({
    version: 1,
    disposition: "customer_waived",
    note,
  });
  await drawer.getByRole("button", { name: "Close explanation" }).click();
  await expect(issues.locator(".issue-index")).toBeFocused();
  await page.reload();
  await issuesTab.click();
  await issues.getByRole("button", { name: "Handled (1)" }).click();
  await expect(review).toHaveCount(1);
  const download = page.waitForEvent("download");
  await issues
    .getByRole("button", { name: "Export filtered checks as CSV" })
    .click();
  const stream = await (await download).createReadStream();
  let csv = "";
  for await (const chunk of stream!) csv += chunk.toString();
  expect(csv).toContain("Waived by customer");
  expect(csv).toContain(note);
  await review.click();
  await expect(followup.getByText(note, { exact: true })).toBeVisible();
  await reopen.click();
  const reopenDialog = page.getByRole("dialog", {
    name: "Reopen finding",
    exact: true,
  });
  const reason = reopenDialog.getByLabel("Reason for reopening");
  await expect(reason).toBeFocused();
  await reason.fill("An unsaved draft.");
  await page.keyboard.press("Escape");
  await expect(reopenDialog).toBeHidden();
  await expect(reopen).toBeFocused();
  expect(outcomeWrites).toBe(1);
  await reopen.click();
  await expect(reason).toHaveValue("");
  await reason.fill("Customer requested a new discussion.");
  await reopenDialog.getByRole("button", { name: "Save outcome" }).click();
  await expect(reopenDialog).toBeHidden();
  await expect(followup.getByText("Reopened", { exact: true })).toBeVisible();
  await followup.getByRole("button", { name: "Outcome history" }).click();
  await expect(
    followup
      .getByRole("region", { name: "Earlier follow-up outcomes" })
      .getByText(note),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("check-outcome-history.png"),
    animations: "disabled",
  });
  await drawer.getByRole("button", { name: "Close explanation" }).click();
  await expect(issues.getByRole("button", { name: "Handled (1)" })).toHaveCount(
    0,
  );
  const final = (await (await request.get(path)).json()) as ComparisonData;
  expect(final.requirements).toEqual(initial.requirements);
  expect(final.summary).toEqual(initial.summary);
  expect(
    final.check_dispositions?.[event[0].requirement_id]?.[event[0].check_id],
  ).toMatchObject({ disposition: "reopened", version: 2 });
  expect(modelWrites).toBe(0);

  // A colleague handles the same check while this local draft is still open.
  // The conflict must preserve the note and require an explicit second save.
  await review.first().click();
  await followup.getByRole("button", { name: "Record agreed outcome" }).click();
  await recordDialog.getByRole("combobox", { name: /^Outcome\b/ }).click();
  await page.getByRole("option", { name: "Resolved by clarification" }).click();
  await recordDialog
    .getByLabel("Agreement note")
    .fill("The lab and customer clarified the condition.");
  await page.route(
    `**${path}/check-dispositions`,
    async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const form = route.request().postDataJSON();
      const otherSave = await request.post(`${path}/check-dispositions`, {
        data: {
          ...form,
          disposition: "agreed_gap",
          note: "Colleague recorded the gap.",
          client_request_id: randomUUID(),
        },
      });
      expect(otherSave.ok()).toBeTruthy();
      await route.continue();
    },
    { times: 1 },
  );
  await save.click();
  await recordDialog
    .getByRole("button", { name: "Refresh assessment" })
    .click();
  await expect(
    recordDialog.getByText("Colleague recorded the gap.", { exact: true }),
  ).toBeVisible();
  await expect(recordDialog.getByLabel("Agreement note")).toHaveValue(
    "The lab and customer clarified the condition.",
  );
  await recordDialog
    .getByRole("button", { name: "Use latest version" })
    .click();
  await save.click();
  await expect(
    followup.getByText("Resolved by clarification", { exact: true }),
  ).toBeVisible();
  await drawer.getByRole("button", { name: "Close explanation" }).click();
  await expect(
    issues.getByRole("button", { name: "Handled (1)" }),
  ).toHaveAttribute("aria-pressed", "false");
});
