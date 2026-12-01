import type {
  CheckDispositionEvent,
  ComparisonCheck,
  ComparisonData,
  ComparisonRequirement,
} from "./comparisonTypes";
import { isExcludedFromReport } from "./reviewSummary";

export function canRecordOutcome(
  report: ComparisonData,
  requirement: ComparisonRequirement,
  check: ComparisonCheck,
) {
  return Boolean(
    report.comparison_id &&
    report.report_input_fingerprint &&
    check.id?.trim() &&
    check.id === check.id.trim() &&
    check.id.length <= 256 &&
    (check.status === "unknown" || check.status === "gap") &&
    !isExcludedFromReport(requirement) &&
    report.requirements.filter(
      (row) => row.requirement_id === requirement.requirement_id,
    ).length === 1 &&
    requirement.comparison.checks.filter((row) => row.id === check.id)
      .length === 1,
  );
}

export function checkDisposition(
  report: ComparisonData,
  requirement: ComparisonRequirement,
  check: ComparisonCheck,
): CheckDispositionEvent | undefined {
  const event = check.id
    ? report.check_dispositions?.[requirement.requirement_id]?.[check.id]
    : undefined;
  if (
    event &&
    event.comparison_id === report.comparison_id &&
    event.input_fingerprint === report.report_input_fingerprint &&
    event.requirement_id === requirement.requirement_id &&
    event.check_id === check.id &&
    event.machine_status === check.status &&
    Number.isSafeInteger(event.version) &&
    event.version > 0 &&
    ["customer_waived", "agreed_gap", "clarified", "reopened"].includes(
      event.disposition,
    ) &&
    canRecordOutcome(report, requirement, check)
  )
    return event;
  return undefined;
}

export function dispositionLabel(event: CheckDispositionEvent | undefined) {
  switch (event?.disposition) {
    case "customer_waived":
      return "Waived by customer";
    case "agreed_gap":
      return "Agreed gap";
    case "clarified":
      return "Resolved by clarification";
    case "reopened":
      return "Reopened";
    default:
      return "Open";
  }
}

export function isHandled(event: CheckDispositionEvent | undefined) {
  return (
    event?.disposition === "customer_waived" ||
    event?.disposition === "agreed_gap" ||
    event?.disposition === "clarified"
  );
}
