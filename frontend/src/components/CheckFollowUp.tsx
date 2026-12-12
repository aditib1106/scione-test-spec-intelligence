import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import ExpandMoreRoundedIcon from "@mui/icons-material/ExpandMoreRounded";
import HistoryRoundedIcon from "@mui/icons-material/HistoryRounded";
import { ApiError, request } from "../api";
import {
  checkDisposition,
  dispositionLabel,
  isHandled,
} from "../checkDispositions";
import type {
  CheckDispositionEvent,
  ComparisonCheck,
  ComparisonData,
  ComparisonRequirement,
} from "../comparisonTypes";
import { reviewerLabel } from "../reviewerLabels";
import { sameManualAssessment } from "../manualReviewVersions";
import { contextLabel } from "./ReportDimensions";
import { narrowReportDialog } from "./reportDialogLayout";
import "./CheckFollowUp.css";

interface Props {
  children: ReactNode;
  report: ComparisonData;
  requirement: ComparisonRequirement;
  check: ComparisonCheck;
  onSaved: (report: ComparisonData) => void;
  onRefresh: () => Promise<void>;
}

const displayTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

function OutcomeRecord({ event }: { event: CheckDispositionEvent }) {
  const [full, setFull] = useState(false);
  const noteId = useId();
  const long = event.note.length > 220 || event.note.split("\n").length > 3;
  const date = new Date(event.created_at);
  const validDate = !Number.isNaN(date.getTime());
  return (
    <div className="finding-followup__record">
      <strong
        className="finding-followup__status"
        data-handled={isHandled(event)}
      >
        {dispositionLabel(event)}
      </strong>
      <p
        id={noteId}
        className="finding-followup__note"
        data-preview={long && !full}
      >
        {event.note}
      </p>
      {long && (
        <Button
          size="small"
          className="finding-followup__more"
          aria-controls={noteId}
          aria-expanded={full}
          onClick={() => setFull(!full)}
        >
          {full ? "Show less" : "Read full note"}
        </Button>
      )}
      <p className="finding-followup__byline">
        <span>{reviewerLabel(event)}</span>
        {validDate && (
          <time dateTime={event.created_at} title={date.toLocaleString()}>
            {displayTime.format(date)}
          </time>
        )}
      </p>
    </div>
  );
}

