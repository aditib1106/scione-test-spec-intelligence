import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import type {
  AssessmentReview,
  ComparisonData,
  ComparisonRequirement,
} from "../src/comparisonTypes";
import type { Workspace } from "../src/types";

test.use({ actionTimeout: 15_000 });

async function prepareHistory(request: APIRequestContext) {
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
  const id = imported.document_id as string;
  const path = `/api/comparisons/${id}`;
  const initial = (await (await request.get(path)).json()) as ComparisonData;
  const target = initial.requirements.find((item) =>
    item.comparison.checks.some((check) => check.status === "unknown"),
  )!;
  expect(target).toBeTruthy();
  for (const [version, decision, note] of [
    [0, "keep", "Initial review: confirm the output stage."],
    [1, "clarify_customer", "Customer clarification is still needed."],
  ] as const) {
    const saved = await request.post(`${path}/reviews`, {
      data: {
        comparison_id: initial.comparison_id,
        input_fingerprint: initial.report_input_fingerprint,
        requirement_id: target.requirement_id,
        expected_version: version,
        review_status: "pending",
        decision,
        note,
      },
    });
    expect(saved.ok()).toBeTruthy();
  }
  const report = (await (await request.get(path)).json()) as ComparisonData;
  const history = (await (await request.get(`${path}/reviews`)).json()) as {
    document_id: string;
    comparison_id: string;
    events: AssessmentReview[];
  };
  expect(history.events).toHaveLength(2);
  return { id, path, initial, report, target, history };
}

async function selectTest(page: Page, target: ComparisonRequirement) {
  await page
    .getByRole("navigation", { name: "Requested tests" })
    .getByRole("button", { name: target.test_name, exact: true })
    .click();
}

