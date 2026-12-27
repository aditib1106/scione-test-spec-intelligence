import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigationType } from "react-router-dom";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  FormHelperText,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import DeleteOutlineRoundedIcon from "@mui/icons-material/DeleteOutlineRounded";
import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import UploadFileOutlinedIcon from "@mui/icons-material/UploadFileOutlined";
import { request } from "../api";
import type {
  LibraryDetail,
  LibraryDocument,
  LibraryMetadata,
} from "../libraryTypes";
import type { SpecificationUploadReceipt } from "../types";

interface Props {
  editing?: LibraryDocument | null;
  families: LibraryDocument[];
  familiesReady: boolean;
  familiesError: string;
  onRetryFamilies: () => void;
  onClose: () => void;
  onRefresh: () => void;
  onSaved: (
    documentId: string,
    receipt: SpecificationUploadReceipt | null,
  ) => void;
}

function differsFromSaved(draft: LibraryMetadata, saved: LibraryDocument) {
  if (draft.family_id && draft.family_id !== saved.family_id) return true;
  return (
    ["company_name", "specification_id", "title", "specification_date"] as const
  ).some((key) => {
    const value = draft[key]?.trim();
    return Boolean(value && value !== saved[key]?.trim());
  });
}

function uploadPdf(file: File, previewDuplicate: boolean) {
  const body = new FormData();
  body.append("file", file);
  if (previewDuplicate) body.append("preview_duplicate", "true");
  return request<SpecificationUploadReceipt>("/api/specifications", {
    method: "POST",
    body,
  });
}

