import { checkDisposition, dispositionLabel } from "./checkDispositions";
import type {
  ComparisonCheck,
  ComparisonData,
  ComparisonRequirement,
  CheckDispositionEvent,
} from "./comparisonTypes";
import { isExcludedFromReport, spreadsheetCsv } from "./reviewSummary";
import { reviewerLabel } from "./reviewerLabels";

export const issueLabels = {
  gap: "Capability gap",
  unknown: "Needs clarification",
  source: "Check source PDF",
};

export interface Issue {
  key: string;
  type: keyof typeof issueLabels;
  requirement: ComparisonRequirement;
  methods: string[];
  check: ComparisonCheck;
  followUp?: CheckDispositionEvent;
}

export function reportIssues(report: ComparisonData): Issue[] {
  const issues: Issue[] = [];
  for (const requirement of report.requirements) {
    if (isExcludedFromReport(requirement)) continue;
    const methods = requirement.methods.filter((method) => method.trim());
    requirement.comparison.checks.forEach((check, index) => {
      if (check.status !== "gap" && check.status !== "unknown") return;
      issues.push({
        key: `${requirement.requirement_id}:${index}`,
        type:
          check.status === "unknown" && check.kind === "source"
            ? "source"
            : check.status,
        requirement,
        methods,
        check,
        followUp: checkDisposition(report, requirement, check),
      });
    });
  }
  return issues;
}

type SharedWording = {
  key: string;
  quote: string;
  page: number;
  stage: string;
  testCount: number;
  issues: Issue[];
};

export type IssueEntry = { issue: Issue } | { passage: SharedWording };

/** Group for reading only. Page overlap, equal numbers, or similar wording is insufficient. */
export function groupSharedWording(issues: Issue[]): IssueEntry[] {
  const groups = new Map<string, SharedWording>();
  const byIssue = new Map<Issue, SharedWording>();
  for (const issue of issues) {
    const { check } = issue;
    const quote = check.requirement_claim?.raw_text?.trim();
    const stage = check.stage?.trim();
    const pages = check.source_pages ?? [];
    if (
      !quote ||
      quote.length < 24 ||
      !/\p{L}/u.test(quote) ||
      !stage ||
      pages.length !== 1 ||
      !Number.isInteger(pages[0]) ||
      pages[0] <= 0
    )
      continue;
    const key = JSON.stringify([pages[0], stage, quote]);
    let group = groups.get(key);
    if (!group) {
      group = { key, quote, page: pages[0], stage, issues: [], testCount: 0 };
      groups.set(key, group);
    }
    group.issues.push(issue);
    byIssue.set(issue, group);
  }
  for (const group of groups.values()) {
    group.testCount = new Set(
      group.issues.map((issue) => issue.requirement.requirement_id),
    ).size;
  }
  const entries: IssueEntry[] = [];
  for (const issue of issues) {
    const group = byIssue.get(issue);
    if (!group || group.testCount < 2) entries.push({ issue });
    else if (group.issues[0] === issue) entries.push({ passage: group });
  }
  return entries;
}

/** Include one row per filtered finding, even when its source wording is shared. */
export function issueCsv(report: ComparisonData, issues: Issue[]) {
  const headings = [
    "Customer",
    "Specification",
    "Specification date",
    "Source file",
    "Lab",
    "Test",
    "Method",
    "Parameter",
    "Stage",
    "Customer requirement",
    "Lab declaration",
    "Issue type",
    "Assessment reason",
    "Source wording",
    "PDF pages",
    "Follow-up",
    "Review note",
    "Recorded by",
    "Review time",
    "Saved assessment",
  ];
  return spreadsheetCsv([
    headings,
    ...issues.map(({ requirement, methods, check, type, followUp }) => [
      report.document.company_name,
      report.document.specification_id,
      report.document.specification_date,
      report.document.original_name,
      report.lab_name,
      requirement.test_name,
      methods.join("; "),
      check.label,
      check.stage,
      check.requested,
      check.declared,
      issueLabels[type],
      check.reason,
      check.requirement_claim?.raw_text,
      check.source_pages?.join(", "),
      dispositionLabel(followUp),
      followUp?.note,
      followUp ? reviewerLabel(followUp) : "",
      followUp?.created_at,
      report.comparison_id,
    ]),
  ]);
}
