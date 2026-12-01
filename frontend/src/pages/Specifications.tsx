import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  Alert,
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Divider,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  IconButton,
  InputLabel,
  Menu,
  MenuItem,
  Paper,
  Select,
  Stack,
  TextField,
  Typography,
  Tooltip,
  useMediaQuery,
} from "@mui/material";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import UploadFileOutlinedIcon from "@mui/icons-material/UploadFileOutlined";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import DocumentScannerOutlinedIcon from "@mui/icons-material/DocumentScannerOutlined";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import MoreHorizRoundedIcon from "@mui/icons-material/MoreHorizRounded";
import ExtractionEvidence from "../components/ExtractionEvidence";
import SourcePageReference from "../components/SourcePageReference";
import {
  ApiError,
  apiFetch,
  request,
  requestInference,
  requestOperation,
  useResource,
} from "../api";
import {
  useInferenceActivity,
  useInlineInferenceActivity,
} from "../components/InferenceActivity";
import { useAuth } from "../auth";
import PdfPageViewer from "../components/PdfPageViewer";
import SourceFactsEditor from "../components/SourceFactsEditor";
import ExtractionReviewTable, {
  type SourceField,
} from "../components/ExtractionReviewTable";
import InferenceProgress, {
  recordInferenceDuration,
} from "../components/InferenceProgress";
import SpecificationDetailsDialog from "../components/SpecificationDetailsDialog";
import { useSpecificationLibrary } from "../useSpecificationLibrary";
import SpecificationReviewSummary from "../components/SpecificationReviewSummary";
import DocumentNotes from "../components/DocumentNotes";
import type {
  PageProps,
  DocumentSummary,
  Requirement,
  SpecificationData,
  SpecificationUploadReceipt,
} from "../types";

const blue = "#2459cc";
const pageBg = "#f5f7fb";
type Decision = "confirmed" | "excluded" | "needs_review";
type Filter = "pending" | "all";

const panelSx = {
  border: "1px solid #e2e7f0",
  borderRadius: "14px",
  bgcolor: "#fff",
  boxShadow: "0 1px 3px rgba(20,35,70,.04)",
};
const states: Record<
  string,
  { label: string; color: "warning" | "success" | "default" }
> = {
  needs_attention: { label: "Needs review", color: "warning" },
  needs_review: { label: "Needs review", color: "warning" },
  ready: { label: "Ready to compare", color: "success" },
  confirmed: { label: "Confirmed", color: "success" },
  excluded: { label: "Excluded", color: "default" },
};

