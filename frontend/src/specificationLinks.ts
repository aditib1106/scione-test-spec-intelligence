export function reviewUrl(
  documentId: string,
  requirementId?: string,
  page?: number | null,
) {
  const query = new URLSearchParams({ document: documentId });
  if (requirementId) query.set("requirement", requirementId);
  if (page) query.set("page", String(page));
  return `/specifications?${query}`;
}
