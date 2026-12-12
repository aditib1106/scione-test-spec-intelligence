import {
  findingConversation,
  linkedCheck,
  sameAssessment,
} from "../findingQuestions";
import { narrowReportDialog } from "./reportDialogLayout";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import ArrowForwardRoundedIcon from "@mui/icons-material/ArrowForwardRounded";
import QuestionAnswerOutlinedIcon from "@mui/icons-material/QuestionAnswerOutlined";
import { ApiError, request } from "../api";
import type {
  ComparisonCheck,
  ComparisonData,
  CustomerClarificationEvent,
  CustomerClarificationThread,
  CustomerQuestionOrigin,
} from "../comparisonTypes";
import { isGenericCheckLabel } from "./ReportDimensions";

interface Props {
  documentId: string;
  report: ComparisonData;
  requirementId: string;
  onSaved: (
    updated: ComparisonData,
    kind: CustomerClarificationEvent["event_kind"],
  ) => void;
  findingQuestion?: {
    index: number;
    onClose: (refreshReport?: boolean) => void;
  };
  onViewCheck?: (requirementId: string, check: ComparisonCheck) => void;
}

interface Draft {
  event_kind: CustomerClarificationEvent["event_kind"];
  question_id?: string;
  text: string;
  contact: string;
  origin?: CustomerQuestionOrigin;
}

function dateLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function questionForFinding(index: number, checks: ComparisonCheck[]): Draft {
  const check = checks[index];
  if (!check) return { event_kind: "question", text: "", contact: "" };
  const context = [
    ...new Set(
      [
        check.stage && check.stage !== "general"
          ? check.stage.replaceAll("_", " ")
          : "",
        check.requirement_claim?.sequence != null
          ? `Step ${check.requirement_claim.sequence}`
          : "",
        check.requirement_claim?.configuration,
        check.requirement_claim?.source_context,
      ].filter(Boolean),
    ),
  ].join(" · ");
  const wording =
    check.requested?.trim() || check.requirement_claim?.raw_text?.trim() || "";
  const stableId =
    check.id &&
    check.id === check.id.trim() &&
    check.id.length <= 256 &&
    checks.filter((entry) => entry.id === check.id).length === 1
      ? check.id
      : undefined;
  const reference = [check.label, context, wording].filter(Boolean).join(" · ");
  const excerpt =
    reference.length > 600
      ? reference.slice(0, 600).trimEnd() + "…"
      : reference;
  return {
    event_kind: "question",
    text: `Could you clarify this requirement?\n\n${excerpt}`,
    contact: "",
    origin: {
      scope: "check",
      check_index: index,
      check_id: stableId,
      label: check.label,
      context,
      requested: wording,
    },
  };
}

/** Keep drafts and late responses confined to one source, test and assessment. */
export default function CustomerClarifications(props: Props) {
  return (
    <ClarificationPanel
      key={JSON.stringify([
        props.documentId,
        props.report.source_run_id,
        props.report.comparison_id,
        props.report.report_input_fingerprint,
        props.requirementId,
      ])}
      {...props}
    />
  );
}

