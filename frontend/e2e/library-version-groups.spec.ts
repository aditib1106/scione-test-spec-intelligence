import { expect, test, type Page } from "@playwright/test";

test.use({ actionTimeout: 15_000 });

/** Two real, different text PDFs, generated offline without a model or library. */
function pdf(text: string) {
  const stream = `BT /F1 12 Tf 50 730 Td (${text}) Tj ET\n`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
  ];
  let content = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(content));
    content += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const start = Buffer.byteLength(content);
  content += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  content += offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`)
    .join("");
  content += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(content);
}

async function uploadVersion(
  page: Page,
  name: string,
  buffer: Buffer,
  date: string,
  existing = false,
) {
  await page.goto("/specifications/library");
  await page
    .getByRole("button", { name: "Add specification", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Add customer specification",
    exact: true,
  });
  if (existing) {
    await dialog
      .getByRole("combobox", { name: "Save under", exact: true })
      .click();
    await page
      .getByRole("option", {
        name: "Versioning Customer · VER-201",
        exact: true,
      })
      .click();
    await expect(
      dialog.getByLabel("Customer company", { exact: true }),
    ).toHaveValue("Versioning Customer");
    await expect(
      dialog.getByLabel("Specification number", { exact: true }),
    ).toHaveValue("VER-201");
    await expect(
      dialog.getByLabel("Specification title", { exact: true }),
    ).toHaveValue("Coating qualification");
  } else {
    await dialog
      .getByLabel("Customer company", { exact: true })
      .fill("Versioning Customer");
    await dialog
      .getByLabel("Specification number", { exact: true })
      .fill("VER-201");
    await dialog
      .getByLabel("Specification title", { exact: true })
      .fill("Coating qualification");
  }
  await dialog.getByLabel("Specification date", { exact: true }).fill(date);
  await dialog
    .locator('input[type="file"]')
    .setInputFiles({ name, mimeType: "application/pdf", buffer });
  const uploaded = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/specifications" &&
      response.request().method() === "POST",
  );
  await dialog
    .getByRole("button", { name: "Save & open PDF", exact: true })
    .click();
  const receipt = await uploaded;
  expect(receipt.ok()).toBeTruthy();
  const { document_id: id } = await receipt.json();
  await expect(page).toHaveURL(new RegExp(`/specifications\\?document=${id}$`));
  return id as string;
}

test("two real PDF uploads group through Save under and keep each dated source after version removal", async ({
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
  let modelPosts = 0;
  page.on("request", (sent) => {
    if (
      sent.method() === "POST" &&
      /\/api\/specifications\/[^/]+\/(analysis|matching)$/.test(
        new URL(sent.url()).pathname,
      )
    )
      modelPosts++;
  });
  const firstPdf = pdf(
    "Coating qualification - specification date 2026-11-01 - temperature 20 C",
  );
  const secondPdf = pdf(
    "Coating qualification - specification date 2026-11-24 - temperature 25 C",
  );
  const firstId = await uploadVersion(
    page,
    "coating-2026-11-01.pdf",
    firstPdf,
    "2026-11-01",
  );
  const first = await (await request.get(`/api/library/${firstId}`)).json();
  const secondId = await uploadVersion(
    page,
    "coating-2026-11-24.pdf",
    secondPdf,
    "2026-11-24",
    true,
  );
  expect(secondId).not.toBe(firstId);
  const second = await (await request.get(`/api/library/${secondId}`)).json();
  expect(second.document.family_id).toBe(first.document.family_id);
  expect(second.versions).toHaveLength(2);
  expect(
    (
      await (await request.get(`/api/specifications/${firstId}/pdf`)).body()
    ).equals(firstPdf),
  ).toBe(true);
  expect(
    await (await request.get(`/api/library/${firstId}`)).json(),
  ).toMatchObject({ document: first.document });

  await page.goto("/specifications/library");
  const listing = page.getByRole("table", {
    name: "Saved customer specifications",
    exact: true,
  });
  await expect(listing.getByRole("row")).toHaveCount(2);
  await page
    .getByRole("textbox", { name: "Search specification library", exact: true })
    .fill("coating‑2026–11‑01.pdf");
  await expect(listing.getByRole("row")).toHaveCount(2);
  await expect(listing).toContainText("coating-2026-11-01.pdf");
  await listing
    .getByRole("button", { name: "2 versions", exact: true })
    .click();
  const versions = page.getByRole("dialog", {
    name: "Specification versions",
    exact: true,
  });
  await expect(versions).toContainText("Versioning Customer");
  const entries = versions
    .getByRole("list", { name: "Saved specification versions", exact: true })
    .getByRole("button");
  await expect(entries).toHaveCount(2);
  await expect(entries.nth(0)).toContainText("Nov 24, 2026");
  await expect(entries.nth(1)).toContainText("Nov 1, 2026");
  await expect(
    versions.getByText("coating-2026-11-01.pdf", { exact: true }),
  ).toBeVisible();
  await expect(
    versions.getByText("coating-2026-11-24.pdf", { exact: true }),
  ).toBeVisible();
  await versions.screenshot({
    path: testInfo.outputPath("dated-specification-versions.png"),
    animations: "disabled",
  });
  await entries.nth(1).click();
  await expect(page).toHaveURL(new RegExp(`document=${firstId}$`));
  await expect(
    page
      .getByRole("main")
      .getByRole("link", { name: "Read PDF & review", exact: true }),
  ).toHaveAttribute("href", `/specifications?document=${firstId}`);
  await expect(
    page
      .getByRole("main")
      .getByRole("link", { name: "Gap report", exact: true }),
  ).toHaveAttribute("href", `/reports?document=${firstId}`);
  await page.getByRole("button", { name: "Versions (2)", exact: true }).click();
  await expect(versions.getByText("Viewing", { exact: true })).toHaveCount(1);
  await versions
    .getByRole("button", {
      name: "Open version Nov 24, 2026: coating-2026-11-24.pdf",
      exact: true,
    })
    .click();
  await expect(page).toHaveURL(new RegExp(`document=${secondId}$`));
  await page
    .getByRole("button", { name: "Specification actions", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Remove from library", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Remove this specification?", exact: true })
    .getByRole("button", { name: "Remove from library", exact: true })
    .click();
  await expect(listing).toBeVisible();
  await expect(listing).toContainText("coating-2026-11-01.pdf");
  await expect(listing).not.toContainText("coating-2026-11-24.pdf");
  await expect(
    listing.getByRole("button", { name: "2 versions", exact: true }),
  ).toHaveCount(0);
  expect(
    (
      await (await request.get(`/api/specifications/${firstId}/pdf`)).body()
    ).equals(firstPdf),
  ).toBe(true);
  expect(
    (
      await (await request.get(`/api/specifications/${secondId}/pdf`)).body()
    ).equals(secondPdf),
  ).toBe(true);
  expect(modelPosts).toBe(0);
});

test("duplicate with a different destination pauses and a revised PDF keeps the chosen family and date", async ({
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
  const bytes = pdf("Original coating requirement at 20 C");
  const existingId = await uploadVersion(
    page,
    "original.pdf",
    bytes,
    "2026-11-01",
  );
  const original = (
    await (await request.get(`/api/library/${existingId}`)).json()
  ).document;

  const targetUpload = await request.post("/api/specifications", {
    multipart: {
      file: {
        name: "target-family.pdf",
        mimeType: "application/pdf",
        buffer: pdf("Independent target specification"),
      },
    },
  });
  expect(targetUpload.ok()).toBeTruthy();
  const targetId = (await targetUpload.json()).document_id;
  const target = (await (await request.get(`/api/library/${targetId}`)).json())
    .document;
  expect(
    (
      await request.put(`/api/library/${targetId}/metadata`, {
        data: {
          company_name: "Target Lab Customer",
          specification_id: "TGT-101",
          title: "Target specification",
          specification_date: "2026-11-02",
          expected_version: target.version,
        },
      })
    ).ok(),
  ).toBeTruthy();
  await page.getByRole("button", { name: "Add PDF", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Save under" }).click();
  await page
    .getByRole("option", { name: "Target Lab Customer · TGT-101" })
    .click();
  await dialog
    .getByLabel("Specification date", { exact: true })
    .fill("2026-11-30");
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "copy.pdf",
    mimeType: "application/pdf",
    buffer: bytes,
  });
  await dialog.getByRole("button", { name: "Save & open PDF" }).click();

  await expect(
    dialog.getByRole("heading", { name: "This PDF is already saved" }),
  ).toBeVisible();
  await expect(dialog.getByText("Versioning Customer · VER-201")).toBeVisible();
  await expect(dialog.getByText("original.pdf · 2026-11-01")).toBeVisible();
  expect(
    (await (await request.get(`/api/library/${existingId}`)).json()).document,
  ).toEqual(original);

  const picker = page.waitForEvent("filechooser");
  await dialog.getByRole("button", { name: "Choose a revised PDF" }).click();
  await (
    await picker
  ).setFiles({
    name: "revision.pdf",
    mimeType: "application/pdf",
    buffer: pdf("Revised coating requirement at 25 C"),
  });
  await expect(
    dialog.getByLabel("Specification date", { exact: true }),
  ).toHaveValue("2026-11-30");
  await expect(
    dialog.getByRole("combobox", { name: "Save under" }),
  ).toContainText("TGT-101");
  await dialog.getByRole("button", { name: "Save & open PDF" }).click();
  await expect(dialog).toBeHidden();
  const revisionId = new URL(page.url()).searchParams.get("document");
  expect(revisionId).toBeTruthy();
  expect(revisionId).not.toBe(existingId);
  expect(
    (await (await request.get(`/api/library/${revisionId}`)).json()).document,
  ).toMatchObject({
    family_id: target.family_id,
    specification_date: "2026-11-30",
  });
  expect(
    (await (await request.get(`/api/library/${existingId}`)).json()).document,
  ).toEqual(original);

  // The same filename and bytes with a new date also require a choice, even in the original family.
  await page.goto("/specifications/library");
  await page
    .getByRole("button", { name: "Add specification", exact: true })
    .click();
  await dialog.getByRole("combobox", { name: "Save under" }).click();
  await page
    .getByRole("option", { name: "Versioning Customer · VER-201" })
    .click();
  await dialog
    .getByLabel("Specification date", { exact: true })
    .fill("2026-12-01");
  await dialog.locator('input[type="file"]').setInputFiles({
    name: "original.pdf",
    mimeType: "application/pdf",
    buffer: bytes,
  });
  await dialog.getByRole("button", { name: "Save & open PDF" }).click();
  await dialog.getByRole("button", { name: "Open saved PDF" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/specifications\\?document=${existingId}$`),
  );
  expect(
    (await (await request.get(`/api/library/${existingId}`)).json()).document,
  ).toEqual(original);
});

