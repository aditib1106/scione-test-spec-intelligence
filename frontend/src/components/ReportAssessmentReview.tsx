import { useEffect, useId, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Menu,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import ArrowDropDownRoundedIcon from "@mui/icons-material/ArrowDropDownRounded";
import { narrowReportDialog } from "./reportDialogLayout";
import ReportReviewHistory from "./ReportReviewHistory";
import CustomerClarifications from "./CustomerClarifications";
import { ApiError, request } from "../api";
import type {
  AssessmentReview,
  ComparisonCheck,
  ComparisonData,
  ComparisonRequirement,
} from "../comparisonTypes";

const decisions: Record<AssessmentReview["decision"], string> = {
  keep: "Keep the current assessment",
  clarify_customer: "Ask the customer to clarify",
  outsource: "Plan to outsource this test",
  decline: "Do not offer this test",
};

export default function ReportAssessmentReview({
  documentId,
  report,
  requirement,
  onSaved,
  onViewCheck,
}: {
  documentId: string;
  report: ComparisonData;
  requirement: ComparisonRequirement;
  onSaved: (updated: ComparisonData) => void;
  onViewCheck: (requirementId: string, check: ComparisonCheck) => void;
}) {
  const titleId = useId();
  const current = report.assessment_reviews?.[requirement.requirement_id];
  const accepted = current?.review_status === "accepted";
  const hasPlan =
    current && (current.decision !== "keep" || Boolean(current.note));
  const [open, setOpen] = useState(false);
  const [statusAnchor, setStatusAnchor] = useState<HTMLElement | null>(null);
  const openedVersion = useRef(0);
  const currentVersion = current?.version ?? 0;
  const statusMenuOpen = Boolean(
    statusAnchor && accepted && openedVersion.current === currentVersion,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [decision, setDecision] = useState<AssessmentReview["decision"]>(
    current?.decision ?? "keep",
  );
  const [reviewStatus, setReviewStatus] = useState<
    AssessmentReview["review_status"]
  >(current?.review_status ?? "pending");
  const [note, setNote] = useState(current?.note ?? "");
  const draftChanged =
    reviewStatus !== (current?.review_status ?? "pending") ||
    decision !== (current?.decision ?? "keep") ||
    note.trim() !== (current?.note ?? "").trim();
  const mounted = useRef(true);
  const submitting = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  if (
    !report.source_run_id ||
    !report.report_input_fingerprint ||
    requirement.comparison.status === "excluded"
  )
    return null;
  async function save(statusOnly?: AssessmentReview["review_status"]) {
    if (submitting.current) return;
    if (!statusOnly && decision !== "keep" && !note.trim()) {
      setError("Add a short note about the next step for this test.");
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const updated = await request<ComparisonData>(
        `/api/comparisons/${encodeURIComponent(documentId)}/reviews`,
        {
          method: "POST",
          body: JSON.stringify({
            comparison_id: report.comparison_id,
            input_fingerprint: report.report_input_fingerprint,
            requirement_id: requirement.requirement_id,
            expected_version:
              statusOnly === "accepted"
                ? currentVersion
                : openedVersion.current,
            review_status: statusOnly ?? reviewStatus,
            decision: statusOnly ? (current?.decision ?? "keep") : decision,
            note: statusOnly ? (current?.note ?? "") : note.trim(),
          }),
        },
      );
      // The parent can still refresh this assessment after the reviewer selects
      // another test. Only this component's local state depends on mounting.
      if (mounted.current) setOpen(false);
      onSaved(updated);
    } catch (reason) {
      if (mounted.current)
        setError(
          reason instanceof ApiError && reason.status === 409
            ? "This assessment or review changed. Refresh the report before saving again."
            : reason instanceof Error
              ? reason.message
              : "The review could not be saved.",
        );
    } finally {
      if (mounted.current) {
        submitting.current = false;
        setBusy(false);
      }
    }
  }
  return (
    <>
      <Box
        component="section"
        aria-label="Test review"
        sx={{
          px: { xs: 2, sm: 2.5 },
          py: 1.25,
          flexShrink: 0,
          borderTop: "1px solid #e0e7f0",
          bgcolor: "#fafbfd",
        }}
      >
        <Stack
          direction={{ xs: "column", md: "row" }}
          gap={1.25}
          alignItems={{ xs: "stretch", md: "flex-start" }}
          justifyContent="space-between"
          flexWrap="wrap"
        >
          <Box
            sx={{
              minWidth: 0,
              flex: "1 1 340px",
              maxWidth: "100%",
              flexBasis: { xs: "auto", md: 340 },
            }}
          >
            <Stack
              direction="row"
              gap={0.75}
              alignItems="center"
              flexWrap="wrap"
              sx={{ "& > .MuiButton-root": { px: { xs: 1, sm: 1.5 } } }}
            >
              <Typography
                variant="subtitle2"
                fontWeight={700}
                sx={{ mr: 0.5, width: { xs: "100%", sm: "auto" } }}
              >
                Test review
              </Typography>
              <Button
                size="medium"
                variant={accepted ? "outlined" : "contained"}
                color={accepted ? "inherit" : "primary"}
                startIcon={<CheckRoundedIcon />}
                endIcon={accepted && <ArrowDropDownRoundedIcon />}
                aria-haspopup={accepted ? "menu" : undefined}
                aria-expanded={accepted ? statusMenuOpen : undefined}
                disabled={busy}
                onClick={(event) => {
                  if (accepted) {
                    openedVersion.current = currentVersion;
                    setStatusAnchor(event.currentTarget);
                  } else {
                    void save("accepted");
                  }
                }}
              >
                {busy
                  ? "Saving…"
                  : accepted
                    ? "Test reviewed"
                    : "Mark test as reviewed"}
              </Button>
              <Menu
                anchorEl={statusAnchor}
                open={statusMenuOpen}
                onClose={() => setStatusAnchor(null)}
              >
                <MenuItem
                  onClick={() => {
                    setStatusAnchor(null);
                    void save("pending");
                  }}
                >
                  Return test to review
                </MenuItem>
              </Menu>
              <Button
                size="medium"
                variant="outlined"
                startIcon={<EditOutlinedIcon />}
                disabled={busy}
                onClick={() => {
                  openedVersion.current = currentVersion;
                  setDecision(current?.decision ?? "keep");
                  setReviewStatus(current?.review_status ?? "pending");
                  setNote(current?.note ?? "");
                  setError("");
                  setOpen(true);
                }}
              >
                {hasPlan ? "Edit next step" : "Set next step"}
              </Button>
            </Stack>
            {current && current.decision !== "keep" && (
              <Typography variant="body2" fontWeight={600} sx={{ mt: 0.75 }}>
                {decisions[current.decision]}
              </Typography>
            )}
            {current?.note && (
              <Typography
                variant="body2"
                color="text.secondary"
                title={current.note}
                sx={{
                  mt: 0.25,
                  overflowWrap: "anywhere",
                  display: "-webkit-box",
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: "vertical",
                  overflow: "hidden",
                }}
              >
                {current.note}
              </Typography>
            )}
          </Box>
          <Stack
            direction="row"
            gap={0.5}
            flexWrap="wrap"
            role="group"
            aria-label="Review records"
            sx={{ pl: { md: 1.5 }, borderLeft: { md: "1px solid #d7e1ef" } }}
          >
            <ReportReviewHistory
              documentId={documentId}
              report={report}
              requirementId={requirement.requirement_id}
            />
            <CustomerClarifications
              documentId={documentId}
              report={report}
              requirementId={requirement.requirement_id}
              onSaved={onSaved}
              onViewCheck={onViewCheck}
            />
          </Stack>
        </Stack>
        {error && !open && (
          <Alert severity="error" sx={{ mt: 1 }}>
            {error}
          </Alert>
        )}
      </Box>
      <Dialog
        aria-labelledby={titleId}
        aria-describedby={titleId + "-test"}
        PaperProps={{ sx: narrowReportDialog }}
        open={open}
        onClose={(_, reason) => {
          if (!busy && reason !== "backdropClick") setOpen(false);
        }}
        disableEscapeKeyDown={busy}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle id={titleId + "-heading"} component="div">
          <Typography id={titleId} component="h2" variant="h6">
            Next step for this test
          </Typography>
          <Typography
            id={titleId + "-test"}
            variant="body2"
            color="text.secondary"
            sx={{ mt: 0.5, overflowWrap: "anywhere" }}
          >
            {requirement.test_name}
          </Typography>
        </DialogTitle>
        <DialogContent dividers sx={{ py: 2 }}>
          <Stack
            component="fieldset"
            disabled={busy}
            inert={busy}
            gap={2}
            sx={{ m: 0, p: 0, border: 0, minWidth: 0 }}
          >
            {error && <Alert severity="error">{error}</Alert>}
            <TextField
              select
              label="Next step"
              size="small"
              value={decision}
              onChange={(event) =>
                setDecision(event.target.value as AssessmentReview["decision"])
              }
              fullWidth
            >
              {Object.entries(decisions).map(([value, label]) => (
                <MenuItem key={value} value={value}>
                  {label}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              multiline
              size="small"
              minRows={2}
              maxRows={6}
              label={
                decision === "keep"
                  ? "Review note (optional)"
                  : "Follow-up note"
              }
              value={note}
              onChange={(event) => setNote(event.target.value)}
              fullWidth
              required={decision !== "keep"}
              inputProps={{
                maxLength: 4000,
                "aria-label":
                  decision === "keep"
                    ? "Review note (optional)"
                    : "Follow-up note",
              }}
              helperText={
                decision === "clarify_customer"
                  ? "To log a question or reply, open Customer clarifications."
                  : decision === "outsource"
                    ? "Records a plan. Partner availability and price still need confirmation."
                    : undefined
              }
            />
            <Box sx={{ pt: 1, borderTop: "1px solid", borderColor: "divider" }}>
              <FormControlLabel
                sx={{ m: 0, gap: 0.5 }}
                control={
                  <Checkbox
                    size="small"
                    checked={reviewStatus === "accepted"}
                    onChange={(event) =>
                      setReviewStatus(
                        event.target.checked ? "accepted" : "pending",
                      )
                    }
                  />
                }
                label={
                  <Typography variant="body2" fontWeight={600}>
                    Mark test as reviewed
                  </Typography>
                }
              />
              <Typography
                variant="caption"
                color="text.secondary"
                display="block"
                sx={{ ml: 4.75 }}
              >
                Individual findings are tracked in Open issues.
              </Typography>
            </Box>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button disabled={busy} onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="contained"
            disabled={busy || !draftChanged}
            onClick={() => void save()}
          >
            {busy ? "Saving…" : "Save test review"}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