export default function CheckFollowUp({
  children,
  report,
  requirement,
  check,
  onSaved,
  onRefresh,
}: Props) {
  const latest = checkDisposition(report, requirement, check);
  const version = latest?.version ?? 0;
  const base = `/api/comparisons/${encodeURIComponent(report.document.document_id)}/check-dispositions`;
  const [editingVersion, setEditingVersion] = useState<number | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const dialogTitleId = useId();
  const [outcome, setOutcome] = useState<
    CheckDispositionEvent["disposition"] | ""
  >("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const attempt = useRef({ signature: "", id: "" });
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState<CheckDispositionEvent[] | null>(null);
  const [historyError, setHistoryError] = useState("");
  const historyId = useId();
  const comparisonId = report.comparison_id;
  const fingerprint = report.report_input_fingerprint!;
  const requirementId = requirement.requirement_id;
  const checkId = check.id!;
  useEffect(() => {
    if (!showHistory) return;
    const controller = new AbortController();
    setHistory(null);
    setHistoryError("");
    const query = new URLSearchParams({
      comparison_id: comparisonId,
      input_fingerprint: fingerprint,
      requirement_id: requirementId,
      check_id: checkId,
    });
    request<{ events: CheckDispositionEvent[] }>(`${base}?${query}`, {
      signal: controller.signal,
    })
      .then((record) => {
        if (!controller.signal.aborted)
          setHistory([...record.events].sort((a, b) => b.version - a.version));
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setHistoryError(
            "Could not load the earlier outcomes. Close history and try again.",
          );
      });
    return () => controller.abort();
  }, [
    base,
    checkId,
    comparisonId,
    fingerprint,
    requirementId,
    showHistory,
    version,
  ]);

  function begin() {
    editButton.current?.focus({ preventScroll: true });
    setEditingVersion(version);
    setOutcome(isHandled(latest) ? "reopened" : "");
    setNote("");
    setError("");
    setConflict(false);
  }

  async function save() {
    if (
      busy.current ||
      editingVersion === null ||
      !outcome ||
      !note.trim() ||
      editingVersion !== version ||
      conflict
    )
      return;
    busy.current = true;
    setSaving(true);
    setError("");
    const draft = {
      comparison_id: comparisonId,
      input_fingerprint: fingerprint,
      requirement_id: requirementId,
      check_id: checkId,
      expected_version: editingVersion,
      disposition: outcome,
      note: note.trim(),
    };
    const signature = JSON.stringify(draft);
    if (attempt.current.signature !== signature)
      attempt.current = { signature, id: crypto.randomUUID() };
    try {
      const result = await request<{ comparison: ComparisonData }>(base, {
        method: "POST",
        body: JSON.stringify({
          ...draft,
          client_request_id: attempt.current.id,
        }),
      });
      if (!sameManualAssessment(report, result.comparison))
        throw new Error(
          "The assessment changed. Reopen the current finding before recording an outcome.",
        );
      onSaved(result.comparison);
      setEditingVersion(null);
      setNote("");
      attempt.current = { signature: "", id: "" };
    } catch (cause) {
      setConflict(cause instanceof ApiError && cause.status === 409);
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not save this outcome. Your note is still here.",
      );
    } finally {
      setSaving(false);
      busy.current = false;
    }
  }
  const stale = editingVersion !== null && editingVersion !== version;
  const editLabel = isHandled(latest)
    ? "Reopen follow-up"
    : "Record agreed outcome";
  const reopening = outcome === "reopened";
  return (
    <>
      {version > 1 && (
        <Button
          size="small"
          className="finding-followup__history-toggle"
          aria-label={showHistory ? "Hide outcome history" : "Outcome history"}
          aria-expanded={showHistory}
          aria-controls={historyId}
          startIcon={<HistoryRoundedIcon />}
          endIcon={<ExpandMoreRoundedIcon />}
          onClick={() => setShowHistory(!showHistory)}
        >
          History ({version - 1})
        </Button>
      )}
      {latest && <OutcomeRecord key={latest.version} event={latest} />}
      {showHistory && (
        <div
          className="finding-followup__history"
          id={historyId}
          role="region"
          aria-label="Earlier follow-up outcomes"
        >
          {historyError ? (
            <Alert severity="warning">{historyError}</Alert>
          ) : !history ? (
            <Typography variant="body2" role="status">
              Loading history…
            </Typography>
          ) : (
            <ol aria-label="Previous outcomes">
              {history
                .filter((event) => event.version < version)
                .map((event) => (
                  <li key={event.version}>
                    <OutcomeRecord event={event} />
                  </li>
                ))}
            </ol>
          )}
        </div>
      )}
      <Button
        ref={editButton}
        className="finding-followup__edit"
        size="small"
        variant="outlined"
        aria-haspopup="dialog"
        onClick={begin}
      >
        {editLabel}
      </Button>
      {children}
      {editingVersion !== null && (
        <Dialog
          open
          fullWidth
          maxWidth="sm"
          scroll="paper"
          aria-labelledby={dialogTitleId}
          disableEscapeKeyDown={saving}
          onClose={(_, reason) => {
            if (!busy.current && reason !== "backdropClick")
              setEditingVersion(null);
          }}
          slotProps={{
            paper: {
              sx: { maxHeight: "calc(100dvh - 48px)", ...narrowReportDialog },
            },
          }}
        >
          <DialogTitle id={dialogTitleId}>
            {reopening ? "Reopen finding" : "Record agreed outcome"}
          </DialogTitle>
          <DialogContent
            dividers
            sx={{ minHeight: 0, overscrollBehavior: "contain" }}
          >
            <Stack spacing={2}>
              <div>
                <Typography
                  variant="subtitle2"
                  fontWeight={650}
                  sx={{ overflowWrap: "anywhere" }}
                >
                  {check.label}
                </Typography>
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ overflowWrap: "anywhere" }}
                >
                  {[
                    contextLabel(check, requirement.comparison.checks),
                    check.requested,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Typography>
              </div>
              {!reopening && (
                <TextField
                  autoFocus
                  select
                  required
                  size="small"
                  label="Outcome"
                  value={outcome}
                  disabled={saving}
                  slotProps={{
                    inputLabel: { shrink: true },
                    select: { displayEmpty: true },
                  }}
                  onChange={(e) =>
                    setOutcome(
                      e.target.value as CheckDispositionEvent["disposition"],
                    )
                  }
                >
                  <MenuItem value="" disabled>
                    Select an outcome
                  </MenuItem>
                  <MenuItem value="clarified">
                    Resolved by clarification
                  </MenuItem>
                  <MenuItem value="agreed_gap">Keep as an agreed gap</MenuItem>
                  <MenuItem value="customer_waived">
                    Customer waived this requirement
                  </MenuItem>
                </TextField>
              )}
              <TextField
                autoFocus={reopening}
                size="small"
                multiline
                minRows={2}
                maxRows={5}
                required
                label={reopening ? "Reason for reopening" : "Agreement note"}
                value={note}
                disabled={saving}
                onChange={(e) => setNote(e.target.value)}
                slotProps={{ htmlInput: { maxLength: 2000 } }}
              />
              {(error || stale) && (
                <Alert severity="warning">
                  {stale
                    ? "Another reviewer updated this finding. Check the latest outcome before saving your note."
                    : error}
                  {stale && latest && (
                    <OutcomeRecord key={latest.version} event={latest} />
                  )}
                  {conflict && !stale && (
                    <Button size="small" onClick={() => void onRefresh()}>
                      Refresh assessment
                    </Button>
                  )}
                  {stale && (!reopening || isHandled(latest)) && (
                    <Button
                      size="small"
                      onClick={() => {
                        setEditingVersion(version);
                        setConflict(false);
                        setError("");
                      }}
                    >
                      Use latest version
                    </Button>
                  )}
                </Alert>
              )}
              <Typography variant="caption" color="text.secondary">
                {reopening
                  ? "Returns this finding to Open issues."
                  : "Moves this finding to Handled."}
              </Typography>
            </Stack>
          </DialogContent>
          <DialogActions sx={{ px: 2, py: 1.25 }}>
            <Button disabled={saving} onClick={() => setEditingVersion(null)}>
              Cancel
            </Button>
            <Button
              variant="contained"
              disabled={!outcome || !note.trim() || saving || stale || conflict}
              onClick={() => void save()}
            >
              {saving ? "Saving…" : "Save outcome"}
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