function errorText(error: unknown) {
  return error instanceof Error
    ? error.message
    : "The request could not be completed. Please try again.";
}
function statusOf(data: SpecificationData, id: string) {
  const decision = data.review?.decisions[id]?.status;
  if (decision === "needs_review") return "needs_attention";
  if (decision === "confirmed" || decision === "excluded") return decision;
  return data.assessments[id]?.state ?? "ready";
}
function previewIdentity(
  documentId: string,
  data: SpecificationData | null,
  requirementId: string,
  page: number,
  field: SourceField | null,
  claimId?: string | null,
) {
  return JSON.stringify([
    documentId,
    data?.run?.run_id ?? "",
    data?.facts_version ?? 0,
    requirementId,
    page,
    field,
    claimId ?? null,
  ]);
}
export default function Specifications({ workspace, onRefresh }: PageProps) {
  const { canDevelop } = useAuth();
  const [params, setParams] = useSearchParams();
  const lastRequirementParam = useRef(params.get("requirement"));
  const documentNavigationIntent = useRef<string | null>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const compact = useMediaQuery("(max-width:1099px)");
  const docs = workspace.documents;
  const requestedId = params.get("document");
  const documentId = requestedId || docs[0]?.document_id || "";
  useEffect(() => {
    // The intent protects only the gap before Router commits navigation. Once
    // the route changes, Back or another navigation must not inherit it while
    // the destination's source request is still pending or has failed.
    documentNavigationIntent.current = null;
  }, [documentId]);
  const { active: activeOperations, refresh: refreshActivity } =
    useInferenceActivity();
  const analysisOperation = activeOperations.find(
    (item) => item.document_id === documentId && item.kind === "extraction",
  );
  const operationStatus = useResource<{ state: string; notice: string | null }>(
    documentId ? `/api/specifications/${documentId}/operations` : null,
  );
  const activeDocumentRef = useRef(documentId);
  activeDocumentRef.current = documentId;
  const [data, setData] = useState<SpecificationData | null>(null);
  const dataRef = useRef(data);
  dataRef.current = data;
  const sourceReadSequence = useRef(0);
  const [loading, setLoading] = useState(Boolean(documentId));
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>(
    params.get("requirement") ? "all" : "pending",
  );
  const [selectedId, setSelectedId] = useState(params.get("requirement") ?? "");
  const [page, setPage] = useState(1);
  const [pageImage, setPageImage] = useState("");
  const [pageImageKey, setPageImageKey] = useState("");
  const [pageError, setPageError] = useState("");
  const [pageLoading, setPageLoading] = useState(false);
  const [sourceField, setSourceField] = useState<SourceField | null>(null);
  const [sourceClaimId, setSourceClaimId] = useState<string | null>(null);
  const [highlightScope, setHighlightScope] = useState("none");
  const [highlightFocus, setHighlightFocus] = useState<number | null>(null);
  const [sourceLocateRequest, setSourceLocateRequest] = useState<
    number | undefined
  >(undefined);
  const sourceLocateSequence = useRef(0);
  const [sourceOpen, setSourceOpen] = useState(false);
  const sourcePreviewRef = useRef<HTMLDivElement>(null);
  const workbenchRef = useRef<HTMLDivElement>(null);
  const [workbenchTop, setWorkbenchTop] = useState(220);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removeReason, setRemoveReason] = useState("Not a requested test");
  const [removeNote, setRemoveNote] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [analysisError, setAnalysisError] = useState("");
  const [analysisInFlight, setAnalyzing] = useState(false);
  const [analysisDocumentId, setAnalysisDocumentId] = useState("");
  const [sourceSyncDocument, setSourceSyncDocument] = useState("");
  const analyzing =
    (analysisInFlight && analysisDocumentId === documentId) ||
    (Boolean(sourceSyncDocument) && sourceSyncDocument === documentId) ||
    activeOperations.some(
      (item) =>
        item.document_id === documentId &&
        item.kind === "extraction" &&
        item.observation_state !== "stale",
    );
  useInlineInferenceActivity(
    documentId,
    "extraction",
    analyzing && Boolean(data) && data?.document_id === documentId && !loading,
  );
  const [analysisDocumentName, setAnalysisDocumentName] = useState("");
  const analysisSubmitting = useRef(false);
  const ownedAnalysisDocument = useRef("");
  const analysisMounted = useRef(true);
  const analysisController = useRef<AbortController | null>(null);
  useEffect(() => {
    analysisMounted.current = true;
    return () => {
      analysisMounted.current = false;
      analysisController.current?.abort();
    };
  }, []);
  const acceptSavedData = useCallback(
    (updated: SpecificationData, clearAnalysisError = true) => {
      if (
        !analysisMounted.current ||
        activeDocumentRef.current !== updated.document_id
      )
        return false;
      // A successful write supersedes any GET that started before it completed.
      sourceReadSequence.current += 1;
      if (
        clearAnalysisError &&
        updated.run?.run_id &&
        updated.run.run_id !== dataRef.current?.run?.run_id
      )
        setAnalysisError("");
      dataRef.current = updated;
      setData(updated);
      setLoading(false);
      setSourceSyncDocument("");
      return true;
    },
    [],
  );
  const [provider, setProvider] = useState(
    workspace.providers.find((item) => item.available)?.id ??
      workspace.providers[0]?.id ??
      "",
  );
  const selectedProvider = workspace.providers.find(
    (item) => item.id === provider,
  );
  const requiresUsageAcknowledgment = ["gemini", "fireworks", "sail"].includes(
    provider,
  );
  const [model, setModel] = useState(selectedProvider?.model ?? "");
  const [strategy, setStrategy] = useState<
    | "inventory_compact_document"
    | "compact_document"
    | "whole_document"
    | "focused_passes"
  >("inventory_compact_document");
  const [outputLimit, setOutputLimit] = useState(
    selectedProvider?.output_limit ?? 4096,
  );
  const [permission, setPermission] = useState(false);
  const [freeTierConfirmed, setFreeTierConfirmed] = useState(false);
  const [addingSpecification, setAddingSpecification] = useState(false);
  const { library, families } = useSpecificationLibrary(addingSpecification);
  const [uploadReceipt, setUploadReceipt] =
    useState<SpecificationUploadReceipt | null>(null);
  useEffect(() => {
    const receipt = location.state?.uploadReceipt as
      SpecificationUploadReceipt | undefined;
    if (!receipt || receipt.document_id !== documentId) return;
    setUploadReceipt(receipt);
    // Consume navigation context once. A later reload must not present an old
    // upload receipt as if it had just reopened an earlier analysis.
    navigate(`${location.pathname}${location.search}`, {
      replace: true,
      state: null,
    });
  }, [documentId, location, navigate]);
  const [batchOpen, setBatchOpen] = useState(false);
  const [documentActions, setDocumentActions] = useState<HTMLElement | null>(
    null,
  );
  const [reviewActions, setReviewActions] = useState<HTMLElement | null>(null);
  const [addTestRequest, setAddTestRequest] = useState<{
    documentId: string;
    nonce: number;
  } | null>(null);
  const addTestSequence = useRef(0);
  useEffect(() => {
    setReviewActions(null);
  }, [selectedId]);
  const [batchIds, setBatchIds] = useState<string[]>([]);
  const [batchNote, setBatchNote] = useState("");
  const [batchAck, setBatchAck] = useState(false);
  const [batchSaving, setBatchSaving] = useState(false);
  const reviewBusy = saving || batchSaving;
  const reviewSubmitting = useRef(false);
  const [batchError, setBatchError] = useState("");
  const [analysisOpen, setAnalysisOpen] = useState(!data?.run);
  useEffect(() => {
    if (compact || loading || !data || data.document_id !== documentId) return;
    const workbench = workbenchRef.current;
    if (!workbench) return;
    let frame = 0;
    const measure = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const top = Math.max(
          0,
          Math.ceil(workbench.getBoundingClientRect().top + window.scrollY),
        );
        setWorkbenchTop((current) => (current === top ? current : top));
      });
    };
    const observer = new ResizeObserver(measure);
    if (workbench.parentElement) observer.observe(workbench.parentElement);
    const main = document.getElementById("main");
    if (main) observer.observe(main);
    window.addEventListener("resize", measure);
    measure();
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [compact, loading, documentId, data?.run?.run_id, analysisOpen]);
  const requestedSourcePage = params.get("page");

  useEffect(() => {
    setDocumentActions(null);
  }, [documentId]);

  useEffect(() => {
    setBatchOpen(false);
    setReviewActions(null);
    setBatchIds([]);
    setBatchAck(false);
    setBatchNote("");
    setBatchError("");
  }, [documentId, data?.run?.run_id]);

  const load = useCallback(
    async (
      id: string,
      signal?: AbortSignal,
      preferredRequirementId?: string | null,
    ) => {
      const sequence = ++sourceReadSequence.current;
      setSourceSyncDocument("");
      const isCurrent = () =>
        !signal?.aborted &&
        analysisMounted.current &&
        sourceReadSequence.current === sequence &&
        activeDocumentRef.current === id;
      if (!id) {
        setData(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      setError("");
      try {
        const next = await request<SpecificationData>(
          `/api/specifications/${encodeURIComponent(id)}`,
          { signal },
        );
        if (isCurrent()) {
          if (documentNavigationIntent.current === id)
            documentNavigationIntent.current = null;
          // Choose a useful initial view for a newly opened document. After
          // this point an explicit Pending filter remains Pending, including
          // when its last item is confirmed or the queue is empty.
          if (dataRef.current?.document_id !== id)
            setFilter(
              preferredRequirementId ||
                !next.run?.extraction.requirements.some(
                  (item) => statusOf(next, item.id) === "needs_attention",
                )
                ? "all"
                : "pending",
            );
          setData(next);
          setPage(1);
          setAnalysisError("");
          setSelectedId((current) => {
            const ids = next.run?.extraction.requirements ?? [];
            const preferred = ids.find(
              (item) => item.id === preferredRequirementId,
            )?.id;
            const existing =
              dataRef.current?.document_id === id
                ? ids.find((item) => item.id === current)?.id
                : undefined;
            return (
              preferred ??
              existing ??
              ids.find((item) => statusOf(next, item.id) === "needs_attention")
                ?.id ??
              ids[0]?.id ??
              ""
            );
          });
        }
      } catch (reason) {
        if (isCurrent()) setError(errorText(reason));
      } finally {
        if (isCurrent()) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(
      documentId,
      controller.signal,
      requestedId === documentId ? params.get("requirement") : null,
    );
    return () => controller.abort();
    // Fetch by document; requirement-query changes update selection below.
  }, [documentId, load]);
  useEffect(() => {
    const controller = new AbortController();
    const completed = (event: Event) => {
      if (
        (event as CustomEvent<{ documentId: string }>).detail?.documentId !==
        documentId
      )
        return;
      // This page already owns the original POST and applies its returned data.
      // Reattached operations after navigation/reload still need a fresh GET.
      if (
        analysisSubmitting.current &&
        ownedAnalysisDocument.current === documentId
      )
        return;
      const sequence = ++sourceReadSequence.current;
      const isCurrent = () =>
        !controller.signal.aborted &&
        analysisMounted.current &&
        activeDocumentRef.current === documentId &&
        sourceReadSequence.current === sequence;
      setSourceSyncDocument(documentId);
      setError("");
      void request<SpecificationData>(`/api/specifications/${documentId}`, {
        signal: controller.signal,
      })
        .then((updated) => {
          if (!isCurrent()) return;
          if (
            updated.run?.run_id &&
            updated.run.run_id !== dataRef.current?.run?.run_id
          )
            setAnalysisError("");
          setData(updated);
          setSelectedId((current) =>
            updated.run?.extraction.requirements.some(
              (item) => item.id === current,
            )
              ? current
              : (updated.run?.extraction.requirements[0]?.id ?? ""),
          );
        })
        .catch((reason) => {
          if (isCurrent())
            setError(
              `Saved results could not be refreshed. ${errorText(reason)}`,
            );
        })
        .finally(() => {
          if (isCurrent()) {
            setSourceSyncDocument("");
            setLoading(false);
          }
        });
    };
    window.addEventListener("scione:inference-completed", completed);
    return () => {
      controller.abort();
      window.removeEventListener("scione:inference-completed", completed);
    };
  }, [documentId]);
  useEffect(() => {
    const current = new URLSearchParams(params);
    if (documentId && current.get("document") !== documentId)
      current.set("document", documentId);
    if (!documentId) current.delete("document");
    if (current.toString() !== params.toString())
      setParams(current, { replace: true });
  }, [documentId, params, setParams]);
  useEffect(() => {
    const requirementId = params.get("requirement");
    if (requirementId === lastRequirementParam.current) return;
    lastRequirementParam.current = requirementId;
    if (data?.document_id !== documentId) return;
    const target = data.run?.extraction.requirements.find(
      (item) => item.id === requirementId,
    );
    if (!target) {
      setSelectedId("");
      setNote("");
      return;
    }
    setSelectedId(target.id);
    setFilter("all");
    setNote(data.review?.decisions[target.id]?.note ?? "");
    const evidence = target.evidence.find(
      (item) => item.page >= 1 && item.page <= data.document.page_count,
    );
    const sourcePage = Number(params.get("page"));
    if (
      Number.isInteger(sourcePage) &&
      sourcePage >= 1 &&
      sourcePage <= data.document.page_count
    )
      setPage(sourcePage);
    else if (evidence) setPage(evidence.page);
    // Apply requirement-query navigation within the loaded run.
  }, [params, data, documentId]);
  useEffect(() => {
    const option = workspace.providers.find((item) => item.id === provider);
    setModel(option?.model ?? "");
    setOutputLimit(Math.max(512, option?.output_limit ?? 4096));
    setPermission(false);
    setFreeTierConfirmed(false);
    // Provider changes reset consent; workspace refreshes keep the user's draft intact.
  }, [provider]);
  useEffect(() => {
    if (data?.document_id === documentId) setAnalysisOpen(!data.run);
  }, [data?.document_id, data?.run?.run_id, documentId]);

  const requirements = data?.run?.extraction.requirements ?? [];
  const displayTestName = (item: Requirement) =>
    item.original_test_name.length > 60 && !item.id.startsWith("req_human_")
      ? data?.normalized_requirements?.[item.id]?.display_test_name ||
        item.original_test_name
      : item.original_test_name;
  const selected: Requirement | undefined = requirements.find(
    (item) =>
      item.id === selectedId &&
      (filter === "all" || statusOf(data!, item.id) === "needs_attention"),
  );
  useEffect(() => {
    setSourceField(null);
    setSourceClaimId(null);
    setSourceLocateRequest(undefined);
  }, [
    documentId,
    selectedId,
    data?.run?.run_id,
    data?.facts_version,
    requestedSourcePage,
  ]);
  useEffect(() => {
    if (data?.run && selectedId)
      setSourceLocateRequest(++sourceLocateSequence.current);
  }, [documentId, selectedId, data?.run?.run_id, requestedSourcePage]);
  useEffect(() => {
    setNote(data?.review?.decisions[selectedId]?.note ?? "");
    const evidence = selected?.evidence.find(
      (item) => item.page >= 1 && item.page <= (data?.document.page_count ?? 1),
    );
    const sourcePage =
      params.get("requirement") === selectedId
        ? Number(requestedSourcePage)
        : 0;
    setPage(
      Number.isInteger(sourcePage) &&
        sourcePage >= 1 &&
        sourcePage <= (data?.document.page_count ?? 0)
        ? sourcePage
        : (evidence?.page ?? 1),
    );
    // Selection changes initialize the note and citation page; refreshes keep the draft.
  }, [documentId, selectedId, data?.run?.run_id, requestedSourcePage]);
  const actionableIds = useMemo(
    () =>
      requirements
        .filter((item) => statusOf(data!, item.id) === "needs_attention")
        .map((item) => item.id),
    [data, requirements],
  );
  const displayed =
    filter === "pending"
      ? requirements.filter((item) => actionableIds.includes(item.id))
      : requirements;
  useEffect(() => {
    // Router navigation can commit after a synchronous selection reset. The
    // outgoing document must not write its old ID back over that navigation.
    if (
      documentNavigationIntent.current &&
      documentNavigationIntent.current !== documentId
    )
      return;
    if (!data?.run || data.document_id !== documentId) return;
    if (displayed.some((item) => item.id === selectedId)) return;
    const next = displayed[0]?.id ?? "";
    if (next === selectedId) return;
    setSelectedId(next);
    lastRequirementParam.current = next || null;
    setParams(
      next
        ? { document: documentId, requirement: next }
        : { document: documentId },
      { replace: true },
    );
    setNote(data.review?.decisions[next]?.note ?? "");
  }, [data, displayed, documentId, selectedId, setParams]);
  const state = selected && data ? statusOf(data, selected.id) : "";
  const canReviewSelected =
    state === "needs_attention" ||
    (filter === "all" &&
      (state === "ready" || state === "confirmed" || state === "excluded"));
  const currentPage = Math.max(
    1,
    Math.min(data?.document.page_count ?? 1, page),
  );
  const currentPreviewKey = previewIdentity(
    documentId,
    data,
    selected?.id ?? "",
    currentPage,
    sourceField,
    sourceClaimId,
  );
  const activePreviewKey = useRef(currentPreviewKey);
  activePreviewKey.current = currentPreviewKey;

  useEffect(() => {
    if (!documentId || !data || data.document_id !== documentId) {
      setPageImage("");
      setPageImageKey("");
      return;
    }
    const controller = new AbortController();
    let objectUrl = "";
    let responseFocus: number | null = null;
    let responseScope = "none";
    const requestedPreviewKey = currentPreviewKey;
    const query = new URLSearchParams();
    if (selected && data.run) query.set("requirement_id", selected.id);
    if (data.run) query.set("run_id", data.run.run_id);
    if (sourceField) query.set("field", sourceField);
    if (sourceClaimId) query.set("claim_id", sourceClaimId);
    setPageLoading(true);
    setPageError("");
    setHighlightFocus(null);
    apiFetch(
      `/api/specifications/${encodeURIComponent(documentId)}/pages/${currentPage}?${query}`,
      { signal: controller.signal },
    )
      .then(async (response) => {
        if (!response.ok) {
          let message = "Unable to render this PDF page.";
          try {
            const body = await response.json();
            if (typeof body.detail === "string") message = body.detail;
          } catch {}
          throw new Error(message);
        }
        responseScope = response.headers.get("X-Highlight-Scope") ?? "item";
        const focus = response.headers.get("X-Highlight-Focus");
        const normalized = focus === null ? Number.NaN : Number(focus);
        responseFocus =
          Number.isFinite(normalized) && normalized >= 0 && normalized <= 1
            ? normalized
            : null;
        return response.blob();
      })
      .then((blob) => {
        if (
          controller.signal.aborted ||
          activePreviewKey.current !== requestedPreviewKey
        )
          return;
        objectUrl = URL.createObjectURL(blob);
        setHighlightScope(responseScope);
        setHighlightFocus(responseFocus);
        if (responseFocus === null) setSourceLocateRequest(undefined);
        setPageImageKey(requestedPreviewKey);
        setPageImage(objectUrl);
      })
      .catch((reason) => {
        if (
          !controller.signal.aborted &&
          activePreviewKey.current === requestedPreviewKey
        ) {
          setPageImage("");
          setPageImageKey("");
          setSourceLocateRequest(undefined);
          setPageError(errorText(reason));
        }
      })
      .finally(() => {
        if (
          !controller.signal.aborted &&
          activePreviewKey.current === requestedPreviewKey
        )
          setPageLoading(false);
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // Source runs are immutable. Saving review decisions does not change the
    // highlighted source image and must not reload it or shift nearby actions.
  }, [
    currentPage,
    data?.document_id,
    data?.run?.run_id,
    documentId,
    selected?.id,
    sourceField,
    sourceClaimId,
    currentPreviewKey,
  ]);

  const selectRequirement = (id: string) => {
    setSelectedId(id);
    lastRequirementParam.current = id;
    setParams({ document: documentId, requirement: id });
    const item = requirements.find((requirement) => requirement.id === id);
    const first = item?.evidence.find(
      (evidence) =>
        evidence.page >= 1 && evidence.page <= (data?.document.page_count ?? 1),
    );
    if (first) setPage(first.page);
    setNote(data?.review?.decisions[id]?.note ?? "");
  };
  const selectedSourceIndex = requirements.findIndex(
    (item) => item.id === selected?.id,
  );
  const previousPendingId =
    selectedSourceIndex > 0
      ? requirements
          .slice(0, selectedSourceIndex)
          .reverse()
          .find((item) => actionableIds.includes(item.id))?.id
      : undefined;
  const nextPendingId = requirements
    .slice(selectedSourceIndex + 1)
    .find((item) => actionableIds.includes(item.id))?.id;
  const navigatePending = (id?: string) => {
    if (!id || reviewBusy || data?.document_id !== documentId) return;
    setFilter("pending");
    selectRequirement(id);
  };
  const advance = (
    nextData: SpecificationData,
    actedIds: string[],
    current: string,
  ) => {
    const ids =
      nextData.run?.extraction.requirements.map((item) => item.id) ?? [];
    const start = ids.indexOf(current);
    return (
      [...ids.slice(start + 1), ...ids.slice(0, Math.max(start, 0))].find(
        (id) =>
          !actedIds.includes(id) &&
          statusOf(nextData, id) === "needs_attention",
      ) ?? ""
    );
  };
  const review = async (
    decision: Decision,
    ids: string[],
    selectedNote: string,
    acknowledged: boolean,
  ) => {
    if (reviewSubmitting.current) return false;
    const fromBatchReview = batchOpen;
    const showReviewError = fromBatchReview ? setBatchError : setError;
    if (
      !data?.run ||
      !data.review ||
      !ids.length ||
      data.document_id !== documentId
    )
      return;
    if (decision === "excluded" && !selectedNote.trim()) {
      showReviewError("Add a reason before excluding source records.");
      return;
    }
    if (ids.length > 1 && !acknowledged) {
      showReviewError(
        "Acknowledge that you checked every selected record against the PDF.",
      );
      return;
    }
    reviewSubmitting.current = true;
    setSaving(ids.length === 1);
    setBatchSaving(ids.length > 1);
    setError("");
    setBatchError("");
    const runId = data.run.run_id;
    const reviewVersion = data.review.version;
    const documentAtSubmit = documentId;
    try {
      const updated = await request<SpecificationData>(
        `/api/specifications/${encodeURIComponent(documentAtSubmit)}/review`,
        {
          method: "POST",
          body: JSON.stringify({
            run_id: runId,
            version: reviewVersion,
            facts_version: data.facts_version ?? 0,
            requirement_ids: ids,
            decision,
            note: selectedNote.trim(),
            acknowledged,
          }),
        },
      );
      if (activeDocumentRef.current !== documentId) return;
      acceptSavedData(updated);
      const next = advance(updated, ids, selectedId);
      if (ids.includes(selectedId)) {
        const nextId = next || selectedId;
        setSelectedId(nextId);
        lastRequirementParam.current = nextId;
        setParams({ document: documentAtSubmit, requirement: nextId });
        setNote(updated.review?.decisions[nextId]?.note ?? "");
        const evidencePage = updated.run?.extraction.requirements
          .find((item) => item.id === nextId)
          ?.evidence.find(
            (item) =>
              item.page >= 1 && item.page <= updated.document.page_count,
          )?.page;
        if (evidencePage) setPage(evidencePage);
      }
      setBatchIds([]);
      setBatchAck(false);
      setBatchNote("");
      onRefresh();
      return true;
    } catch (reason) {
      const message =
        reason instanceof ApiError && reason.status === 409
          ? `${reason.message} Your draft is still here. Reload saved review only after deciding whether to keep it.`
          : errorText(reason);
      if (activeDocumentRef.current === documentAtSubmit)
        showReviewError(message);
      return false;
    } finally {
      reviewSubmitting.current = false;
      setSaving(false);
      setBatchSaving(false);
    }
  };

  const analyze = async () => {
    if (
      analysisSubmitting.current ||
      analyzing ||
      (canDevelop && !permission) ||
      (canDevelop && requiresUsageAcknowledgment && !freeTierConfirmed) ||
      !model.trim() ||
      !data ||
      data.document_id !== documentId
    )
      return;
    const documentAtSubmit = documentId;
    setUploadReceipt(null);
    analysisSubmitting.current = true;
    ownedAnalysisDocument.current = documentAtSubmit;
    const analysisStartedAt = performance.now();
    const analysisPages = data.document.page_count;
    const controller = new AbortController();
    analysisController.current = controller;
    setAnalysisDocumentId(documentAtSubmit);
    setAnalyzing(true);
    setAnalysisDocumentName(data.original_name);
    setAnalysisError("");
    try {
      if (activeOperations.some((item) => item.observation_state === "stale")) {
        const confirmed = await refreshActivity();
        if (confirmed === null)
          throw new Error(
            "The connection is unavailable and completion is unknown. No new analysis was started. Check the analysis status before trying again.",
          );
        if (confirmed.length)
          throw new ApiError(
            "An analysis is already running for your lab. Wait for it to finish before starting another analysis.",
            409,
          );
      }
      const focusedPasses = Math.ceil(data.document.page_count / 3);
      if (strategy === "focused_passes" && focusedPasses > 8) {
        setAnalysisError(
          `Focused passes would make ${focusedPasses} provider requests. This mode is limited to 8 passes for this document.`,
        );
        setAnalyzing(false);
        return;
      }
      const updated = await requestInference<SpecificationData>(
        `/api/specifications/${encodeURIComponent(documentAtSubmit)}/analysis`,
        {
          method: "POST",
          signal: controller.signal,
          body: JSON.stringify({
            provider,
            model: model.trim(),
            strategy,
            output_limit: outputLimit,
            permission: canDevelop ? permission : true,
            billing_acknowledged:
              canDevelop && requiresUsageAcknowledgment
                ? freeTierConfirmed
                : true,
          }),
        },
      );
      if (!analysisMounted.current || controller.signal.aborted) return;
      recordInferenceDuration(
        "analysis",
        (performance.now() - analysisStartedAt) / 1000,
        analysisPages,
      );
      if (activeDocumentRef.current === documentAtSubmit) {
        setAnalysisError("");
        const nextRequirement =
          updated.run?.extraction.requirements.find(
            (item) => statusOf(updated, item.id) === "needs_attention",
          )?.id ??
          updated.run?.extraction.requirements[0]?.id ??
          "";
        acceptSavedData(updated);
        setSelectedId(nextRequirement);
        lastRequirementParam.current = nextRequirement || null;
        setParams(
          nextRequirement
            ? { document: documentAtSubmit, requirement: nextRequirement }
            : { document: documentAtSubmit },
        );
        setAnalysisOpen(false);
      }
      onRefresh();
    } catch (reason) {
      if (!analysisMounted.current || controller.signal.aborted) return;
      const message = errorText(reason);
      if (activeDocumentRef.current === documentAtSubmit) {
        setAnalysisError(
          `${message} Refreshing saved data while keeping the previous result visible.`,
        );
        const sequence = ++sourceReadSequence.current;
        try {
          const latest = await requestOperation<SpecificationData>(
            `/api/specifications/${encodeURIComponent(documentAtSubmit)}`,
            controller.signal,
          );
          if (
            analysisMounted.current &&
            sourceReadSequence.current === sequence &&
            activeDocumentRef.current === documentAtSubmit
          )
            acceptSavedData(latest, false);
        } catch (refreshReason) {
          if (
            analysisMounted.current &&
            !controller.signal.aborted &&
            sourceReadSequence.current === sequence &&
            activeDocumentRef.current === documentAtSubmit
          )
            setAnalysisError(
              `${message} Saved data refresh also failed: ${errorText(refreshReason)}`,
            );
        }
      }
    } finally {
      analysisSubmitting.current = false;
      ownedAnalysisDocument.current = "";
      if (analysisController.current === controller)
        analysisController.current = null;
      if (analysisMounted.current) {
        setAnalyzing(false);
        setPermission(false);
        setFreeTierConfirmed(false);
      }
    }
  };

  const pdfUrl = documentId
    ? `/api/specifications/${encodeURIComponent(documentId)}/pdf`
    : "";
  const sourceNavigation = (
    <Stack direction="row" alignItems="center" spacing={0.5}>
      <IconButton
        size="small"
        aria-label="Previous page"
        disabled={currentPage <= 1}
        onClick={() => {
          setSourceLocateRequest(undefined);
          setPage(currentPage - 1);
        }}
      >
        <ChevronLeftIcon />
      </IconButton>
      <TextField
        size="small"
        type="number"
        label={`Page of ${data?.document.page_count ?? 1}`}
        value={currentPage}
        onChange={(event) => {
          setSourceLocateRequest(undefined);
          setPage(
            Math.max(
              1,
              Math.min(
                data?.document.page_count ?? 1,
                Number(event.target.value) || 1,
              ),
            ),
          );
        }}
        sx={{ width: 92 }}
        inputProps={{ min: 1, max: data?.document.page_count ?? 1 }}
      />
      <IconButton
        size="small"
        aria-label="Next page"
        disabled={currentPage >= (data?.document.page_count ?? 1)}
        onClick={() => {
          setSourceLocateRequest(undefined);
          setPage(currentPage + 1);
        }}
      >
        <ChevronRightIcon />
      </IconButton>
      {selected && (
        <Button
          size="small"
          onClick={() => {
            const linkedPage = Number(requestedSourcePage);
            if (
              params.get("requirement") === selected.id &&
              Number.isInteger(linkedPage) &&
              linkedPage >= 1 &&
              linkedPage <= (data?.document.page_count ?? 1) &&
              selected.evidence.some((item) => item.page === linkedPage)
            ) {
              locateSource(sourceField, linkedPage, sourceClaimId ?? undefined);
              return;
            }
            const found = selected.evidence.find(
              (item) =>
                item.page >= 1 && item.page <= (data?.document.page_count ?? 1),
            );
            if (found)
              locateSource(sourceField, found.page, sourceClaimId ?? undefined);
          }}
        >
          Relocate
        </Button>
      )}
    </Stack>
  );
  const sourcePanel = (
    <Paper
      sx={{
        ...panelSx,
        p: { xs: 1.25, md: 1.5 },
        minWidth: 0,
        height: "100%",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <PdfPageViewer
        title="Source document"
        imageUrl={pageImage}
        alt={`PDF page ${currentPage}${selected ? ", selected evidence highlighted when located" : ""}`}
        loading={pageLoading}
        error={pageError}
        documentUrl={pdfUrl}
        navigation={sourceNavigation}
        height={compact ? "72vh" : "100%"}
        focusY={highlightFocus}
        compactControls
        focusRequest={
          pageImageKey === currentPreviewKey ? sourceLocateRequest : undefined
        }
      />
      {selected && (
        <Typography
          variant="caption"
          color="text.secondary"
          display="block"
          sx={{ mt: 1 }}
        >
          {pageLoading
            ? "Locating the source…"
            : highlightScope === "none"
              ? "Passage not located on this page. Select its source icon or open the original PDF."
              : highlightScope === "parameter"
                ? "Highlighted: the selected parameter’s source."
                : sourceField && highlightScope === "field"
                  ? "Highlighted: the selected field’s source."
                  : sourceField
                    ? "Showing the test’s quoted source; an exact field location is unavailable."
                    : "Yellow highlights show the selected test’s quoted source where located."}
        </Typography>
      )}
    </Paper>
  );

  const locateSource = (
    field: SourceField | null,
    sourcePage: number,
    claimId?: string,
  ) => {
    const targetKey = previewIdentity(
      documentId,
      data,
      selected?.id ?? "",
      sourcePage,
      field,
      claimId,
    );
    const knownNoFocus =
      targetKey === pageImageKey && !pageLoading && highlightFocus === null;
    if (field !== sourceField || sourcePage !== currentPage)
      setHighlightFocus(null);
    setSourceField(field);
    setSourceClaimId(claimId ?? null);
    setPage(sourcePage);
    setSourceLocateRequest(
      knownNoFocus ? undefined : ++sourceLocateSequence.current,
    );
    if (compact) {
      setSourceOpen(true);
      window.requestAnimationFrame(() =>
        sourcePreviewRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        }),
      );
    }
  };
  const blankRequirement: Requirement = {
    id: "req_manual_draft",
    original_test_name: "",
    requested_methods: [],
    conditions: [],
    acceptance_criteria: [],
    applicability: [],
    special_instructions: [],
    atomic_claims: [],
    evidence: [{ page: currentPage, quote: "" }],
  };
  const onAdded = (updated: SpecificationData) => {
    if (
      activeDocumentRef.current !== documentId ||
      updated.document_id !== documentId
    )
      return;
    const added = updated.run?.extraction.requirements.find(
      (item) => !requirements.some((existing) => existing.id === item.id),
    );
    acceptSavedData(updated);
    setFilter("all");
    if (added) {
      setSelectedId(added.id);
      lastRequirementParam.current = added.id;
      setParams({ document: documentId, requirement: added.id });
    }
    onRefresh();
  };
  const reviewReasons = selected
    ? (data?.assessments[selected.id]?.reasons ?? [])
    : [];
  const sourceNotices = selected
    ? (data?.assessments[selected.id]?.notices ?? [])
    : [];
  const identitySource = (field: "name" | "method") => {
    if (!selected) return null;
    const exact = selected.evidence.find((evidence) =>
      field === "method"
        ? selected.requested_methods.some((method) =>
            evidence.quote.includes(method.code),
          )
        : evidence.quote.includes(selected.original_test_name),
    );
    const page = exact?.page ?? selected.evidence[0]?.page;
    return page ? (
      <SourcePageReference
        compact
        page={page}
        label={`View ${field} source on page ${page}`}
        onClick={() => locateSource(field, page)}
      />
    ) : null;
  };
  const selectedStatusChip =
    selected && states[state] ? (
      <Chip
        size="small"
        label={
          state === "ready" && selected.id.startsWith("req_human_")
            ? "Added by you"
            : states[state].label
        }
        sx={{
          height: 22,
          fontSize: 11,
          fontWeight: 650,
          bgcolor:
            states[state].color === "warning"
              ? "#fff0d6"
              : states[state].color === "success"
                ? "#e7f3ec"
                : "#eef1f5",
          color:
            states[state].color === "warning"
              ? "#80510c"
              : states[state].color === "success"
                ? "#205d45"
                : "text.secondary",
        }}
      />
    ) : null;
  const detail = selected ? (
    <Stack spacing={0.5}>
      <ExtractionEvidence
        key={`${documentId}-${selected.id}`}
        requirement={selected}
        claims={data?.normalized_requirements?.[selected.id]?.claims}
        notices={sourceNotices}
        reviewReasons={state === "needs_attention" ? reviewReasons : []}
        note={note}
        onNote={setNote}
        onSource={locateSource}
      />
      <ExtractionReviewTable
        requirement={selected}
        claims={data?.normalized_requirements?.[selected.id]?.claims}
        sourceClaimId={sourceClaimId}
        onSource={locateSource}
      />
    </Stack>
  ) : (
    <Box sx={{ py: 5, textAlign: "center" }}>
      {filter === "pending" && requirements.length > 0 ? (
        <>
          <CheckRoundedIcon
            sx={{ color: "success.main", fontSize: 32, mb: 1 }}
          />
          <Typography fontWeight={700}>No tests need your review</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
            You can still inspect all extracted tests or continue to the report.
          </Typography>
          <Button onClick={() => setFilter("all")} sx={{ mt: 1 }}>
            View all tests
          </Button>
        </>
      ) : (
        <Typography color="text.secondary">
          Select a test to see what was extracted.
        </Typography>
      )}
    </Box>
  );

  const documentControls = docs.length > 0 && (
    <Stack
      direction={{ xs: "column", md: "row" }}
      spacing={1.5}
      alignItems={{ md: "center" }}
    >
      <Autocomplete<DocumentSummary, false, boolean, false>
        size="small"
        disableClearable
        options={docs}
        value={docs.find((doc) => doc.document_id === documentId) ?? null}
        getOptionKey={(doc) => doc.document_id}
        getOptionLabel={(doc) => doc.original_name}
        isOptionEqualToValue={(option, value) =>
          option.document_id === value.document_id
        }
        onChange={(_, document) => {
          if (!document || document.document_id === documentId) return;
          documentNavigationIntent.current = document.document_id;
          setParams({ document: document.document_id });
          setSelectedId("");
          setError("");
        }}
        noOptionsText="No saved PDF matches this search."
        sx={{ minWidth: { xs: "100%", md: 250 }, bgcolor: "#fff" }}
        renderInput={(input) => (
          <TextField
            {...input}
            label="Saved specification"
            placeholder="Search saved PDFs"
          />
        )}
      />
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
        <Button
          variant="outlined"
          startIcon={<UploadFileOutlinedIcon />}
          onClick={() => setAddingSpecification(true)}
        >
          Add PDF
        </Button>
        {data?.run && data.document_id === documentId && (
          <Button
            variant="contained"
            endIcon={<ArrowForwardIcon />}
            disabled={saving || batchSaving}
            onClick={() =>
              navigate(`/reports?document=${encodeURIComponent(documentId)}`, {
                state: {
                  generateReportFor: documentId,
                  generationIntentId: crypto.randomUUID(),
                },
              })
            }
            sx={{ bgcolor: blue, whiteSpace: "nowrap" }}
          >
            Generate report
          </Button>
        )}
        <Tooltip title="Document actions">
          <IconButton
            size="small"
            aria-label="Document actions"
            disabled={data?.document_id !== documentId}
            onClick={(event) => setDocumentActions(event.currentTarget)}
          >
            <MoreHorizRoundedIcon />
          </IconButton>
        </Tooltip>
      </Stack>
    </Stack>
  );

  return (
    <Box
      sx={{
        minHeight: "100%",
        bgcolor: pageBg,
        p: { xs: 1.5, sm: 1.5, lg: 2 },
        color: "#17243b",
      }}
    >
      <Stack spacing={1} sx={{ maxWidth: 1800, mx: "auto" }}>
        <Stack
          direction={{ xs: "column", lg: "row" }}
          alignItems={{ lg: "center" }}
          justifyContent="space-between"
          spacing={1.5}
        >
          <Stack direction="row" alignItems="center" gap={1.5} flexWrap="wrap">
            <Typography
              variant="h5"
              fontWeight={750}
              sx={{ letterSpacing: "-.025em" }}
            >
              PDF review
            </Typography>
            {!loading &&
              data?.document_id === documentId &&
              data.document_notes_review && (
                <DocumentNotes
                  key={`document-notes-${documentId}`}
                  documentId={documentId}
                  review={data.document_notes_review}
                  presentation="dialog"
                  onUpdated={(notes) =>
                    setData((saved) =>
                      saved?.document_id === documentId
                        ? { ...saved, document_notes_review: notes }
                        : saved,
                    )
                  }
                />
              )}
          </Stack>
          {documentControls}
        </Stack>

        {addingSpecification && (
          <SpecificationDetailsDialog
            families={families}
            familiesReady={Boolean(library.data)}
            familiesError={library.error}
            onRetryFamilies={library.refresh}
            onClose={() => setAddingSpecification(false)}
            onRefresh={onRefresh}
            onSaved={(id, receipt) => {
              setAddingSpecification(false);
              setUploadReceipt(receipt);
              lastRequirementParam.current = null;
              documentNavigationIntent.current = id === documentId ? null : id;
              setParams({ document: id });
            }}
          />
        )}
        {uploadReceipt?.document_id === documentId && uploadReceipt.reused && (
          <Alert severity="info" sx={{ py: 0 }}>
            {uploadReceipt.has_saved_analysis
              ? "Opened saved analysis for this file in your lab. No new analysis started."
              : "Opened the saved file in your lab. No analysis started."}
            {uploadReceipt.original_name && (
              <> Saved as {uploadReceipt.original_name}.</>
            )}
            {uploadReceipt.restored && (
              <> Restored to your specification library.</>
            )}
          </Alert>
        )}

        {!docs.length && (
          <Paper sx={{ ...panelSx, p: { xs: 2, sm: 4 }, textAlign: "center" }}>
            <UploadFileOutlinedIcon sx={{ fontSize: 40, color: blue, mb: 1 }} />
            <Typography variant="h6" fontWeight={700}>
              Save a specification PDF
            </Typography>
            <Typography color="text.secondary" sx={{ mb: 2 }}>
              Add a PDF, then extract and review its test requirements.
            </Typography>
            <Stack
              direction={{ xs: "column", sm: "row" }}
              spacing={1.25}
              justifyContent="center"
            >
              <Button
                variant="contained"
                startIcon={<UploadFileOutlinedIcon />}
                onClick={() => setAddingSpecification(true)}
              >
                Add PDF
              </Button>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ alignSelf: "center" }}
              >
                Scanned PDFs: OCR coming soon.
              </Typography>
            </Stack>
            <Typography
              variant="caption"
              color="text.secondary"
              display="block"
              sx={{ mt: 2 }}
            >
              Text PDFs · up to 25 MB / 200 pages
            </Typography>
          </Paper>
        )}

        {error && (
          <Alert severity="error" onClose={() => setError("")}>
            {error}
          </Alert>
        )}
        {loading && (
          <Paper
            sx={{ ...panelSx, p: 5, display: "grid", placeItems: "center" }}
          >
            <CircularProgress />
          </Paper>
        )}
        {!loading && data && data.document_id === documentId && (
          <>
            {data.document.warnings.map((warning, index) => (
              <Alert severity="warning" key={index}>
                {canDevelop
                  ? warning
                  : /multimodal ingestion|text is sparse/i.test(warning)
                    ? "Some text may not be readable. Check the PDF before confirming its requirements."
                    : warning.replace(
                        "No text was extracted from pages:",
                        "No readable text on pages:",
                      )}
              </Alert>
            ))}
            {canDevelop ? (
              <Box hidden={Boolean(data.run) && !analysisOpen}>
                <Accordion
                  expanded={analysisOpen}
                  onChange={(_, expanded) => setAnalysisOpen(expanded)}
                  disableGutters
                  sx={{
                    ...panelSx,
                    borderRadius: "12px !important",
                    "&:before": { display: "none" },
                  }}
                >
                  <AccordionSummary
                    expandIcon={<ExpandMoreIcon />}
                    sx={{ px: 2 }}
                  >
                    <Box>
                      <Typography variant="subtitle1" fontWeight={700}>
                        {data.run
                          ? "Analysis settings"
                          : "Analyze this specification"}
                      </Typography>
                      {analysisOpen && (
                        <Typography variant="body2" color="text.secondary">
                          Previous extracted content stays available if a new
                          request fails.
                        </Typography>
                      )}
                    </Box>
                  </AccordionSummary>
                  <AccordionDetails sx={{ pt: 0 }}>
                    {data.run?.provider === "manual_reference" && (
                      <Alert severity="info" sx={{ mb: 1.5, py: 0 }}>
                        Manually prepared example requirements. Analyze the PDF
                        to evaluate a model.
                      </Alert>
                    )}
                    <Box
                      sx={{
                        display: "grid",
                        gridTemplateColumns: {
                          xs: "1fr",
                          lg: "minmax(0,1fr) minmax(280px, auto)",
                        },
                        gap: 2,
                        alignItems: "start",
                      }}
                    >
                      <Box>
                        <Stack
                          direction={{ xs: "column", sm: "row" }}
                          spacing={1.25}
                          sx={{ mt: 1.5 }}
                        >
                          <FormControl
                            size="small"
                            sx={{ minWidth: 160 }}
                            disabled={analyzing}
                          >
                            <InputLabel id="provider-label">
                              Provider
                            </InputLabel>
                            <Select
                              labelId="provider-label"
                              label="Provider"
                              value={provider}
                              onChange={(event) =>
                                setProvider(event.target.value)
                              }
                            >
                              {workspace.providers.map((item) => (
                                <MenuItem
                                  key={item.id}
                                  value={item.id}
                                  disabled={!item.available}
                                >
                                  {item.label}
                                  {!item.available ? " · unavailable" : ""}
                                </MenuItem>
                              ))}
                            </Select>
                          </FormControl>
                          <FormControl
                            size="small"
                            sx={{ minWidth: 200, flex: 1 }}
                            disabled={analyzing}
                          >
                            <InputLabel id="strategy-label">
                              Reading mode
                            </InputLabel>
                            <Select
                              labelId="strategy-label"
                              label="Reading mode"
                              value={strategy}
                              onChange={(event) => {
                                setStrategy(
                                  event.target.value as typeof strategy,
                                );
                                setPermission(false);
                                setFreeTierConfirmed(false);
                              }}
                            >
                              <MenuItem value="inventory_compact_document">
                                Inventory + extraction · two requests
                              </MenuItem>
                              <MenuItem value="compact_document">
                                Compact · complete document
                              </MenuItem>
                              <MenuItem value="whole_document">
                                Detailed · one request
                              </MenuItem>
                              <MenuItem value="focused_passes">
                                Focused coverage passes
                              </MenuItem>
                            </Select>
                          </FormControl>
                        </Stack>
                        <Accordion
                          disableGutters
                          elevation={0}
                          sx={{
                            mt: 0.5,
                            bgcolor: "transparent",
                            "&:before": { display: "none" },
                          }}
                        >
                          <AccordionSummary
                            expandIcon={<ExpandMoreIcon />}
                            sx={{ px: 0, minHeight: 40 }}
                          >
                            <Typography variant="body2" color="primary">
                              Advanced model settings
                            </Typography>
                          </AccordionSummary>
                          <AccordionDetails sx={{ px: 0 }}>
                            <Stack
                              direction={{ xs: "column", sm: "row" }}
                              spacing={1.25}
                            >
                              <TextField
                                size="small"
                                label="Model"
                                value={model}
                                disabled={analyzing}
                                onChange={(event) => {
                                  setModel(event.target.value);
                                  setPermission(false);
                                  setFreeTierConfirmed(false);
                                }}
                                fullWidth
                              />
                              <TextField
                                size="small"
                                type="number"
                                label="Max output tokens per request"
                                value={outputLimit}
                                disabled={analyzing}
                                onChange={(event) => {
                                  setOutputLimit(
                                    Math.max(
                                      512,
                                      Number(event.target.value) || 512,
                                    ),
                                  );
                                  setPermission(false);
                                  setFreeTierConfirmed(false);
                                }}
                                sx={{ width: { sm: 240 } }}
                                inputProps={{ min: 512, step: 128 }}
                              />
                            </Stack>
                          </AccordionDetails>
                        </Accordion>
                      </Box>
                      <Stack spacing={0.25} sx={{ minWidth: { lg: 300 } }}>
                        <FormControlLabel
                          control={
                            <Checkbox
                              checked={permission}
                              disabled={analyzing}
                              onChange={(event) =>
                                setPermission(event.target.checked)
                              }
                            />
                          }
                          label={
                            <Typography variant="body2">
                              I have permission to send this document to{" "}
                              {selectedProvider?.label ??
                                "the selected provider"}
                            </Typography>
                          }
                        />
                        {requiresUsageAcknowledgment && (
                          <FormControlLabel
                            control={
                              <Checkbox
                                checked={freeTierConfirmed}
                                disabled={analyzing}
                                onChange={(event) =>
                                  setFreeTierConfirmed(event.target.checked)
                                }
                              />
                            }
                            label={
                              <Typography variant="body2">
                                {provider === "gemini"
                                  ? "I understand this uses my Google project's API quota and may incur charges"
                                  : `I understand this uses my ${selectedProvider?.label ?? "provider"} API quota or credits and may incur charges`}
                              </Typography>
                            }
                          />
                        )}
                        <Button
                          variant="contained"
                          onClick={() => void analyze()}
                          disabled={
                            analyzing ||
                            !permission ||
                            (requiresUsageAcknowledgment &&
                              !freeTierConfirmed) ||
                            !model.trim() ||
                            !selectedProvider?.available ||
                            (strategy === "focused_passes" &&
                              Math.ceil(data.document.page_count / 3) > 8)
                          }
                          sx={{
                            alignSelf: { lg: "flex-start" },
                            bgcolor: blue,
                          }}
                        >
                          {analyzing
                            ? "Analyzing…"
                            : data.run
                              ? "Analyze again"
                              : "Analyze PDF"}
                        </Button>
                      </Stack>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ gridColumn: "1/-1" }}
                      >
                        Analysis starts only when you press the button. Failed
                        requests are not retried automatically. You can browse
                        other pages while analysis continues. Closing the
                        browser does not cancel work already accepted by the
                        server.
                      </Typography>
                      {strategy === "focused_passes" && (
                        <Typography
                          variant="caption"
                          color={
                            Math.ceil(data.document.page_count / 3) > 8
                              ? "error.main"
                              : "text.secondary"
                          }
                          sx={{ gridColumn: "1/-1" }}
                        >
                          Focused passes would make{" "}
                          {Math.ceil(data.document.page_count / 3)} provider
                          requests (one for each 3-page focus). Each pass still
                          receives full document context; the limit is 8 passes
                          per analysis.
                        </Typography>
                      )}
                      {analysisError && (
                        <Alert severity="error" sx={{ gridColumn: "1/-1" }}>
                          {analysisError}
                        </Alert>
                      )}
                      {data.failure &&
                        (!data.run ||
                          Date.parse(data.failure.occurred_at) >
                            Date.parse(data.run.started_at)) && (
                          <Alert severity="warning" sx={{ gridColumn: "1/-1" }}>
                            The latest analysis attempt failed. Showing the
                            saved result from{" "}
                            {data.failure.previous_run_id
                              ? "the previous successful run"
                              : "before analysis"}
                            : {data.failure.message}
                          </Alert>
                        )}
                      {data.failure?.attempt_id && (
                        <Accordion
                          disableGutters
                          elevation={0}
                          sx={{
                            gridColumn: "1/-1",
                            bgcolor: "transparent",
                            "&:before": { display: "none" },
                          }}
                        >
                          <AccordionSummary
                            expandIcon={<ExpandMoreIcon />}
                            sx={{ px: 0 }}
                          >
                            <Typography
                              variant="caption"
                              color="text.secondary"
                            >
                              Developer details · failed analysis
                            </Typography>
                          </AccordionSummary>
                          <AccordionDetails sx={{ px: 0 }}>
                            <Button
                              size="small"
                              component="a"
                              href={`/api/specifications/${encodeURIComponent(documentId)}/analysis-failures/${encodeURIComponent(data.failure.attempt_id)}/artifacts`}
                              download
                            >
                              Download failed attempt
                            </Button>
                            <Typography
                              variant="caption"
                              display="block"
                              color="text.secondary"
                            >
                              Includes source prompts, original model output and
                              reported usage. Review before explicitly starting
                              another analysis.
                            </Typography>
                          </AccordionDetails>
                        </Accordion>
                      )}
                    </Box>
                  </AccordionDetails>
                </Accordion>
              </Box>
            ) : (
              <>
                {!data.run && (
                  <Paper variant="outlined" sx={{ ...panelSx, p: 2 }}>
                    <Stack
                      direction={{ xs: "column", sm: "row" }}
                      gap={2}
                      alignItems={{ sm: "center" }}
                      justifyContent="space-between"
                    >
                      <Box>
                        <Typography variant="subtitle1" fontWeight={700}>
                          {data.run
                            ? "Extracted requirements"
                            : "Analyze customer specification"}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          {data.run
                            ? "Review the extracted test items below, or run a fresh analysis."
                            : "Extract the test items, conditions and test specifications from this PDF."}
                        </Typography>
                      </Box>
                      <Button
                        variant="contained"
                        onClick={() => void analyze()}
                        disabled={
                          analyzing ||
                          !selectedProvider?.available ||
                          !model.trim()
                        }
                        sx={{ flexShrink: 0 }}
                      >
                        {analyzing
                          ? "Analyzing…"
                          : data.run
                            ? "Analyze again"
                            : "Analyze PDF"}
                      </Button>
                    </Stack>
                  </Paper>
                )}
                {!selectedProvider?.available && (
                  <Alert severity="info" sx={{ mt: 1.5 }}>
                    Document analysis is currently unavailable. Please contact
                    your administrator.
                  </Alert>
                )}
                {analysisError && (
                  <Alert severity="error" sx={{ mt: 1.5 }}>
                    {analysisError}
                  </Alert>
                )}
                {data.failure &&
                  (!data.run ||
                    Date.parse(data.failure.occurred_at) >
                      Date.parse(data.run.started_at)) && (
                    <Alert severity="error" sx={{ mt: 1.5 }}>
                      The latest analysis did not finish. Your saved document
                      and earlier results are available.
                    </Alert>
                  )}
              </>
            )}

            {operationStatus.data?.state === "completion_unknown" && (
              <Alert severity="warning" sx={{ mb: 2 }}>
                {operationStatus.data.notice}
              </Alert>
            )}
            {analyzing && (
              <InferenceProgress
                startedAt={analysisOperation?.started_at}
                progress={
                  sourceSyncDocument === documentId
                    ? null
                    : analysisOperation?.progress
                }
                title={
                  sourceSyncDocument === documentId
                    ? "Updating extracted requirements"
                    : "Document analysis in progress"
                }
                detail={
                  sourceSyncDocument === documentId
                    ? "Analysis has finished. Loading the saved results."
                    : `${data?.original_name || analysisDocumentName} · Reading test requirements and validating the extracted details.`
                }
                estimateKey="analysis"
                workUnits={data.document.page_count}
              />
            )}

            {!data.document_notes_review && (
              <SpecificationReviewSummary
                key={`summary-${documentId}`}
                documentNotes={data.document_review_issues}
                coverageIssues={data.run ? data.coverage_issues : []}
              />
            )}
            <Stack
              ref={workbenchRef}
              role="region"
              aria-label="Source review workbench"
              direction={compact ? "column" : "row"}
              spacing={2}
              alignItems="stretch"
              sx={{
                minWidth: 0,
                height: compact
                  ? "auto"
                  : `max(320px, calc(100dvh - ${workbenchTop + 12}px))`,
              }}
            >
              {!compact && (
                <Box sx={{ flex: "0 0 49%", minWidth: 0, minHeight: 0 }}>
                  {sourcePanel}
                </Box>
              )}
              {compact && (
                <Accordion
                  ref={sourcePreviewRef}
                  expanded={sourceOpen}
                  onChange={(_, expanded) => setSourceOpen(expanded)}
                  sx={{
                    ...panelSx,
                    scrollMarginTop: 70,
                    "&:before": { display: "none" },
                  }}
                >
                  <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                    <Typography fontWeight={700}>
                      Source PDF preview · page {currentPage}
                    </Typography>
                  </AccordionSummary>
                  <AccordionDetails sx={{ p: 1.5 }}>
                    {sourcePanel}
                  </AccordionDetails>
                </Accordion>
              )}
              <Paper
                component="section"
                aria-label="Extracted test review"
                sx={{
                  ...panelSx,
                  p: { xs: 1.25, sm: 1.75 },
                  width: compact ? "100%" : undefined,
                  flex: compact ? undefined : 1,
                  minWidth: 0,
                  display: "flex",
                  flexDirection: "column",
                  height: compact ? "auto" : "100%",
                  minHeight: 0,
                  overflow: "hidden",
                }}
              >
                {data.run ? (
                  <>
                    <Box
                      sx={{
                        display: "grid",
                        gridTemplateColumns: "minmax(0,1fr) auto",
                        alignItems: "center",
                        columnGap: 0.75,
                        rowGap: 0.35,
                      }}
                    >
                      <Typography
                        variant="subtitle1"
                        fontWeight={650}
                        lineHeight={1.35}
                      >
                        Test requirements
                      </Typography>
                      <Stack direction="row" gap={0.5} alignItems="center">
                        <Stack
                          role="group"
                          aria-label="Review filter"
                          direction="row"
                          sx={{
                            p: "2px",
                            bgcolor: "#f2f5f9",
                            border: "1px solid",
                            borderColor: "divider",
                            borderRadius: 1.5,
                            "& .MuiButton-root": {
                              minWidth: 44,
                              minHeight: 28,
                              px: 1,
                              py: 0.25,
                              fontSize: 12,
                              color: "text.secondary",
                            },
                            '& .MuiButton-root[aria-pressed="true"]': {
                              bgcolor: "#fff",
                              color: "primary.dark",
                              boxShadow: "0 1px 3px #152f511c",
                            },
                          }}
                        >
                          <Button
                            size="small"
                            aria-pressed={filter === "pending"}
                            disabled={reviewBusy}
                            onClick={() => setFilter("pending")}
                          >
                            Pending
                          </Button>
                          <Button
                            size="small"
                            aria-pressed={filter === "all"}
                            disabled={reviewBusy}
                            onClick={() => setFilter("all")}
                          >
                            All
                          </Button>
                        </Stack>
                        <Tooltip title="More review actions">
                          <IconButton
                            size="small"
                            aria-label="More review actions"
                            disabled={reviewBusy}
                            onClick={(event) =>
                              setReviewActions(event.currentTarget)
                            }
                          >
                            <MoreHorizRoundedIcon />
                          </IconButton>
                        </Tooltip>
                      </Stack>
                      <Stack
                        direction="row"
                        justifyContent="space-between"
                        alignItems="center"
                        useFlexGap
                        flexWrap="wrap"
                        gap={0.5}
                        sx={{ gridColumn: "1 / -1" }}
                      >
                        <Typography variant="caption" color="text.secondary">
                          {requirements.length}{" "}
                          {requirements.length === 1 ? "test" : "tests"} ·{" "}
                          {state === "needs_attention"
                            ? `Pending item ${actionableIds.indexOf(selectedId) + 1} of ${actionableIds.length}`
                            : `${actionableIds.length} ${actionableIds.length === 1 ? "needs" : "need"} your review`}
                        </Typography>
                        {selectedStatusChip}
                      </Stack>
                    </Box>
                    <Box
                      component="section"
                      aria-label="Test and method"
                      sx={{
                        mt: 1.25,
                        minWidth: 0,
                        pb: 0.75,
                        borderBottom: "1px solid",
                        borderColor: "divider",
                      }}
                    >
                      <Stack direction="row" alignItems="center" gap={0.5}>
                        <FormControl
                          fullWidth
                          size="small"
                          sx={{ minWidth: 0 }}
                        >
                          <Select
                            inputProps={{ "aria-label": "Selected test" }}
                            value={selected?.id ?? ""}
                            displayEmpty
                            renderValue={() =>
                              selected ? (
                                <Typography
                                  component="h2"
                                  variant="subtitle1"
                                  title={selected.original_test_name}
                                  sx={{
                                    fontSize: { xs: 15, md: 16 },
                                    lineHeight: 1.36,
                                    fontWeight: 650,
                                    letterSpacing: "-.015em",
                                    whiteSpace: "normal",
                                    overflowWrap: "anywhere",
                                    display: "-webkit-box",
                                    WebkitLineClamp: 2,
                                    WebkitBoxOrient: "vertical",
                                    overflow: "hidden",
                                  }}
                                >
                                  {displayTestName(selected)}
                                </Typography>
                              ) : (
                                "Select a test"
                              )
                            }
                            sx={{
                              bgcolor:
                                sourceField === "name"
                                  ? "#edf4ff"
                                  : "background.paper",
                              "& .MuiSelect-select": { py: 0.7, pl: 1.1 },
                            }}
                            onChange={(event) =>
                              selectRequirement(event.target.value)
                            }
                            disabled={!displayed.length || reviewBusy}
                          >
                            {displayed.map((item) => (
                              <MenuItem key={item.id} value={item.id}>
                                <Typography
                                  variant="body2"
                                  sx={{ whiteSpace: "normal" }}
                                >
                                  {displayTestName(item)}
                                </Typography>
                              </MenuItem>
                            ))}
                          </Select>
                        </FormControl>
                        {identitySource("name")}
                        {actionableIds.length > 0 && (
                          <Stack
                            direction="row"
                            spacing={0.25}
                            alignItems="center"
                          >
                            <Tooltip title="Previous pending test">
                              <span>
                                <IconButton
                                  size="small"
                                  disabled={reviewBusy || !previousPendingId}
                                  onClick={() =>
                                    navigatePending(previousPendingId)
                                  }
                                  aria-label="Previous pending test"
                                >
                                  <ChevronLeftIcon fontSize="small" />
                                </IconButton>
                              </span>
                            </Tooltip>
                            <Tooltip title="Next pending test">
                              <span>
                                <IconButton
                                  size="small"
                                  disabled={reviewBusy || !nextPendingId}
                                  onClick={() => navigatePending(nextPendingId)}
                                  aria-label="Next pending test"
                                >
                                  <ChevronRightIcon fontSize="small" />
                                </IconButton>
                              </span>
                            </Tooltip>
                          </Stack>
                        )}
                      </Stack>
                      {selected && (
                        <Stack
                          direction="row"
                          useFlexGap
                          flexWrap="wrap"
                          alignItems="center"
                          columnGap={0.75}
                          sx={{
                            pt: 0.6,
                            pl: 0.3,
                            bgcolor:
                              sourceField === "method" ? "#edf4ff" : undefined,
                          }}
                        >
                          <Typography variant="caption" color="text.secondary">
                            Method
                          </Typography>
                          {selected.requested_methods.length > 0 ? (
                            selected.requested_methods.map((method, index) => (
                              <Tooltip
                                key={index}
                                title={
                                  method.role
                                    ? `Source use: ${method.role}`
                                    : "Method stated in the specification"
                                }
                              >
                                <Typography
                                  component="span"
                                  variant="body2"
                                  sx={{
                                    fontWeight: 550,
                                    overflowWrap: "anywhere",
                                  }}
                                >
                                  {index > 0 && (
                                    <Box
                                      component="span"
                                      aria-hidden="true"
                                      sx={{ mr: 0.65, color: "text.disabled" }}
                                    >
                                      ·
                                    </Box>
                                  )}
                                  {method.code}
                                  {method.revision
                                    ? ` (${method.revision})`
                                    : ""}
                                </Typography>
                              </Tooltip>
                            ))
                          ) : (
                            <Typography variant="body2" color="text.secondary">
                              No method number stated
                            </Typography>
                          )}
                          {identitySource("method")}
                        </Stack>
                      )}
                    </Box>
                    <SourceFactsEditor
                      key={`add-${documentId}`}
                      data={data}
                      selected={blankRequirement}
                      adding
                      hideTrigger
                      openRequest={
                        addTestRequest?.documentId === documentId
                          ? addTestRequest.nonce
                          : undefined
                      }
                      onOpenRequestHandled={(nonce) =>
                        setAddTestRequest((current) =>
                          current?.documentId === documentId &&
                          current.nonce === nonce
                            ? null
                            : current,
                        )
                      }
                      onSaved={onAdded}
                    />
                    <Box
                      role="region"
                      aria-label="Selected test details"
                      sx={{
                        flex: 1,
                        minHeight: 0,
                        overflowY: compact ? "visible" : "auto",
                        scrollbarGutter: "stable",
                        overflowAnchor: "none",
                      }}
                    >
                      <Box
                        sx={{
                          p: { xs: 0.25, sm: 0.5 },
                          minHeight: 140,
                        }}
                      >
                        {detail}
                      </Box>
                    </Box>
                    <Divider sx={{ mt: 1 }} />
                    <Box
                      role="group"
                      aria-label="Source review actions"
                      hidden={!selected}
                      sx={{
                        p: 0.75,
                        bgcolor: "#f8fafd",
                        borderRadius: 1,
                        flexShrink: 0,
                      }}
                    >
                      {state === "excluded" && (
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          display="block"
                          sx={{ mb: 0.75 }}
                        >
                          Removed from this request. The original is kept.
                        </Typography>
                      )}
                      {error && (
                        <Alert severity="error" sx={{ mb: 1 }}>
                          {error}
                        </Alert>
                      )}
                      <Stack
                        direction="row"
                        spacing={0.75}
                        alignItems="center"
                        flexWrap="wrap"
                        useFlexGap
                      >
                        {state !== "confirmed" && state !== "excluded" && (
                          <Button
                            variant={
                              state === "needs_attention"
                                ? "contained"
                                : "outlined"
                            }
                            startIcon={<CheckRoundedIcon />}
                            disabled={
                              !selected ||
                              !canReviewSelected ||
                              saving ||
                              batchSaving ||
                              !data.review
                            }
                            onClick={() =>
                              void review(
                                "confirmed",
                                [selectedId],
                                note,
                                false,
                              )
                            }
                            sx={{
                              bgcolor:
                                state === "needs_attention" ? blue : undefined,
                              minWidth: 120,
                              whiteSpace: "nowrap",
                            }}
                          >
                            {saving ? "Saving…" : "Confirm & next"}
                          </Button>
                        )}
                        {selected && (
                          <SourceFactsEditor
                            key={`${documentId}-${selected.id}-${data.facts_version ?? 0}`}
                            data={data}
                            selected={selected}
                            onSaved={(updated) => {
                              if (
                                activeDocumentRef.current !== documentId ||
                                updated.document_id !== documentId
                              )
                                return;
                              acceptSavedData(updated);
                              onRefresh();
                            }}
                          />
                        )}
                        {selected &&
                          state !== "confirmed" &&
                          state !== "excluded" && (
                            <Button
                              size="small"
                              disabled={saving || batchSaving || !data.review}
                              onClick={() =>
                                void review(
                                  "needs_review",
                                  [selectedId],
                                  note.trim() || "More source review needed.",
                                  false,
                                )
                              }
                              aria-label="Keep pending & next"
                              sx={{ color: "text.secondary", ml: "auto" }}
                            >
                              Keep pending
                            </Button>
                          )}
                      </Stack>
                    </Box>
                  </>
                ) : (
                  <Box sx={{ py: 3, px: 1 }}>
                    <Typography variant="subtitle1" fontWeight={700}>
                      No extraction yet
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      Your PDF is saved. Choose Analyze PDF above to extract its
                      test requirements.
                    </Typography>
                  </Box>
                )}
              </Paper>
            </Stack>
          </>
        )}
      </Stack>
      <Menu
        anchorEl={documentActions}
        open={Boolean(documentActions)}
        onClose={() => setDocumentActions(null)}
      >
        {data?.run &&
          data.document_id === documentId &&
          (canDevelop ? (
            <MenuItem
              onClick={() => {
                setDocumentActions(null);
                setAnalysisOpen(true);
              }}
            >
              Analysis settings
            </MenuItem>
          ) : (
            <MenuItem
              disabled={
                analyzing || !selectedProvider?.available || !model.trim()
              }
              onClick={() => {
                setDocumentActions(null);
                void analyze();
              }}
            >
              Analyze again
            </MenuItem>
          ))}
        <MenuItem disabled>
          <DocumentScannerOutlinedIcon fontSize="small" sx={{ mr: 1 }} />
          OCR · coming soon
        </MenuItem>
      </Menu>
      <Menu
        anchorEl={reviewActions}
        open={Boolean(reviewActions)}
        onClose={() => setReviewActions(null)}
      >
        <MenuItem
          disabled={reviewBusy || !data?.run}
          onClick={() => {
            setReviewActions(null);
            setAddTestRequest({ documentId, nonce: ++addTestSequence.current });
          }}
        >
          Add missing test
        </MenuItem>
        {requirements.length > 1 && (
          <MenuItem
            disabled={reviewBusy}
            onClick={() => {
              setReviewActions(null);
              setBatchOpen(true);
              setBatchError("");
            }}
          >
            Review selected tests
          </MenuItem>
        )}
        <MenuItem
          disabled={!selected || reviewBusy || !data?.review}
          sx={{ color: state === "excluded" ? "primary.main" : "error.main" }}
          onClick={() => {
            setReviewActions(null);
            if (state === "excluded")
              void review(
                "needs_review",
                [selectedId],
                "Restored for source review.",
                false,
              );
            else {
              setRemoveReason("Not a requested test");
              setRemoveNote("");
              setRemoveOpen(true);
            }
          }}
        >
          {state === "excluded"
            ? "Restore selected test"
            : "Remove selected test"}
        </MenuItem>
      </Menu>
      <Dialog
        open={removeOpen}
        onClose={() => {
          if (!saving) setRemoveOpen(false);
        }}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>Remove this test?</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 2 }}>
            {selected?.original_test_name}
          </Typography>
          <FormControl fullWidth size="small">
            <InputLabel id="remove-reason-label">Reason</InputLabel>
            <Select
              labelId="remove-reason-label"
              label="Reason"
              value={removeReason}
              onChange={(event) => setRemoveReason(event.target.value)}
            >
              {[
                "Not a requested test",
                "Duplicate test",
                "Outside this request",
                "Other",
              ].map((reason) => (
                <MenuItem value={reason} key={reason}>
                  {reason}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          <TextField
            label="Additional note (optional)"
            fullWidth
            multiline
            minRows={2}
            value={removeNote}
            onChange={(event) => setRemoveNote(event.target.value)}
            sx={{ mt: 2 }}
            inputProps={{ maxLength: 3500 }}
          />
          <Typography
            variant="caption"
            color="text.secondary"
            display="block"
            sx={{ mt: 1.5 }}
          >
            Removes it from this request. The source PDF and original extraction
            are kept.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button disabled={saving} onClick={() => setRemoveOpen(false)}>
            Cancel
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={saving || !selected}
            onClick={async () => {
              const saved = await review(
                "excluded",
                [selectedId],
                [removeReason, removeNote.trim()].filter(Boolean).join(": "),
                false,
              );
              if (saved) setRemoveOpen(false);
            }}
          >
            {saving ? "Removing…" : "Remove test"}
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog
        open={batchOpen}
        onClose={() => {
          if (!saving && !batchSaving) setBatchOpen(false);
        }}
        fullWidth
        maxWidth="sm"
        fullScreen={compact}
        aria-labelledby="batch-review-heading"
      >
        <DialogTitle id="batch-review-heading">
          Review selected tests
        </DialogTitle>
        <DialogContent>
          {" "}
          <Stack spacing={1}>
            <Typography variant="caption" color="text.secondary">
              Choose each record explicitly and check it against the PDF before
              saving.
            </Typography>
            <Stack direction="row" gap={1}>
              <Button
                size="small"
                disabled={reviewBusy || !actionableIds.length}
                onClick={() => {
                  setBatchIds(actionableIds);
                  setBatchAck(false);
                }}
              >
                Select pending
              </Button>
              <Button
                size="small"
                disabled={reviewBusy || !batchIds.length}
                onClick={() => {
                  setBatchIds([]);
                  setBatchAck(false);
                }}
              >
                Clear selection
              </Button>
            </Stack>
            <Box
              sx={{
                maxHeight: 260,
                overflowY: "auto",
                display: "flex",
                flexDirection: "column",
              }}
            >
              {requirements.map((item) => (
                <FormControlLabel
                  key={item.id}
                  control={
                    <Checkbox
                      size="small"
                      disabled={reviewBusy}
                      inputProps={{ "aria-label": item.original_test_name }}
                      checked={batchIds.includes(item.id)}
                      onChange={(event) => {
                        setBatchIds((current) =>
                          event.target.checked
                            ? [...current, item.id]
                            : current.filter((id) => id !== item.id),
                        );
                        setBatchAck(false);
                      }}
                    />
                  }
                  label={
                    <Typography variant="body2">
                      {displayTestName(item)}
                    </Typography>
                  }
                />
              ))}
            </Box>
            <TextField
              size="small"
              multiline
              minRows={2}
              label="Batch note / exclusion reason"
              value={batchNote}
              disabled={reviewBusy}
              onChange={(event) => setBatchNote(event.target.value)}
            />
            {batchIds.length > 1 && (
              <FormControlLabel
                control={
                  <Checkbox
                    disabled={reviewBusy}
                    checked={batchAck}
                    onChange={(event) => setBatchAck(event.target.checked)}
                  />
                }
                label={
                  <Typography variant="body2">
                    I checked every selected record against the PDF
                  </Typography>
                }
              />
            )}
            {(batchError || error) && (
              <Alert severity="error">{batchError || error}</Alert>
            )}
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
              <Button
                variant="contained"
                disabled={
                  !batchIds.length ||
                  reviewBusy ||
                  (batchIds.length > 1 && !batchAck)
                }
                onClick={async () => {
                  if (await review("confirmed", batchIds, batchNote, batchAck))
                    setBatchOpen(false);
                }}
              >
                {reviewBusy ? "Saving…" : "Confirm selected"}
              </Button>
              <Button
                variant="outlined"
                disabled={
                  !batchIds.length ||
                  reviewBusy ||
                  !batchNote.trim() ||
                  (batchIds.length > 1 && !batchAck)
                }
                onClick={async () => {
                  if (await review("excluded", batchIds, batchNote, batchAck))
                    setBatchOpen(false);
                }}
              >
                Exclude selected
              </Button>
            </Stack>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button
            disabled={saving || batchSaving}
            onClick={() => setBatchOpen(false)}
          >
            Close batch review
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
