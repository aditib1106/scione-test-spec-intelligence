import { useEffect, useId, useRef, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  Typography,
} from "@mui/material";
import ExpandMoreRoundedIcon from "@mui/icons-material/ExpandMoreRounded";
import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import OpenInNewRoundedIcon from "@mui/icons-material/OpenInNewRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import { ApiError, request, reviewDocumentNotes } from "../api";
import type { DocumentNotesReview } from "../documentNotesTypes";

// This generic context instruction accompanies every source quotation in saved
// notes. Convey it once above the list; retain every note-specific detail.
const sharedContextHint =
  "Check whether this description applies to the extracted tests. It may already be represented using different wording.";

/** Whole-document notes are distinct from test confirmation and capability decisions. */
export default function DocumentNotes({
  documentId,
  review,
  sourceReviewUrl,
  onUpdated,
  presentation = "inline",
}: {
  documentId: string;
  review: DocumentNotesReview;
  sourceReviewUrl?: string;
  onUpdated: (next: DocumentNotesReview) => void;
  presentation?: "inline" | "dialog";
}) {
  const titleId = useId();
  const [current, setCurrent] = useState(review);
  const [expanded, setExpanded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const alive = useRef(true);
  const fingerprint = useRef(review.source_fingerprint);
  fingerprint.current = review.source_fingerprint;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    setCurrent(review);
    setError("");
    setStale(false);
  }, [review]);

  const update = async (noteIds: string[], checked: boolean) => {
    if (saving || !noteIds.length) return;
    const source = current.source_fingerprint;
    setSaving(true);
    setError("");
    try {
      const next = await reviewDocumentNotes(documentId, {
        source_fingerprint: source,
        expected_version: current.version,
        note_ids: noteIds,
        reviewed: checked,
      });
      if (!alive.current || fingerprint.current !== source) return;
      setCurrent(next);
      onUpdated(next);
    } catch (reason) {
      if (!alive.current || fingerprint.current !== source) return;
      const changed = reason instanceof ApiError && reason.status === 409;
      setStale(changed);
      setError(
        changed
          ? "These notes have changed. Load the current notes before saving your review."
          : "Your note review could not be saved. Please try again.",
      );
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  const reload = async () => {
    setSaving(true);
    try {
      const saved = await request<{
        document_notes_review?: DocumentNotesReview;
      }>(`/api/specifications/${encodeURIComponent(documentId)}`);
      if (!alive.current || !saved.document_notes_review) return;
      setCurrent(saved.document_notes_review);
      onUpdated(saved.document_notes_review);
      setStale(false);
      setError("");
    } catch {
      if (alive.current)
        setError("The current notes could not be loaded. Please try again.");
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  if (!current.notes.length) return null;
  const pending = current.notes.filter((note) => !note.reviewed);
  const notesBody = (
    <>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.75 }}>
        Check which tests these document-wide notes apply to. Mark each note
        checked once you’ve read it.
      </Typography>
      {error && (
        <Alert
          severity="warning"
          sx={{ mb: 1.5 }}
          action={
            stale ? (
              <Button
                color="inherit"
                size="small"
                onClick={reload}
                disabled={saving}
              >
                Load current notes
              </Button>
            ) : undefined
          }
        >
          {error}
        </Alert>
      )}
      <Stack
        component="ul"
        aria-label="Notes from the specification"
        sx={{
          m: 0,
          p: 0,
          listStyle: "none",
          borderTop: "1px solid",
          borderColor: "divider",
        }}
      >
        {current.notes.map((note) => (
          <Box
            component="li"
            key={note.id}
            sx={{ py: 1.5, borderBottom: "1px solid", borderColor: "divider" }}
          >
            <Stack
              direction="row"
              alignItems="center"
              justifyContent="space-between"
              flexWrap="wrap"
              gap={0.5}
            >
              <Typography
                component="h3"
                variant="subtitle2"
                sx={{ minWidth: 0, overflowWrap: "anywhere" }}
              >
                {note.title}
              </Typography>
              {note.reviewed ? (
                <Stack direction="row" gap={0.5} alignItems="center">
                  <Chip
                    size="small"
                    label="Checked"
                    icon={<CheckRoundedIcon />}
                    sx={{ height: 24, bgcolor: "#eaf5ef", color: "#236647" }}
                  />
                  <Button
                    size="small"
                    disabled={saving || stale}
                    onClick={() => update([note.id], false)}
                  >
                    Reopen
                  </Button>
                </Stack>
              ) : (
                <Button
                  size="small"
                  variant="outlined"
                  disabled={saving || stale}
                  startIcon={
                    saving ? (
                      <CircularProgress size={14} />
                    ) : (
                      <CheckRoundedIcon />
                    )
                  }
                  onClick={() => update([note.id], true)}
                >
                  Mark checked
                </Button>
              )}
            </Stack>
            {note.quote && (
              <Typography
                variant="body2"
                component="blockquote"
                sx={{
                  m: 0,
                  mt: 0.75,
                  pl: 1.25,
                  borderLeft: "2px solid #d2deeb",
                  overflowWrap: "anywhere",
                }}
              >
                {note.quote}
              </Typography>
            )}
            {note.detail &&
              !(
                note.kind === "context" && note.detail === sharedContextHint
              ) && (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ mt: 0.5, overflowWrap: "anywhere" }}
                >
                  {note.detail}
                </Typography>
              )}
            {note.page != null && note.page > 0 && (
              <Button
                component="a"
                target="_blank"
                rel="noopener noreferrer"
                href={`/api/specifications/${encodeURIComponent(documentId)}/pdf#page=${note.page}`}
                size="small"
                aria-label={`Open source PDF at page ${note.page} in a new tab`}
                endIcon={
                  <OpenInNewRoundedIcon sx={{ fontSize: "13px !important" }} />
                }
                sx={{ mt: 0.5, minWidth: 0, px: 0.5, fontSize: 12 }}
              >
                PDF page {note.page}
              </Button>
            )}
          </Box>
        ))}
      </Stack>
      {(sourceReviewUrl || pending.length > 1) && (
        <Stack
          direction="row"
          gap={1}
          justifyContent="flex-end"
          flexWrap="wrap"
          sx={{ mt: 1.5 }}
        >
          {sourceReviewUrl && (
            <Button component={RouterLink} to={sourceReviewUrl} size="small">
              Open specification
            </Button>
          )}
          {pending.length > 1 && (
            <Button
              variant="outlined"
              size="small"
              disabled={saving || stale}
              onClick={() =>
                update(
                  pending.map((note) => note.id),
                  true,
                )
              }
            >
              Mark notes checked
            </Button>
          )}
        </Stack>
      )}
    </>
  );
  if (presentation === "dialog")
    return (
      <>
        <Button
          size="small"
          color={pending.length ? "warning" : "inherit"}
          startIcon={<DescriptionOutlinedIcon fontSize="small" />}
          aria-haspopup="dialog"
          aria-expanded={expanded}
          onClick={() => setExpanded(true)}
          sx={{ whiteSpace: "nowrap", flexShrink: 0, gap: 0.75 }}
        >
          Document notes
          <Box component="span" sx={{ fontWeight: 500, fontSize: 12 }}>
            {pending.length ? `${pending.length} to check` : "Reviewed"}
          </Box>
        </Button>
        <Dialog
          open={expanded}
          onClose={(_, reason) => {
            if (!saving && reason !== "backdropClick") setExpanded(false);
          }}
          disableEscapeKeyDown={saving}
          maxWidth="sm"
          fullWidth
          aria-labelledby={titleId}
        >
          <DialogTitle id={`${titleId}-heading`} sx={{ pr: 7 }}>
            <Box component="span" id={titleId}>
              Document notes
            </Box>
            <Typography
              component="span"
              variant="body2"
              color="text.secondary"
              sx={{ ml: 1.5 }}
            >
              {pending.length ? `${pending.length} to check` : "Reviewed"}
            </Typography>
            <IconButton
              aria-label="Close document notes"
              disabled={saving}
              onClick={() => setExpanded(false)}
              sx={{ position: "absolute", top: 12, right: 12 }}
            >
              <CloseRoundedIcon />
            </IconButton>
          </DialogTitle>
          <DialogContent dividers>{notesBody}</DialogContent>
          <DialogActions sx={{ px: 3, py: 1.5 }}>
            <Button disabled={saving} onClick={() => setExpanded(false)}>
              Done
            </Button>
          </DialogActions>
        </Dialog>
      </>
    );
  return (
    <Accordion
      expanded={expanded}
      onChange={(_event, next) => setExpanded(next)}
      disableGutters
      elevation={0}
      sx={{
        border: "1px solid #dce4ee",
        borderRadius: "12px !important",
        bgcolor: "#fff",
        "&:before": { display: "none" },
        flexShrink: 0,
      }}
    >
      <AccordionSummary
        expandIcon={<ExpandMoreRoundedIcon />}
        sx={{ minHeight: 48, "& .MuiAccordionSummary-content": { my: 1 } }}
      >
        <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
          <DescriptionOutlinedIcon sx={{ color: "#58708d", fontSize: 20 }} />
          <Typography variant="body2" fontWeight={700}>
            Document notes
          </Typography>
          {pending.length ? (
            <Typography variant="body2" color="text.secondary">
              {pending.length} to check
            </Typography>
          ) : (
            <Chip
              size="small"
              icon={<CheckRoundedIcon />}
              label="Reviewed"
              sx={{ height: 24, bgcolor: "#eaf5ef", color: "#236647" }}
            />
          )}
        </Stack>
      </AccordionSummary>
      <AccordionDetails sx={{ pt: 0, px: 2.5, pb: 2 }}>
        {notesBody}
      </AccordionDetails>
    </Accordion>
  );
}
