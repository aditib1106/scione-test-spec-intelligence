import type {
  ComparisonCheck,
  ComparisonData,
  CustomerClarificationEvent,
} from "./comparisonTypes";

export function sameAssessment(
  event: CustomerClarificationEvent,
  report: ComparisonData,
) {
  return (
    event.comparison_id === report.comparison_id &&
    event.input_fingerprint === report.report_input_fingerprint
  );
}

export function linkedCheck(
  event: CustomerClarificationEvent,
  report: ComparisonData,
  checks: ComparisonCheck[],
) {
  const origin = event.origin;
  if (origin?.scope !== "check" || !sameAssessment(event, report))
    return undefined;
  const byIndex = checks[origin.check_index];
  if (byIndex && (!origin.check_id || byIndex.id === origin.check_id))
    return byIndex;
  if (!origin.check_id) return undefined;
  const matching = checks.filter((check) => check.id === origin.check_id);
  return matching.length === 1 ? matching[0] : undefined;
}

/** A finding's questions belong to its exact assessment. Replies follow their question. */
export function findingConversation(
  events: CustomerClarificationEvent[],
  report: ComparisonData,
  requirementId: string,
  checks: ComparisonCheck[],
  index: number,
) {
  const check = checks[index];
  if (!check) return [];
  const scoped = events.filter(
    (event) =>
      event.document_id === report.document.document_id &&
      event.source_run_id === report.source_run_id &&
      event.requirement_id === requirementId,
  );
  const parents = new Set(
    scoped
      .filter(
        (event) =>
          event.event_kind === "question" &&
          event.event_id === event.question_id &&
          linkedCheck(event, report, checks) === check,
      )
      .map((event) => event.event_id),
  );
  return scoped.filter(
    (event) =>
      parents.has(event.question_id) &&
      (event.event_kind === "customer_reply" ||
        event.event_id === event.question_id),
  );
}

export function findingQuestionLabel(events: CustomerClarificationEvent[]) {
  const questions = events.filter((event) => event.event_kind === "question");
  if (!questions.length) return "Record question";
  const answered = new Set(
    events
      .filter((event) => event.event_kind === "customer_reply")
      .map((event) => event.question_id),
  );
  if (questions.some((question) => !answered.has(question.event_id)))
    return questions.length === 1
      ? "View question · Awaiting reply"
      : "View questions · Awaiting reply";
  return questions.length === 1 && events.length === 2
    ? "View reply"
    : "View replies";
}