function ClarificationPanel({
  documentId,
  report,
  requirementId,
  onSaved,
  findingQuestion,
  onViewCheck,
}: Props) {
  const panelId = useId();
  const [expanded, setExpanded] = useState(Boolean(findingQuestion));
  const [thread, setThread] = useState<CustomerClarificationThread | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [readError, setReadError] = useState("");
  const [writeError, setWriteError] = useState("");
  const [reload, setReload] = useState(0);
  const selectedTest = report.requirements.find(
    (item) => item.requirement_id === requirementId,
  );
  const checks = selectedTest?.comparison.checks ?? [];
  const [draft, setDraft] = useState<Draft | null>(null);
  const initialFindingRead = useRef(true);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const submitting = useRef(false);
  const writeController = useRef<AbortController | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const cancelFocus = useRef<string | null>(null);
  const pendingVisit = useRef<CustomerClarificationEvent | null>(null);
  const textInputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(
    null,
  );
  const attempt = useRef<{ id: string; version: number } | null>(null);
  const revision =
    report.customer_clarifications?.[requirementId]?.version ?? 0;
  const path = `/api/comparisons/${encodeURIComponent(documentId)}/clarifications`;

  function validThread(value: CustomerClarificationThread) {
    return Boolean(
      value &&
      value.document_id === documentId &&
      value.source_run_id === report.source_run_id &&
      value.comparison_id === report.comparison_id &&
      value.input_fingerprint === report.report_input_fingerprint &&
      value.requirement_id === requirementId &&
      Number.isInteger(value.version) &&
      Array.isArray(value.events) &&
      value.events.every(
        (event) =>
          event &&
          event.document_id === documentId &&
          event.source_run_id === report.source_run_id &&
          event.requirement_id === requirementId,
      ),
    );
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      writeController.current?.abort();
    };
  }, []);

  useLayoutEffect(() => {
    if (!expanded) return;
    if (!draft) {
      if (cancelFocus.current) {
        document.getElementById(cancelFocus.current)?.focus();
        cancelFocus.current = null;
      }
      return;
    }
    // Set initial focus before the form is usable, so a quick move into
    // Contact cannot be interrupted by a later focus change.
    formRef.current?.scrollIntoView({ block: "start", behavior: "auto" });
    textInputRef.current?.focus({ preventScroll: true });
  }, [expanded, draft?.event_kind, draft?.question_id]);

  useEffect(() => {
    if (!expanded) return;
    const controller = new AbortController();
    setLoading(true);
    setReadError("");
    setThread(null);
    const query = new URLSearchParams({
      requirement_id: requirementId,
      comparison_id: report.comparison_id,
      input_fingerprint: report.report_input_fingerprint ?? "",
    });
    void request<CustomerClarificationThread>(`${path}?${query}`, {
      signal: controller.signal,
    })
      .then((value) => {
        if (controller.signal.aborted) return;
        if (!validThread(value))
          throw new Error(
            "The assessment changed. Refresh the report to view its clarifications.",
          );
        if (value.version < revision)
          throw new Error(
            "This conversation has a newer saved version. Try loading it again.",
          );
        setThread(value);
        // Only the first fresh read chooses between the saved conversation and a new draft.
        // Retry and conflict reads must leave an employee's edits in place.
        if (findingQuestion && initialFindingRead.current) {
          initialFindingRead.current = false;
          const existing = findingConversation(
            value.events,
            report,
            requirementId,
            checks,
            findingQuestion.index,
          );
          if (!existing.length)
            setDraft(questionForFinding(findingQuestion.index, checks));
        }
      })
      .catch((reason) => {
        if (!controller.signal.aborted)
          setReadError(
            reason instanceof Error
              ? reason.message
              : "Clarifications could not be loaded.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [
    expanded,
    revision,
    reload,
    path,
    requirementId,
    report.comparison_id,
    report.report_input_fingerprint,
    report.source_run_id,
  ]);

  function begin(question?: CustomerClarificationEvent) {
    attempt.current = null;
    setWriteError("");
    if (!question && findingQuestion) {
      setDraft(questionForFinding(findingQuestion.index, checks));
      return;
    }
    setDraft({
      event_kind: question ? "customer_reply" : "question",
      ...(question
        ? { question_id: question.event_id }
        : { origin: { scope: "test" } }),
      text: "",
      contact: question?.contact ?? "",
    });
  }

  function close() {
    if (submitting.current) return;
    if (findingQuestion)
      findingQuestion.onClose(Boolean(thread && thread.version > revision));
    else setExpanded(false);
  }

  function updateDraft(field: "text" | "contact", value: string) {
    if (!draft || busy || draft[field] === value) return;
    attempt.current = null;
    setDraft({ ...draft, [field]: value });
    setWriteError("");
  }

  async function save() {
    if (submitting.current || !thread || !draft || loading) return;
    if (draft.event_kind === "question" && !draft.origin) return;
    if (!draft.text.trim()) {
      setWriteError(
        draft.event_kind === "question"
          ? "Enter the question to record."
          : "Enter the customer's reply to record.",
      );
      return;
    }
    const token = attempt.current ?? {
      id: crypto.randomUUID(),
      version: thread.version,
    };
    attempt.current = token;
    const controller = new AbortController();
    writeController.current = controller;
    submitting.current = true;
    setBusy(true);
    setWriteError("");
    try {
      const updated = await request<
        CustomerClarificationThread & { comparison: ComparisonData }
      >(path, {
        method: "POST",
        signal: controller.signal,
        body: JSON.stringify({
          comparison_id: report.comparison_id,
          input_fingerprint: report.report_input_fingerprint,
          requirement_id: requirementId,
          expected_version: token.version,
          client_request_id: token.id,
          event_kind: draft.event_kind,
          text: draft.text.trim(),
          contact: draft.contact.trim(),
          ...(draft.origin ? { origin_scope: draft.origin.scope } : {}),
          ...(draft.origin?.scope === "check"
            ? draft.origin.check_id
              ? { check_id: draft.origin.check_id }
              : { check_index: draft.origin.check_index }
            : {}),
          ...(draft.question_id ? { question_id: draft.question_id } : {}),
        }),
      });
      if (!mounted.current || controller.signal.aborted) return;
      if (
        !validThread(updated) ||
        updated.comparison?.document?.document_id !== documentId ||
        updated.comparison?.comparison_id !== report.comparison_id ||
        updated.comparison?.source_run_id !== report.source_run_id ||
        updated.comparison?.report_input_fingerprint !==
          report.report_input_fingerprint
      )
        throw new Error(
          "The assessment changed. Your draft is kept; refresh before saving again.",
        );
      setThread(updated);
      setDraft(null);
      attempt.current = null;
      onSaved(updated.comparison, draft.event_kind);
      findingQuestion?.onClose();
    } catch (reason) {
      if (!mounted.current || controller.signal.aborted) return;
      if (reason instanceof ApiError && reason.status === 409) {
        attempt.current = null;
        setReload((value) => value + 1);
        setWriteError(
          "The saved conversation or assessment changed. Your draft is kept. Check the refreshed conversation before saving again.",
        );
      } else {
        setWriteError(
          reason instanceof Error
            ? reason.message
            : "The record could not be saved. Your draft is kept; try saving again.",
        );
      }
    } finally {
      if (mounted.current && !controller.signal.aborted) {
        submitting.current = false;
        setBusy(false);
      }
    }
  }

  const threadEvents = thread?.events ?? [];
  const visibleEvents = findingQuestion
    ? findingConversation(
        threadEvents,
        report,
        requirementId,
        checks,
        findingQuestion.index,
      )
    : threadEvents;
  const events = [...visibleEvents].sort((a, b) => a.version - b.version);
  const questions = events.filter((event) => event.event_kind === "question");
  const repliesByQuestion = new Map<string, CustomerClarificationEvent[]>();
  for (const event of events) {
    if (event.event_kind !== "customer_reply") continue;
    const replies = repliesByQuestion.get(event.question_id);
    if (replies) replies.push(event);
    else repliesByQuestion.set(event.question_id, [event]);
  }
  const conversations = questions.map((question) => ({
    question,
    replies: repliesByQuestion.get(question.event_id) ?? [],
  }));
  const awaiting = conversations.filter((entry) => entry.replies.length === 0);
  const answered = conversations.filter((entry) => entry.replies.length > 0);
  const selectedQuestion = draft?.question_id
    ? questions.find((question) => question.event_id === draft.question_id)
    : null;
  const conversation = (
    <Box
      component="ol"
      aria-label="Recorded customer questions"
      sx={{
        m: 0,
        p: 0,
        listStyle: "none",
        display: "grid",
        gap: 1.5,
      }}
    >
      {[...awaiting, ...answered].map(({ question, replies }) => (
        <QuestionCard
          key={question.event_id}
          question={question}
          replies={replies}
          report={report}
          showOrigin={!findingQuestion}
          onView={
            !findingQuestion &&
            !draft &&
            onViewCheck &&
            linkedCheck(question, report, checks)
              ? () => {
                  pendingVisit.current = question;
                  setExpanded(false);
                }
              : undefined
          }
          onReply={draft ? undefined : () => begin(question)}
          replyButtonId={`${panelId}-reply-${question.event_id}`}
          busy={busy}
        />
      ))}
    </Box>
  );
  return (
    <>
      {!findingQuestion && (
        <Button
          size="small"
          color="inherit"
          aria-haspopup="dialog"
          aria-expanded={expanded}
          aria-controls={`${panelId}-dialog`}
          startIcon={<QuestionAnswerOutlinedIcon fontSize="small" />}
          onClick={() => setExpanded(true)}
          sx={{ color: "text.secondary", whiteSpace: "nowrap" }}
        >
          Customer clarifications
        </Button>
      )}
      <Dialog
        open={expanded}
        slotProps={{
          transition: {
            onExited: () => {
              const event = pendingVisit.current;
              pendingVisit.current = null;
              const check = event && linkedCheck(event, report, checks);
              if (check) onViewCheck?.(requirementId, check);
            },
          },
        }}
        onClose={(_, reason) => {
          if (reason !== "backdropClick") close();
        }}
        disableEscapeKeyDown={busy}
        aria-labelledby={`${panelId}-title`}
        aria-describedby={`${panelId}-subtitle`}
        maxWidth="sm"
        fullWidth
        PaperProps={{
          id: `${panelId}-dialog`,
          sx: { maxHeight: "min(85dvh, 800px)", ...narrowReportDialog },
        }}
      >
        <DialogTitle id={`${panelId}-heading`} sx={{ pr: 7, pb: 1.5 }}>
          <Box component="span" id={`${panelId}-title`}>
            Customer clarifications
          </Box>
          <IconButton
            aria-label="Close customer clarifications"
            disabled={busy}
            onClick={close}
            sx={{ position: "absolute", right: 16, top: 16 }}
          >
            <CloseRoundedIcon />
          </IconButton>
          <Typography
            id={`${panelId}-subtitle`}
            variant="body2"
            color="text.secondary"
            sx={{ mt: 0.75, overflowWrap: "anywhere" }}
          >
            {selectedTest?.test_name ?? "Selected test"}
          </Typography>
        </DialogTitle>
        <DialogContent
          id={panelId}
          role="region"
          aria-label="Customer clarification details"
          dividers
          sx={{ px: { xs: 2, sm: 3 }, py: 2, overscrollBehavior: "contain" }}
        >
          {findingQuestion && !draft && questions.length > 0 && (
            <Box sx={{ mb: 1.5 }}>
              <QuestionOrigin origin={questions[0].origin} />
            </Box>
          )}
          {draft && (
            <Box
              component="form"
              ref={formRef}
              aria-label={
                draft.event_kind === "question"
                  ? "Record question"
                  : "Record customer reply"
              }
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
              sx={{
                minWidth: 0,
              }}
            >
              <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1.5 }}>
                {draft.event_kind === "question"
                  ? "Record a question"
                  : "Record the customer's reply"}
              </Typography>
              {draft.event_kind === "question" && (
                <Box sx={{ mb: 1.5 }}>
                  {draft.origin ? (
                    <QuestionOrigin origin={draft.origin} />
                  ) : (
                    <Alert severity="warning">
                      This requirement changed. Reopen it in the comparison to
                      record your question.
                    </Alert>
                  )}
                </Box>
              )}
              {selectedQuestion && (
                <Typography
                  variant="caption"
                  color="text.secondary"
                  display="block"
                  sx={{
                    mb: 1.5,
                    pl: 1.5,
                    borderLeft: "2px solid",
                    borderColor: "divider",
                    overflowWrap: "anywhere",
                  }}
                >
                  Reply to: {selectedQuestion.text}
                </Typography>
              )}
              <Stack
                component="fieldset"
                disabled={busy}
                inert={busy}
                gap={1.5}
                sx={{ m: 0, p: 0, border: 0, minWidth: 0 }}
              >
                {writeError && <Alert severity="warning">{writeError}</Alert>}
                <TextField
                  inputRef={textInputRef}
                  autoFocus={Boolean(findingQuestion)}
                  label={
                    draft.event_kind === "question"
                      ? "Question"
                      : "Customer reply"
                  }
                  helperText={
                    draft.event_kind === "question"
                      ? "Contact the customer separately."
                      : undefined
                  }
                  value={draft.text}
                  onChange={(event) => updateDraft("text", event.target.value)}
                  multiline
                  minRows={2}
                  maxRows={5}
                  required
                  fullWidth
                  size="small"
                  inputProps={{ maxLength: 4000 }}
                />
                <TextField
                  label="Contact (optional)"
                  value={draft.contact}
                  onChange={(event) =>
                    updateDraft("contact", event.target.value)
                  }
                  fullWidth
                  size="small"
                  inputProps={{ maxLength: 300 }}
                />
              </Stack>
              <Stack
                direction="row"
                justifyContent="flex-end"
                gap={1}
                sx={{ mt: 1 }}
              >
                <Button
                  disabled={busy}
                  onClick={() => {
                    if (findingQuestion && !questions.length) {
                      close();
                      return;
                    }
                    cancelFocus.current = draft.question_id
                      ? `${panelId}-reply-${draft.question_id}`
                      : `${panelId}-record`;
                    setDraft(null);
                    attempt.current = null;
                    setWriteError("");
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="contained"
                  size="small"
                  disabled={
                    busy ||
                    loading ||
                    !thread ||
                    !draft.text.trim() ||
                    (draft.event_kind === "question" && !draft.origin)
                  }
                >
                  {busy
                    ? "Saving…"
                    : draft.event_kind === "question"
                      ? "Save question"
                      : "Save reply"}
                </Button>
              </Stack>
            </Box>
          )}
          {loading || (!thread && !readError) ? (
            <Stack
              direction="row"
              alignItems="center"
              gap={1}
              role="status"
              sx={{ py: 1 }}
            >
              <CircularProgress size={16} />
              <Typography variant="body2">Loading clarifications…</Typography>
            </Stack>
          ) : readError ? (
            <Alert
              severity="info"
              action={
                <Button
                  color="inherit"
                  size="small"
                  onClick={() => setReload((value) => value + 1)}
                >
                  Retry
                </Button>
              }
            >
              {readError}
            </Alert>
          ) : (
            <>
              {questions.length ? (
                <>
                  {!draft && (
                    <Stack
                      direction="row"
                      alignItems="center"
                      justifyContent="space-between"
                      gap={1}
                      sx={{
                        mb: 1.5,
                        py: 0.5,
                        position: "sticky",
                        top: -16,
                        bgcolor: "#fff",
                        zIndex: 1,
                      }}
                    >
                      <Typography variant="body2" color="text.secondary">
                        {[
                          awaiting.length > 0 &&
                            `${awaiting.length} awaiting reply`,
                          answered.length > 0 && `${answered.length} answered`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </Typography>
                      <Button
                        size="small"
                        variant="outlined"
                        disabled={busy || !thread}
                        id={`${panelId}-record`}
                        onClick={() => begin()}
                      >
                        {findingQuestion
                          ? "Record another question"
                          : "Record question"}
                      </Button>
                    </Stack>
                  )}
                  {draft ? (
                    <Box
                      component="details"
                      open={Boolean(writeError) || undefined}
                      sx={{
                        mt: 2,
                        borderTop: "1px solid",
                        borderColor: "divider",
                      }}
                    >
                      <Typography
                        component="summary"
                        variant="body2"
                        color="primary.main"
                        sx={{ py: 1.25, cursor: "pointer" }}
                      >
                        View recorded conversation ({questions.length}{" "}
                        {questions.length === 1 ? "question" : "questions"})
                      </Typography>
                      {conversation}
                    </Box>
                  ) : (
                    conversation
                  )}
                </>
              ) : !draft ? (
                <Box
                  sx={{
                    p: 2,
                    border: "1px solid",
                    borderColor: "#dce5f1",
                    borderRadius: 2,
                    bgcolor: "#f8faff",
                  }}
                >
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={{ py: 1 }}
                  >
                    No customer questions recorded for this test yet.
                  </Typography>
                  <Button
                    size="small"
                    variant="contained"
                    disabled={busy || !thread}
                    id={`${panelId}-record`}
                    onClick={() => begin()}
                  >
                    Record question
                  </Button>
                </Box>
              ) : null}
            </>
          )}
        </DialogContent>
        {!draft && (
          <DialogActions sx={{ px: 3, py: 1.5 }}>
            <Button disabled={busy} onClick={close}>
              Close
            </Button>
          </DialogActions>
        )}
      </Dialog>
    </>
  );
}

function QuestionOrigin({
  origin,
  onView,
}: {
  origin?: CustomerQuestionOrigin | null;
  onView?: () => void;
}) {
  if (origin?.scope !== "check")
    return (
      <Typography variant="caption" color="text.secondary">
        {origin?.scope === "test" ? "Whole test" : "Origin not recorded"}
      </Typography>
    );
  const generic = isGenericCheckLabel(origin.label);
  const identity = generic
    ? (origin.context && origin.context.length <= 72 && origin.context) ||
      origin.requested ||
      origin.context ||
      origin.label
    : origin.label;
  const title =
    generic && identity.length > 72
      ? (identity
          .slice(0, 72)
          .replace(/\s+\S*$/u, "")
          .trimEnd() || identity.slice(0, 72)) + "…"
      : identity || "Requirement";
  const details = [
    ...new Set(
      [origin.context, origin.requested].filter(
        (value) => value && value !== title,
      ),
    ),
  ].join(" · ");
  return (
    <Box sx={{ minWidth: 0 }}>
      {onView ? (
        <Button
          size="small"
          onClick={onView}
          aria-label={`View requirement: ${title}`}
          endIcon={<ArrowForwardRoundedIcon fontSize="inherit" />}
          sx={{
            p: 0,
            textAlign: "left",
            justifyContent: "flex-start",
            minWidth: 0,
            overflowWrap: "anywhere",
          }}
        >
          Requirement · {title}
        </Button>
      ) : (
        <Typography variant="body2" fontWeight={650}>
          Requirement · {title}
        </Typography>
      )}
      {details && (
        <Typography
          variant="caption"
          color="text.secondary"
          component="div"
          sx={{ overflowWrap: "anywhere" }}
        >
          {details.length <= 120 ? (
            details
          ) : (
            <details>
              <summary style={{ cursor: "pointer" }}>
                Requirement details
              </summary>
              <span>{details}</span>
            </details>
          )}
        </Typography>
      )}
    </Box>
  );
}

function QuestionCard({
  question,
  replies,
  report,
  showOrigin,
  onView,
  onReply,
  replyButtonId,
  busy,
}: {
  question: CustomerClarificationEvent;
  replies: CustomerClarificationEvent[];
  report: ComparisonData;
  showOrigin: boolean;
  onView?: () => void;
  onReply?: () => void;
  replyButtonId: string;
  busy: boolean;
}) {
  const answered = replies.length > 0;
  return (
    <Box
      component="li"
      sx={{
        minWidth: 0,
        p: { xs: 1.5, sm: 2 },
        border: "1px solid",
        borderColor: answered ? "divider" : "#cddcea",
        borderRadius: 1.5,
        bgcolor: "background.paper",
        overflowWrap: "anywhere",
      }}
    >
      <Stack
        direction="row"
        justifyContent="space-between"
        alignItems="flex-start"
        gap={1}
      >
        {showOrigin && (
          <QuestionOrigin origin={question.origin} onView={onView} />
        )}
        <Typography
          component="span"
          variant="caption"
          sx={{
            flexShrink: 0,
            px: 0.9,
            py: 0.15,
            borderRadius: 1,
            fontWeight: 650,
            color: answered ? "#27644c" : "#77501e",
            bgcolor: answered ? "#edf6f0" : "#fff3dc",
          }}
        >
          {answered ? "Answered" : "Awaiting reply"}
        </Typography>
      </Stack>
      <Typography
        variant="body2"
        sx={{ mt: 0.75, whiteSpace: "pre-wrap", fontWeight: 550 }}
      >
        {question.text}
      </Typography>
      {!sameAssessment(question, report) && <EarlierAssessmentNote />}
      {replies.map((reply) => (
        <Box
          key={reply.event_id}
          sx={{ mt: 1.25, pl: 1.25, borderLeft: "3px solid #97bbaa" }}
        >
          <Typography
            component="div"
            variant="caption"
            sx={{ color: "#27644c", fontWeight: 650 }}
          >
            Customer reply
          </Typography>
          <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>
            {reply.text}
          </Typography>
          {!sameAssessment(reply, report) && <EarlierAssessmentNote />}
        </Box>
      ))}
      <Stack
        direction="row"
        alignItems="flex-start"
        flexWrap="wrap"
        justifyContent="space-between"
        gap={1}
        sx={{ mt: 1.25 }}
      >
        {onReply && (
          <Button
            size="small"
            variant={answered ? "text" : "outlined"}
            disabled={busy}
            onClick={onReply}
            id={replyButtonId}
            aria-label={`${answered ? "Add another reply" : "Record reply"} to question ${question.version}`}
          >
            {answered ? "Add another reply" : "Record reply"}
          </Button>
        )}
        <Box
          component="details"
          sx={{
            minWidth: 0,
            alignSelf: "center",
            flex: "1 1 8rem",
            color: "text.secondary",
            typography: "caption",
            "& summary": {
              width: "fit-content",
              marginLeft: "auto",
              cursor: "pointer",
              py: 0.5,
            },
            "&[open]": { flexBasis: "100%" },
            "&[open] summary": { marginLeft: 0 },
          }}
        >
          <summary>Record details</summary>
          {[question, ...replies].map((event, index) => (
            <Box key={event.event_id} sx={{ mt: 0.5 }}>
              <strong>
                {index === 0
                  ? "Question"
                  : replies.length > 1
                    ? `Reply ${index}`
                    : "Reply"}
              </strong>
              <Box>
                Recorded by {event.actor_label || event.actor || "Lab user"}
                {" · "}
                <Box component="time" dateTime={event.created_at}>
                  {dateLabel(event.created_at)}
                </Box>
              </Box>
              {event.contact && <Box>Contact: {event.contact}</Box>}
            </Box>
          ))}
        </Box>
      </Stack>
    </Box>
  );
}

function EarlierAssessmentNote() {
  return (
    <Typography variant="caption" color="text.secondary" component="div">
      From an earlier assessment of this source extraction.
    </Typography>
  );
}