test("searching an extracted method opens its exact test in a matching earlier version", async ({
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
  const oldId: string = (await imported.json()).document_id;
  const oldPath = `/api/library/${oldId}`;
  const oldDoc = (await (await request.get(oldPath)).json()).document;
  const first = await request.put(oldPath + "/metadata", {
    data: {
      family_id: oldDoc.family_id,
      title: "Coating quality",
      specification_id: "COAT-14",
      company_name: "Material Testing",
      specification_date: "2026-09-01",
      expected_version: oldDoc.version,
    },
  });
  expect(first.ok()).toBe(true);
  const current = await request.post("/api/specifications", {
    multipart: {
      file: {
        name: "new-revision-no-tests.pdf",
        mimeType: "application/pdf",
        buffer: pdf("A more recent specification"),
      },
    },
  });
  expect(current.ok()).toBe(true);
  const newId = (await current.json()).document_id;
  const newPath = `/api/library/${newId}`;
  const newDoc = (await (await request.get(newPath)).json()).document;
  const saved = await request.put(newPath + "/metadata", {
    data: {
      family_id: oldDoc.family_id,
      title: "Coating quality",
      specification_id: "COAT-14",
      company_name: "Material Testing",
      specification_date: "2026-11-24",
      expected_version: newDoc.version,
    },
  });
  expect(saved.ok()).toBe(true);
  const detail = await (await request.get(oldPath)).json();
  const target = detail.requirements.find((item: { methods: string[] }) =>
    item.methods.includes("ASTM D1627-16"),
  );
  expect(target).toBeTruthy();
  const fetched: string[] = [];
  page.on("request", (req) => {
    const path = new URL(req.url()).pathname;
    if (path.startsWith("/api/library/")) fetched.push(path);
  });
  await page.goto("/specifications/library");
  const list = page.getByRole("table", {
    name: "Saved customer specifications",
  });
  const search = page.getByRole("textbox", {
    name: "Search specification library",
  });
  await expect(list).toContainText("new-revision-no-tests.pdf");
  await search.fill(target.test_name);
  await expect(list).toContainText("Sep 1, 2026");
  await search.fill("astm d1627‑16");
  await expect(list).toContainText(`Test: ${target.test_name}`);
  await expect(list).not.toContainText("new-revision-no-tests.pdf");
  expect(fetched).toEqual([]);
  await list
    .getByRole("button", { name: "Coating quality", exact: true })
    .click();
  await expect(page).toHaveURL(
    new RegExp(`document=${oldId}&test=${target.requirement_id}`),
  );
  await expect(
    page.getByRole("heading", { name: target.test_name, exact: true }),
  ).toBeVisible();
});