test("saved review history is loaded on demand and explains who decided what without changing machine results", async ({
  page,
  request,
}, testInfo) => {
  const { id, path, initial, target, history } = await prepareHistory(request);
  let reads = 0;
  let writes = 0;
  page.on("request", (sent) => {
    if (
      new URL(sent.url()).pathname === `${path}/reviews` &&
      sent.method() === "GET"
    )
      reads++;
    if (!["GET", "HEAD", "OPTIONS"].includes(sent.method())) writes++;
  });
  await page.goto(`/reports?document=${id}`);
  await selectTest(page, target);
  const trigger = page.getByRole("button", {
    name: "Review history",
    exact: true,
  });
  await expect(trigger).toBeVisible();
  expect(reads).toBe(0);
  await trigger.click();
  const panel = page.getByRole("region", {
    name: "Review history details",
    exact: true,
  });
  const dialog = page.getByRole("dialog", {
    name: "Test review history",
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await expect(
    panel.getByText("Customer clarification is still needed.", { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByText("Initial review: confirm the output stage.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    panel
      .getByRole("listitem")
      .first()
      .getByText("Next step Ask the customer to clarify", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByText(target.test_name, { exact: true })).toHaveCount(
    1,
  );
  await expect(panel.getByRole("listitem")).toHaveCount(2);
  await expect(panel.getByRole("listitem").first()).toContainText(
    "Customer clarification is still needed.",
  );
  await expect(panel.locator("time").first()).toHaveAttribute(
    "datetime",
    history.events[1].created_at,
  );
  if (history.events[1].actor)
    await expect(
      panel.getByTitle(history.events[1].actor, { exact: true }).first(),
    ).toBeVisible();
  await expect(
    dialog.getByRole("link", { name: "Download review history", exact: true }),
  ).toHaveAttribute("href", `${path}/reviews?download=true`);
  expect(reads).toBe(1);
  expect(writes).toBe(0);
  const after = (await (await request.get(path)).json()) as ComparisonData;
  expect(after.requirements).toEqual(initial.requirements);
  expect(after.summary).toEqual(initial.summary);
  expect((await (await request.get(`${path}/reviews`)).json()).events).toEqual(
    history.events,
  );
  if (testInfo.project.name === "desktop") {
    await panel.scrollIntoViewIfNeeded();
    await expect(panel).toBeInViewport({ ratio: 1 });
    await panel.getByRole("list").evaluate((element) => {
      element.scrollTop = 0;
    });
    await expect(
      panel.getByText("Customer clarification is still needed.", {
        exact: true,
      }),
    ).toBeInViewport();
    await expect(
      panel.getByText("Initial review: confirm the output stage.", {
        exact: true,
      }),
    ).toBeInViewport();
    await panel.screenshot({
      path: testInfo.outputPath("saved-review-history.png"),
      animations: "disabled",
    });
    await page
      .getByRole("dialog", { name: "Test review history", exact: true })
      .screenshot({
        path: testInfo.outputPath("review-history-dialog.png"),
        animations: "disabled",
      });
  }
});

test("test review changes distinguish reopening from a new plan or note", async ({
  page,
  request,
}, testInfo) => {
  const { id, path, initial, target } = await prepareHistory(request);
  const sameNote = "Customer clarification is still needed.";
  for (const [version, review_status, decision, note] of [
    [2, "accepted", "clarify_customer", sameNote],
    [3, "pending", "clarify_customer", sameNote],
    [4, "pending", "outsource", "Request a quote from the partner lab."],
    [5, "accepted", "outsource", "Customer approved the partner quote."],
  ] as const) {
    expect(
      (
        await request.post(`${path}/reviews`, {
          data: {
            comparison_id: initial.comparison_id,
            input_fingerprint: initial.report_input_fingerprint,
            requirement_id: target.requirement_id,
            expected_version: version,
            review_status,
            decision,
            note,
          },
        })
      ).ok(),
    ).toBeTruthy();
  }
  await page.goto(`/reports?document=${id}`);
  await selectTest(page, target);
  await page
    .getByRole("button", { name: "Review history", exact: true })
    .click();
  const history = page.getByRole("dialog", {
    name: "Test review history",
    exact: true,
  });
  const entries = history.getByRole("listitem");
  await expect(entries).toHaveCount(6);
  await expect(entries.first()).toHaveAttribute("aria-current", "true");
  await expect(entries.first()).toContainText("Current review");
  await expect(entries.first()).toContainText("Plan to outsource this test");
  await expect(entries.nth(0)).toContainText("Marked test as reviewed");
  await expect(entries.nth(0)).toContainText(
    "Customer approved the partner quote.",
  );
  await expect(entries.nth(1)).toContainText("Changed next step");
  await expect(entries.nth(1)).toContainText("Plan to outsource this test");
  await expect(entries.nth(2)).toContainText("Returned test to review");
  await expect(entries.nth(3)).toContainText("Marked test as reviewed");
  await expect(entries.nth(2)).not.toContainText(sameNote);
  await expect(entries.nth(3)).not.toContainText("Ask the customer to clarify");
  await expect(history.getByText(sameNote, { exact: true })).toHaveCount(1);
  await history.screenshot({
    path: testInfo.outputPath("test-review-changes.png"),
    animations: "disabled",
  });
});

test("history uses the saved per-test versions even when timestamps or older records are incomplete", async ({
  page,
  request,
}) => {
  const { id, path, target, history } = await prepareHistory(request);
  const old = history.events[0];
  const retained = (
    version: number,
    seconds: number,
    rest: Partial<AssessmentReview>,
  ) => ({
    ...old,
    version,
    review_id: `past-review-${version}`,
    created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString(),
    ...rest,
  });
  await page.route(`**${path}/reviews`, (route) =>
    route.fulfill({
      json: {
        ...history,
        events: [
          retained(5, 7, { review_status: "accepted", note: "" }),
          retained(3, 9, {
            review_status: "accepted",
            note: "Reference retained.",
          }),
          {
            ...retained(1, 8, {
              review_status: "pending",
              note: "Copied from a compatible report.",
            }),
            carried_from_review_id: "old-record",
          },
          retained(4, 8, {
            review_status: "accepted",
            note: "Reference retained.",
          }),
        ],
      },
    }),
  );
  await page.goto(`/reports?document=${id}`);
  await selectTest(page, target);
  await page
    .getByRole("button", { name: "Review history", exact: true })
    .click();
  const entries = page
    .getByRole("dialog", { name: "Test review history", exact: true })
    .getByRole("listitem");
  await expect(entries).toHaveCount(4);
  await expect(entries.nth(0)).toContainText("Removed review note");
  await expect(entries.nth(1)).toContainText("Test review saved");
  await expect(entries.nth(2)).toContainText("Test review recorded");
  await expect(entries.nth(2)).toContainText("Reference retained.");
  await expect(entries.nth(2)).not.toContainText("Marked test as reviewed");
  await expect(entries.nth(3)).toContainText("Review carried forward");
});

test("review history retries only the read and rejects an obsolete assessment response", async ({
  page,
  request,
}) => {
  const { id, path, target, history } = await prepareHistory(request);
  let reads = 0;
  let writes = 0;
  await page.route(`**${path}/reviews`, (route) => {
    expect(route.request().method()).toBe("GET");
    reads++;
    if (reads === 1)
      return route.fulfill({
        status: 503,
        json: { detail: "Review history is temporarily unavailable." },
      });
    if (reads === 2)
      return route.fulfill({
        json: {
          ...history,
          comparison_id: "obsolete-assessment",
          events: [
            {
              ...history.events[0],
              note: "Do not display an older assessment note.",
            },
          ],
        },
      });
    return route.fulfill({ json: history });
  });
  page.on("request", (sent) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(sent.method())) writes++;
  });
  await page.goto(`/reports?document=${id}`);
  await selectTest(page, target);
  await page
    .getByRole("button", { name: "Review history", exact: true })
    .click();
  const panel = page.getByRole("region", {
    name: "Review history details",
    exact: true,
  });
  await expect(panel.getByRole("alert")).toContainText(
    "Review history is temporarily unavailable.",
  );
  await panel.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(panel.getByRole("alert")).toContainText(
    "The saved assessment changed",
  );
  await expect(
    page.getByText("Do not display an older assessment note.", { exact: true }),
  ).toHaveCount(0);
  await panel.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(
    panel.getByText("Customer clarification is still needed.", { exact: true }),
  ).toBeVisible();
  expect(reads).toBe(3);
  expect(writes).toBe(0);
});

test("a delayed review-history response cannot appear after switching specifications", async ({
  page,
  request,
}) => {
  const { id, path, report, target, history } = await prepareHistory(request);
  const workspace = (await (
    await request.get("/api/workspace")
  ).json()) as Workspace;
  const otherId = "review-history-second-source";
  const other = structuredClone(report);
  other.comparison_id = "review-history-second-assessment";
  other.document.document_id = otherId;
  other.document.original_name = "second-history-specification.pdf";
  other.document.title = "Second history specification";
  other.assessment_reviews = {};
  const otherEvent: AssessmentReview = {
    ...history.events[0],
    review_id: "second-source-review",
    comparison_id: other.comparison_id,
    note: "Only the second specification's saved decision.",
  };
  await page.route("**/api/workspace", (route) =>
    route.fulfill({
      json: {
        ...workspace,
        documents: [
          ...workspace.documents,
          {
            ...workspace.documents.find((item) => item.document_id === id)!,
            document_id: otherId,
            original_name: other.document.original_name,
          },
        ],
      },
    }),
  );
  await page.route(`**/api/comparisons/${otherId}`, (route) =>
    route.fulfill({ json: other }),
  );
  await page.route(`**/api/comparisons/${otherId}/reviews`, (route) =>
    route.fulfill({
      json: {
        document_id: otherId,
        comparison_id: other.comparison_id,
        events: [otherEvent],
      },
    }),
  );
  let release!: () => void;
  let started!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const requested = new Promise<void>((resolve) => {
    started = resolve;
  });
  await page.route(`**${path}/reviews`, async (route) => {
    started();
    await held;
    await route.fulfill({ json: history }).catch(() => {});
  });
  let writes = 0;
  page.on("request", (sent) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(sent.method())) writes++;
  });
  try {
    await page.goto(`/reports?document=${id}`);
    await selectTest(page, target);
    await page
      .getByRole("button", { name: "Review history", exact: true })
      .click();
    await requested;
    await expect(page.getByRole("status")).toContainText(
      "Loading review history",
    );
    await page
      .getByRole("button", { name: "Close review history", exact: true })
      .click();
    const picker = page.getByRole("combobox", {
      name: "Customer specification",
      exact: true,
    });
    await picker.fill("second-history");
    await page.getByRole("option").first().click();
    await expect(page).toHaveURL(new RegExp(`document=${otherId}`));
    await selectTest(page, target);
    await expect(
      page.getByRole("button", { name: "Review history", exact: true }),
    ).toHaveAttribute("aria-expanded", "false");
    release();
    await page
      .getByRole("button", { name: "Review history", exact: true })
      .click();
    const panel = page.getByRole("region", {
      name: "Review history details",
      exact: true,
    });
    await expect(
      panel.getByText(otherEvent.note, { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Initial review: confirm the output stage.", {
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      page.getByText("Customer clarification is still needed.", {
        exact: true,
      }),
    ).toHaveCount(0);
    expect(writes).toBe(0);
  } finally {
    release();
  }
});