export default function SpecificationDetailsDialog({
  editing,
  families,
  familiesReady,
  familiesError,
  onRetryFamilies,
  onClose,
  onRefresh,
  onSaved,
}: Props) {
  const [metadata, setMetadata] = useState<LibraryMetadata>(() => ({
    company_name: editing?.company_name ?? "",
    specification_id: editing?.specification_id ?? "",
    title: editing?.title ?? "",
    revision: editing?.revision ?? "",
    specification_date: editing?.specification_date ?? null,
    family_id: editing?.family_id ?? null,
  }));
  const [file, setFile] = useState<File | null>(null);
  const [explicitNewFamily, setExplicitNewFamily] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const [uploadedId, setUploadedId] = useState<string | null>(null);
  const [existing, setExisting] = useState<LibraryDocument | null>(null);
  const [uploadReceipt, setUploadReceipt] =
    useState<SpecificationUploadReceipt | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const saveErrorRef = useRef<HTMLDivElement>(null);
  const [saveAttempt, setSaveAttempt] = useState(0);
  const currentLocation = useLocation();
  const navigationType = useNavigationType();
  const openedLocation = useRef(currentLocation.key);
  const active = useRef(true);

  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    // Back/Forward can select a different document without unmounting this page.
    if (
      navigationType === "POP" &&
      currentLocation.key !== openedLocation.current
    ) {
      active.current = false;
      onClose();
    }
  }, [currentLocation.key, navigationType, onClose]);

  useEffect(() => {
    if (saveError || existing) saveErrorRef.current?.focus();
  }, [saveError, saveAttempt, existing]);

  const chooseFamily = (familyId: string) => {
    const family = families.find((item) => item.family_id === familyId);
    setExplicitNewFamily(!familyId);
    setMetadata((previous) => ({
      ...previous,
      family_id: familyId || null,
      ...(family
        ? {
            company_name: family.company_name ?? "",
            specification_id: family.specification_id ?? "",
            title: family.title ?? "",
          }
        : {}),
    }));
  };

  const save = async (openExisting = false) => {
    if (submitting.current) return;
    setSaveAttempt((attempt) => attempt + 1);
    setSaveError("");
    if (!editing && !uploadedId && !file) {
      setSaveError("Choose the specification PDF first.");
      return;
    }
    if (file && file.size > 25 * 1024 * 1024) {
      setSaveError("Choose a PDF smaller than 25 MB.");
      return;
    }
    submitting.current = true;
    setSaving(true);
    try {
      let documentId = editing?.document_id || uploadedId;
      let receipt = uploadReceipt;
      if (!documentId && file) {
        const uploaded = await uploadPdf(
          file,
          explicitNewFamily || Object.values(metadata).some(Boolean),
        );
        documentId = uploaded.document_id;
        receipt = uploaded;
        setUploadReceipt(uploaded);
        setUploadedId(documentId);
        onRefresh();
      }
      if (!documentId) throw new Error("Choose the specification PDF first.");
      const saved = await request<LibraryDetail>(
        `/api/library/${encodeURIComponent(documentId)}`,
      );
      if (!editing && (receipt?.reused || saved.document.version > 0)) {
        if (
          !openExisting &&
          (explicitNewFamily || differsFromSaved(metadata, saved.document))
        ) {
          if (active.current) setExisting(saved.document);
          return;
        }
        if (file && receipt?.pending_reopen) {
          receipt = await uploadPdf(file, false);
          onRefresh();
        }
        if (active.current) onSaved(documentId, receipt);
        return;
      }
      await request(`/api/library/${encodeURIComponent(documentId)}/metadata`, {
        method: "PUT",
        body: JSON.stringify({
          ...metadata,
          // An unassigned PDF may already have been analyzed in PDF & review.
          // Leaving Add fields blank should keep those known source details.
          specification_id: editing
            ? metadata.specification_id
            : metadata.specification_id ||
              saved.document.specification_id ||
              "",
          title: editing
            ? metadata.title
            : metadata.title || saved.document.title || "",
          revision: editing
            ? metadata.revision
            : metadata.revision || saved.document.revision || "",
          specification_date: metadata.specification_date || null,
          expected_version: editing?.version ?? saved.document.version,
        }),
      });
      onRefresh();
      // Save the requested details even if the user left, but never take them
      // away from the document or workspace screen they chose in the meantime.
      if (active.current) onSaved(documentId, receipt);
    } catch (error) {
      setSaveError(
        error instanceof Error
          ? error.message
          : "The specification could not be saved. Please try again.",
      );
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={(_, reason) => {
        if (!saving && reason !== "backdropClick") onClose();
      }}
      disableEscapeKeyDown={saving}
      maxWidth="sm"
      fullWidth
      slotProps={{
        paper: {
          sx: {
            "@media (max-width:599px)": {
              m: 1.5,
              width: "calc(100% - 24px)",
              maxHeight: "calc(100dvh - 24px)",
            },
          },
        },
      }}
    >
      <DialogTitle>
        {existing
          ? "This PDF is already saved"
          : editing
            ? "Specification details"
            : "Add customer specification"}
      </DialogTitle>
      <DialogContent dividers sx={{ px: { xs: 2, sm: 3 } }}>
        {!editing && (
          <input
            ref={fileInput}
            type="file"
            hidden
            accept="application/pdf,.pdf"
            aria-label="Choose specification PDF"
            disabled={saving || Boolean(uploadedId && !existing)}
            onChange={(event) => {
              const selected = event.target.files?.[0];
              if (selected) {
                setFile(selected);
                setUploadedId(null);
                setUploadReceipt(null);
                setExisting(null);
                setSaveError("");
              }
              event.currentTarget.value = "";
            }}
          />
        )}
        {existing && (
          <Stack spacing={1.5} sx={{ py: 0.5 }}>
            <Typography
              ref={saveError ? undefined : saveErrorRef}
              tabIndex={-1}
              component="div"
            >
              This exact PDF belongs to the saved version below. Choose a
              revised PDF to save a new version with the details you entered.
            </Typography>
            <Box
              sx={{
                p: 1.5,
                borderRadius: 2,
                bgcolor: "action.hover",
                overflowWrap: "anywhere",
              }}
            >
              <Typography variant="subtitle2">
                {[
                  existing.company_name,
                  existing.specification_id || existing.title,
                ]
                  .filter(Boolean)
                  .join(" · ") || "Saved specification"}
              </Typography>
              <Typography variant="body2">
                {existing.original_name}
                {existing.specification_date
                  ? ` · ${existing.specification_date}`
                  : ""}
              </Typography>
            </Box>
            <Typography variant="body2" color="text.secondary">
              {uploadReceipt?.pending_reopen === "restore" &&
                "This version was removed from the library. "}
              To correct the saved date or title, use Edit details in the
              library.
            </Typography>
          </Stack>
        )}
        <Stack
          spacing={1.75}
          sx={{ pt: 0.5, display: existing ? "none" : "flex" }}
        >
          {!editing && (
            <Box
              component="section"
              aria-label="Specification PDF"
              sx={{
                p: 1.5,
                border: "1px solid",
                borderColor: file ? "primary.light" : "divider",
                borderRadius: 2,
                bgcolor: file ? "#f5f8ff" : "#f8fafc",
              }}
            >
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                Specification PDF
              </Typography>
              <Typography
                variant="body2"
                color="text.secondary"
                sx={{ mb: 1.5 }}
              >
                Choose a PDF with selectable text (up to 25 MB and 200 pages).
                For scans, run OCR first and upload the searchable copy.
              </Typography>
              {file && (
                <Stack direction="row" gap={1.25} sx={{ mb: 1.5 }}>
                  <DescriptionOutlinedIcon
                    color="primary"
                    sx={{ mt: 0.25, flexShrink: 0 }}
                  />
                  <Box sx={{ minWidth: 0 }}>
                    <Typography
                      variant="body2"
                      fontWeight={600}
                      sx={{ overflowWrap: "anywhere" }}
                    >
                      {file.name}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {file.size < 1024 * 1024
                        ? `${Math.max(1, Math.round(file.size / 1024))} KB`
                        : `${(file.size / (1024 * 1024)).toFixed(1)} MB`}
                      {uploadedId
                        ? " · Uploaded"
                        : " · Selected, not uploaded yet"}
                    </Typography>
                  </Box>
                </Stack>
              )}
              <Stack direction="row" gap={1} useFlexGap flexWrap="wrap">
                <Button
                  onClick={() => fileInput.current?.click()}
                  variant={file ? "outlined" : "contained"}
                  startIcon={<UploadFileOutlinedIcon />}
                  disabled={saving || Boolean(uploadedId)}
                >
                  {file ? "Replace PDF" : "Choose PDF"}
                </Button>
                {file && (
                  <Button
                    startIcon={<DeleteOutlineRoundedIcon />}
                    disabled={saving || Boolean(uploadedId)}
                    onClick={() => {
                      setFile(null);
                      setSaveError("");
                      if (fileInput.current) fileInput.current.value = "";
                    }}
                  >
                    Remove PDF
                  </Button>
                )}
              </Stack>
            </Box>
          )}
          {!editing && (
            <Divider textAlign="left">
              <Typography variant="subtitle2" color="text.secondary">
                Specification details (optional)
              </Typography>
            </Divider>
          )}
          {!editing && (
            <FormControl fullWidth size="small">
              <InputLabel id="spec-family-label" shrink>
                Save under
              </InputLabel>
              <Select
                labelId="spec-family-label"
                label="Save under"
                displayEmpty
                value={metadata.family_id ?? ""}
                disabled={saving || !familiesReady}
                onChange={(event) => chooseFamily(event.target.value)}
              >
                <MenuItem value="">A new specification</MenuItem>
                {families.map((family) => (
                  <MenuItem key={family.family_id} value={family.family_id}>
                    {family.company_name || "Not assigned"} ·{" "}
                    {family.specification_id ||
                      family.title ||
                      family.original_name}
                  </MenuItem>
                ))}
              </Select>
              <FormHelperText>
                {metadata.family_id
                  ? "A new version of this specification. Earlier versions are kept."
                  : !familiesReady
                    ? familiesError
                      ? "Existing specifications could not be loaded."
                      : "Loading saved specifications…"
                    : families.length
                      ? "Select an existing specification to add a version."
                      : "Your first upload starts a new specification."}
                {familiesError && (
                  <Button
                    size="small"
                    onClick={onRetryFamilies}
                    disabled={saving}
                  >
                    Retry
                  </Button>
                )}
              </FormHelperText>
            </FormControl>
          )}
          <TextField
            label="Customer company"
            value={metadata.company_name}
            onChange={(event) =>
              setMetadata({ ...metadata, company_name: event.target.value })
            }
            disabled={saving}
            fullWidth
          />
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
            <TextField
              label="Specification number"
              value={metadata.specification_id}
              onChange={(event) =>
                setMetadata({
                  ...metadata,
                  specification_id: event.target.value,
                })
              }
              disabled={saving}
              fullWidth
              placeholder="e.g. CSP-EN-301"
            />
            <TextField
              label="Specification date"
              type="date"
              value={metadata.specification_date ?? ""}
              onChange={(event) =>
                setMetadata({
                  ...metadata,
                  specification_date: event.target.value || null,
                })
              }
              disabled={saving}
              fullWidth
              slotProps={{ inputLabel: { shrink: true } }}
              helperText="Date printed on the specification."
            />
          </Stack>
          <TextField
            label="Specification title"
            value={metadata.title}
            onChange={(event) =>
              setMetadata({ ...metadata, title: event.target.value })
            }
            disabled={saving}
            fullWidth
          />
          {editing?.revision && (
            <Typography variant="caption" color="text.secondary">
              Original source revision: {editing.revision}
            </Typography>
          )}
        </Stack>
        {saveError && (
          <Alert
            severity="error"
            ref={saveErrorRef}
            tabIndex={-1}
            sx={{ mt: 1.5 }}
          >
            {saveError}
            {uploadedId && !existing && (
              <Typography variant="caption" display="block" sx={{ mt: 0.5 }}>
                Upload complete. Retry to finish saving these details.
              </Typography>
            )}
          </Alert>
        )}
      </DialogContent>
      <DialogActions sx={{ px: { xs: 2, sm: 3 }, py: 1.5 }}>
        <Button disabled={saving} onClick={() => onClose()}>
          Cancel
        </Button>
        <Button
          variant={existing ? "outlined" : "contained"}
          disabled={saving}
          onClick={() => void save(Boolean(existing))}
        >
          {saving
            ? "Saving…"
            : existing
              ? uploadReceipt?.pending_reopen === "restore"
                ? "Restore & open saved PDF"
                : "Open saved PDF"
              : editing
                ? "Save details"
                : "Save & open PDF"}
        </Button>
        {existing && (
          <Button
            variant="contained"
            disabled={saving}
            onClick={() => fileInput.current?.click()}
          >
            Choose a revised PDF
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
