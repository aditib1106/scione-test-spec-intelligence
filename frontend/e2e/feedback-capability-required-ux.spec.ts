import { expect, test } from "@playwright/test";
import type { CapabilitySubmission, LabProfile } from "../src/types";

for (const firstField of ["Currency", "Pricing basis"] as const) {
  test(`a lone ${firstField} stays in the pricing draft until completed or cleared`, async ({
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
    await page.goto("/my-lab");
    await page
      .getByRole("button", { name: "Add a test", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Create custom test" }).click();
    await dialog.getByLabel(/^Custom test name/).fill("Reference rate fixture");
    const price = dialog.getByLabel("Price", { exact: true });
    const currency = dialog.getByLabel("Currency", { exact: true });
    const basis = dialog.getByLabel("Pricing basis", { exact: true });
    const first = firstField === "Currency" ? currency : basis;
    const value = firstField === "Currency" ? "USD" : "per hour";
    const save = dialog.getByRole("button", { name: "Save capability" });
    const posts: CapabilitySubmission[] = [];
    page.on("request", (sent) => {
      if (
        sent.method() === "POST" &&
        new URL(sent.url()).pathname === "/api/lab/capabilities"
      )
        posts.push(sent.postDataJSON());
    });
    await first.fill(value);
    for (const field of [price, currency, basis])
      await expect(field).toHaveAttribute("required", "");
    await save.click();
    await expect(price).toBeFocused();
    await expect(price).toHaveAttribute("aria-invalid", "true");
    await expect(dialog.getByRole("alert")).toContainText("Add the price");
    await expect(first).toHaveValue(value);
    expect(posts).toHaveLength(0);

    if (firstField === "Currency") {
      await basis.fill("per hour");
      await currency.fill("12");
      for (const invalid of ["-1", "free"]) {
        await price.fill(invalid);
        await save.click();
        await expect(dialog.getByRole("alert")).toContainText(
          "non-negative price",
        );
        await expect(dialog.getByRole("alert")).toContainText(
          "three-letter currency code",
        );
        await expect(price).toBeFocused();
      }
      expect(posts).toHaveLength(0);
      await currency.fill("usd");
      await price.fill("0");
    } else {
      await first.fill("");
      await expect(dialog.getByRole("alert")).toHaveCount(0);
      for (const field of [price, currency, basis])
        await expect(field).not.toHaveAttribute("required");
    }
    await save.click();
    await expect(dialog).not.toBeVisible();
    const expectedRate =
      firstField === "Currency"
        ? { price: "0", currency: "USD", pricing_basis: "per hour" }
        : { price: null, currency: null, pricing_basis: null };
    expect(posts).toHaveLength(1);
    expect(posts[0].capability).toMatchObject(expectedRate);
    const savedLab: LabProfile = await (await request.get("/api/lab")).json();
    const createdTest = savedLab.custom_tests?.find(
      (test) => test.name === "Reference rate fixture",
    );
    expect(createdTest).toBeDefined();
    expect(
      savedLab.capabilities.find(
        (entry) => entry.canonical_test_id === createdTest?.id,
      ),
    ).toMatchObject(expectedRate);
  });
}

test("required markers follow declaration type without requiring both range bounds", async ({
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
  await page.goto("/my-lab");
  await page
    .getByRole("button", { name: "Add a test", exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("button", { name: "Create custom test", exact: true })
    .click();
  await dialog.getByLabel(/^Custom test name/).fill("Required-marker fixture");
  await dialog
    .getByRole("button", { name: "Add condition", exact: true })
    .click();
  const group = dialog.getByRole("group", {
    name: "Conditions field 1",
    exact: true,
  });
  await group.getByLabel("Field", { exact: true }).click();
  await page.getByRole("option", { name: "Other field", exact: true }).click();
  await group.getByLabel("Field name", { exact: true }).fill("Fixture setting");
  const text = group.getByLabel("Declared capability", { exact: true });
  await expect(text).toHaveAttribute("required", "");
  await group.getByLabel("Availability", { exact: true }).click();
  await page
    .getByRole("option", { name: "Not yet assessed", exact: true })
    .click();
  await expect(text).not.toHaveAttribute("required");
  await group.getByLabel("Value type", { exact: true }).click();
  await page
    .getByRole("option", { name: "Fixed value / resolution", exact: true })
    .click();
  const value = group.getByLabel("Value", { exact: true });
  await expect(value).not.toHaveAttribute("required");
  await group.getByLabel("Availability", { exact: true }).click();
  await page.getByRole("option", { name: "Available", exact: true }).click();
  await expect(value).toHaveAttribute("required", "");
  await group.getByLabel("Value type", { exact: true }).click();
  await page
    .getByRole("option", { name: "Specific numeric settings", exact: true })
    .click();
  await expect(
    group.getByLabel("Specific values", { exact: true }),
  ).toHaveAttribute("required", "");
  await group.getByLabel("Value type", { exact: true }).click();
  await page
    .getByRole("option", { name: "Numeric range", exact: true })
    .click();
  await expect(
    group.getByText("Range * — enter a minimum, a maximum, or both.", {
      exact: true,
    }),
  ).toBeVisible();
  const minimum = group.getByLabel("Minimum", { exact: true });
  const maximum = group.getByLabel("Maximum", { exact: true });
  await expect(minimum).not.toHaveAttribute("required");
  await expect(maximum).not.toHaveAttribute("required");
  await minimum.fill("10");
  let submitted: CapabilitySubmission | null = null;
  page.on("request", (sent) => {
    if (
      sent.method() === "POST" &&
      new URL(sent.url()).pathname === "/api/lab/capabilities"
    )
      submitted = sent.postDataJSON();
  });
  await dialog
    .getByRole("button", { name: "Save capability", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  expect(submitted!.capability.atomic_claims?.[0]).toMatchObject({
    operator: "range",
    minimum: "10",
    maximum: null,
    availability: "supported",
  });
});

test("unknown numeric declarations and included boolean resources still save without invented values", async ({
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
  await page.goto("/my-lab");
  await page
    .getByRole("button", { name: "Add a test", exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("button", { name: "Create custom test", exact: true })
    .click();
  await dialog
    .getByLabel(/^Custom test name/)
    .fill("Unknown capability fixture");
  await dialog
    .getByRole("button", { name: "Add condition", exact: true })
    .click();
  const first = dialog.getByRole("group", {
    name: "Conditions field 1",
    exact: true,
  });
  await first.getByLabel("Field", { exact: true }).click();
  await page
    .getByRole("option", { name: "Water temperature", exact: true })
    .click();
  await first.getByLabel("Availability", { exact: true }).click();
  await page
    .getByRole("option", { name: "Not yet assessed", exact: true })
    .click();
  await expect(first.getByText(/Range is optional/)).toBeVisible();
  await dialog
    .getByRole("button", { name: "Add condition", exact: true })
    .click();
  const second = dialog.getByRole("group", {
    name: "Conditions field 2",
    exact: true,
  });
  await second.getByLabel("Field", { exact: true }).click();
  await page
    .getByRole("option", { name: "Reference / master panel", exact: true })
    .click();
  await expect(
    second.getByLabel("Declared capability", { exact: true }),
  ).toHaveCount(0);
  let submitted: CapabilitySubmission | null = null;
  page.on("request", (sent) => {
    if (
      sent.method() === "POST" &&
      new URL(sent.url()).pathname === "/api/lab/capabilities"
    )
      submitted = sent.postDataJSON();
  });
  await dialog
    .getByRole("button", { name: "Save capability", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  expect(submitted!.capability.atomic_claims).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        parameter_id: "water_temperature",
        availability: "unknown",
        operator: "required",
        text_value: "not yet assessed",
        minimum: null,
        maximum: null,
      }),
      expect.objectContaining({
        parameter_id: "reference_panel",
        availability: "supported",
        operator: "required",
        text_value: "available",
      }),
    ]),
  );
});
