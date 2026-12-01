import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Link as RouterLink,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Chip,
  CircularProgress,
  FormControl,
  IconButton,
  InputAdornment,
  InputLabel,
  List,
  ListItemButton,
  Menu,
  MenuItem,
  Paper,
  Popover,
  Select,
  Snackbar,
  Stack,
  Tab,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
  useMediaQuery,
} from "@mui/material";
import ArrowForwardRoundedIcon from "@mui/icons-material/ArrowForwardRounded";
import ChevronLeftRoundedIcon from "@mui/icons-material/ChevronLeftRounded";
import ChevronRightRoundedIcon from "@mui/icons-material/ChevronRightRounded";
import DownloadRoundedIcon from "@mui/icons-material/DownloadRounded";
import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import ScienceOutlinedIcon from "@mui/icons-material/ScienceOutlined";
import RefreshRoundedIcon from "@mui/icons-material/RefreshRounded";
import SearchRoundedIcon from "@mui/icons-material/SearchRounded";
import CompareArrowsOutlinedIcon from "@mui/icons-material/CompareArrowsOutlined";
import PictureAsPdfOutlinedIcon from "@mui/icons-material/PictureAsPdfOutlined";
import MoreHorizRoundedIcon from "@mui/icons-material/MoreHorizRounded";
import { identifierMatcher } from "../identifierSearch";
import FilterListRoundedIcon from "@mui/icons-material/FilterListRounded";
import FormatListBulletedRoundedIcon from "@mui/icons-material/FormatListBulletedRounded";
import { apiFetch, request, useResource } from "../api";
import {
  manualAssessmentKey,
  canRecordCustomerQuestion,
  manualReviewIsBehind,
  sameManualAssessment,
} from "../manualReviewVersions";
import { useAuth } from "../auth";
import PdfPageViewer from "../components/PdfPageViewer";
import ReportGenerationControls from "../components/ReportGenerationControls";
import ReportDimensions, {
  reportDimension,
  type ReportDimension,
  type ReportFindingHandle,
} from "../components/ReportDimensions";
import OpenInNewRoundedIcon from "@mui/icons-material/OpenInNewRounded";
import ReportIssues from "../components/ReportIssues";
import CheckFollowUp from "../components/CheckFollowUp";
import {
  canRecordOutcome,
  checkDisposition,
  isHandled,
} from "../checkDispositions";
import CustomerClarifications from "../components/CustomerClarifications";
import { findingConversation, findingQuestionLabel } from "../findingQuestions";
import ReportCapabilityAction from "../components/ReportCapabilityAction";
import ReportScopeControls from "../components/ReportScopeControls";
import ReportAssessmentReview from "../components/ReportAssessmentReview";
import ReportReviewSummary, {
  type ReviewSummarySelection,
} from "../components/ReportReviewSummary";
import DocumentRevisionNotice from "../components/DocumentRevisionNotice";
import SourceCoverageNotice from "../components/SourceCoverageNotice";
import DocumentNotes from "../components/DocumentNotes";
import ComparisonCheckSummary from "../components/ComparisonCheckSummary";
import { isExcludedFromReport } from "../reviewSummary";
import { reviewUrl } from "../specificationLinks";
import { specificationVersionLabel } from "../specificationDates";
import type { DocumentSummary, PageProps } from "../types";
import type { LibraryDocument } from "../libraryTypes";
import type {
  ComparisonCheck,
  ComparisonData,
  ComparisonRequirement,
  ComparisonStatus,
} from "../comparisonTypes";
import {
  readReportGenerationIntent,
  type ReportGenerationIntent,
} from "../reportGeneration";

const results: Record<
  ComparisonStatus,
  {
    label: string;
    color: "success" | "warning" | "error" | "default";
    tone: string;
  }
> = {
  fully_matched: { label: "Fully matched", color: "success", tone: "#227451" },
  partially_matched: {
    label: "Partially matched",
    color: "warning",
    tone: "#946018",
  },
  not_matched: { label: "Not matched", color: "error", tone: "#ba3945" },
  needs_information: {
    label: "Needs information",
    color: "default",
    tone: "#315c9f",
  },
  excluded: { label: "Excluded", color: "default", tone: "#66758b" },
};
const filters = [
  { value: "all", label: "All tests" },
  { value: "attention", label: "Needs attention" },
  { value: "pending_review", label: "Not reviewed" },
  { value: "reviewed", label: "Reviewed" },
  ...Object.entries(results).map(([value, status]) => ({
    value,
    label: status.label,
  })),
];
const priority: Record<ComparisonStatus, number> = {
  not_matched: 0,
  partially_matched: 1,
  needs_information: 2,
  fully_matched: 3,
  excluded: 4,
};
interface ReportView {
  selectedId: string;
  filter: string;
  query: string;
  order: string;
}
const viewKey = "scione.report.views";
function readViews(): Record<string, Partial<ReportView>> {
  try {
    const saved = JSON.parse(sessionStorage.getItem(viewKey) || "{}");
    return saved && typeof saved === "object" && !Array.isArray(saved)
      ? saved
      : {};
  } catch {
    return {};
  }
}

function needsAttention(item: ComparisonRequirement) {
  const status = item.comparison.status;
  return (
    status === "partially_matched" ||
    status === "not_matched" ||
    status === "needs_information"
  );
}

function selectRequirements(report: ComparisonData | null, view: ReportView) {
  const needle = view.query.trim().toLocaleLowerCase();
  const matchesIdentifier = identifierMatcher(needle);
  const items = (report?.requirements ?? []).filter(
    (item) =>
      (view.filter === "all" ||
        (view.filter === "pending_review"
          ? item.comparison.status !== "excluded" &&
            report?.assessment_reviews?.[item.requirement_id]?.review_status !==
              "accepted"
          : view.filter === "reviewed"
            ? report?.assessment_reviews?.[item.requirement_id]
                ?.review_status === "accepted"
            : view.filter === "attention"
              ? needsAttention(item)
              : item.comparison.status === view.filter)) &&
      ([item.test_name, ...item.methods]
        .join(" ")
        .toLocaleLowerCase()
        .includes(needle) ||
        item.methods.some(matchesIdentifier)),
  );
  return view.order === "source"
    ? items
    : [...items].sort(
        (a, b) => priority[a.comparison.status] - priority[b.comparison.status],
      );
}
function resultLabel(status: ComparisonStatus) {
  return results[status] ?? results.needs_information;
}
function statusStyle(status: ComparisonStatus) {
  const background = {
    fully_matched: "#e6f3eb",
    partially_matched: "#fff0d6",
    not_matched: "#fde8eb",
    needs_information: "#eaf0f6",
    excluded: "#edf0f3",
  };
  return {
    bgcolor: background[status],
    color: resultLabel(status).tone,
    fontWeight: 700,
    height: 27,
    fontSize: 13,
    borderRadius: 1,
    "& .MuiChip-label": { px: 1 },
  };
}

function canDraftCapability(requirement: ComparisonRequirement) {
  return (
    !requirement.capability_id &&
    requirement.comparison.checks.some(
      (check) =>
        check.status === "gap" &&
        (check.kind === "method" || check.parameter_id === "test_method"),
    )
  );
}

function nextActions(documentId: string, requirement: ComparisonRequirement) {
  const unknown = requirement.comparison.checks.filter(
    (check) => check.status === "unknown",
  );
  type Check = ComparisonRequirement["comparison"]["checks"][number];
  const isSourceCheck = (check: Check) =>
    check.kind === "source" ||
    check.parameter_id === "source_review" ||
    !check.parameter_id ||
    check.requirement_claim?.normalization_state === "unresolved";
  const isMethodCheck = (check: Check) =>
    check.kind === "method" || check.parameter_id === "test_method";
  const sourceQuestion =
    requirement.source_review_state === "needs_attention" ||
    requirement.source_review_state === "needs_review" ||
    unknown.some(isSourceCheck);
  const methodQuestion = unknown.some(isMethodCheck);
  const labQuestions = unknown.filter(
    (check) => !isSourceCheck(check) && !isMethodCheck(check),
  );
  const actions: { label: string; to: string; description: string }[] = [];
  if (sourceQuestion)
    actions.push({
      label: "Review extracted details",
      to: reviewUrl(documentId, requirement.requirement_id),
      description:
        "Check the source text and any unclear requirements before reassessing this test.",
    });
  if (methodQuestion && !sourceQuestion)
    actions.push({
      label: "Review test and method",
      to: reviewUrl(documentId, requirement.requirement_id),
      description:
        "Check the requested test and method against the original source.",
    });
  if (labQuestions.length && requirement.capability_id)
    actions.push({
      label: "Update lab information",
      to: `/my-lab?${new URLSearchParams({ capability: requirement.capability_id })}`,
      description:
        "Check the lab declaration for these requirements and update it if needed.",
    });
  return actions;
}

export default function Comparison({ workspace, onRefresh }: PageProps) {
  const { canDevelop } = useAuth();
  const desktopPreview = useMediaQuery("(min-width:900px)");
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const docs = workspace.documents.filter((document) => document.latest_run_id);
  const documentId = params.get("document") || docs[0]?.document_id || "";
  const [generationIntent, setGenerationIntent] =
    useState<ReportGenerationIntent | null>(null);
  useEffect(() => {
    const intent = readReportGenerationIntent(location.state, documentId);
    if (!intent) return;
    setGenerationIntent(intent);
    const nextState = { ...location.state };
    delete nextState.generateReportFor;
    delete nextState.generationIntentId;
    // Consume the navigation action before starting inference. Browser refresh,
    // ordinary report visits and Back must never repeat a paid operation.
    navigate(
      {
        pathname: location.pathname,
        search: location.search,
        hash: location.hash,
      },
      {
        replace: true,
        state: Object.keys(nextState).length ? nextState : null,
        preventScrollReset: true,
      },
    );
  }, [
    documentId,
    location.state,
    location.pathname,
    location.search,
    location.hash,
    navigate,
  ]);
  const data = useResource<ComparisonData>(
    documentId ? `/api/comparisons/${encodeURIComponent(documentId)}` : null,
  );
  const operationStatus = useResource<{
    recent_job?: {
      operation_id: string;
      document_id: string;
      kind: string;
      state: string;
      started_at: string;
    } | null;
    latest?: {
      kind: string;
      status: string;
      started_at: string;
      run_id?: string | null;
    } | null;
  }>(
    documentId
      ? `/api/specifications/${encodeURIComponent(documentId)}/operations`
      : null,
  );
  const library = useResource<{ documents: LibraryDocument[] }>("/api/library");
  const libraryDocuments = useMemo(
    () =>
      new Map(
        (library.data?.documents ?? []).map((document) => [
          document.document_id,
          document,
        ]),
      ),
    [library.data?.documents],
  );
  const [views, setViews] = useState(readViews);
  const report =
    data.data?.document.document_id === documentId ? data.data : null;
  const reportChecks = useMemo(
    () =>
      (report?.requirements ?? [])
        .filter((item) => !isExcludedFromReport(item))
        .flatMap((item) => item.comparison.checks)
        .filter((check) => check.status !== "informational"),
    [report?.requirements],
  );
  const counts = useMemo(() => {
    const totals: Record<string, number> = { attention: 0 };
    for (const item of report?.requirements ?? []) {
      const status = item.comparison.status;
      totals[status] = (totals[status] ?? 0) + 1;
      if (needsAttention(item)) totals.attention++;
    }
    return totals;
  }, [report?.requirements]);
  const attentionCount = counts.attention;
  const saved = views[documentId];
  const view: ReportView = {
    selectedId: typeof saved?.selectedId === "string" ? saved.selectedId : "",
    filter:
      saved?.filter && filters.some((item) => item.value === saved.filter)
        ? saved.filter
        : attentionCount > 0
          ? "attention"
          : "all",
    query: typeof saved?.query === "string" ? saved.query : "",
    order: saved?.order === "source" ? "source" : "priority",
  };
  const updateView = (changes: Partial<ReportView>) =>
    setViews((current) => ({
      ...current,
      [documentId]: { ...current[documentId], ...changes },
    }));
  useEffect(() => {
    try {
      sessionStorage.setItem(viewKey, JSON.stringify(views));
    } catch {
      /* Preferences are optional. */
    }
  }, [views]);
  // Update synchronously, including between two write callbacks batched by React.
  const latestManualView = useRef({ documentId, report });
  latestManualView.current = { documentId, report };
  const manualRead = useRef<AbortController | null>(null);
  const manualSequence = useRef(0);
  const manualViewAlive = useRef(true);
  useEffect(() => {
    manualViewAlive.current = true;
    return () => {
      manualViewAlive.current = false;
    };
  }, []);
  const [manualSyncIssue, setManualSyncIssue] = useState<string | null>(null);
  const currentManualKey = report ? manualAssessmentKey(report) : null;
  const [question, setQuestion] = useState<{
    assessmentKey: string;
    requirementId: string;
    index: number;
    trigger: HTMLButtonElement;
  } | null>(null);
  useEffect(() => {
    setQuestion((current) =>
      current?.assessmentKey === currentManualKey ? current : null,
    );
  }, [currentManualKey]);
  function closeFindingQuestion(refreshReport = false) {
    setQuestion(null);
    const trigger = question?.trigger;
    requestAnimationFrame(() => {
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    });
    if (refreshReport) void reloadSavedReport();
  }
  useEffect(() => {
    setManualSyncIssue(null);
    return () => {
      manualRead.current?.abort();
      manualSequence.current += 1;
    };
  }, [documentId, currentManualKey]);

  function applyManualReview(updated: ComparisonData) {
    if (!manualViewAlive.current) return;
    const current = latestManualView.current;
    if (
      !current.report ||
      current.documentId !== updated.document?.document_id ||
      !sameManualAssessment(current.report, updated)
    )
      return;
    manualRead.current?.abort();
    const sequence = ++manualSequence.current;
    if (!manualReviewIsBehind(current.report, updated)) {
      latestManualView.current = { ...current, report: updated };
      setManualSyncIssue(null);
      data.setData(updated);
      return;
    }
    // Do not merge overlays: an export ID belongs to one exact saved snapshot.
    const controller = new AbortController();
    manualRead.current = controller;
    const key = manualAssessmentKey(current.report);
    void request<ComparisonData>(
      `/api/comparisons/${encodeURIComponent(current.documentId)}`,
      { signal: controller.signal },
    )
      .then((fresh) => {
        if (controller.signal.aborted || manualSequence.current !== sequence)
          return;
        const latest = latestManualView.current;
        if (!latest.report || manualAssessmentKey(latest.report) !== key)
          return;
        if (
          !sameManualAssessment(latest.report, fresh) ||
          manualReviewIsBehind(latest.report, fresh)
        )
          throw new Error("The current saved review changed.");
        latestManualView.current = { ...latest, report: fresh };
        setManualSyncIssue(null);
        data.setData(fresh);
      })
      .catch(() => {
        if (
          !controller.signal.aborted &&
          manualSequence.current === sequence &&
          latestManualView.current.report &&
          manualAssessmentKey(latestManualView.current.report) === key
        )
          setManualSyncIssue(key);
      });
  }
  async function reloadSavedReport() {
    const key = latestManualView.current.report
      ? manualAssessmentKey(latestManualView.current.report)
      : null;
    const loaded = await data.refresh();
    if (loaded) setManualSyncIssue((saved) => (saved === key ? null : saved));
  }
  function addCapabilityAction(requirement: ComparisonRequirement) {
    return (
      report && (
        <ReportCapabilityAction
          key={`${report.comparison_id}:${requirement.requirement_id}`}
          workspace={workspace}
          requirement={requirement}
          reportLabVersion={report.lab_version}
          onRefresh={onRefresh}
          onSaved={() =>
            setNotice(
              "Lab capability saved. Check for updates to compare it with this report.",
            )
          }
        />
      )
    );
  }
  function findingActions(
    requirement: ComparisonRequirement,
    check: ComparisonCheck,
  ) {
    if (
      !report ||
      isExcludedFromReport(requirement) ||
      !["gap", "unknown"].includes(check.status)
    )
      return null;
    const editable = canRecordCustomerQuestion(report);
    const needsSource =
      check.kind === "source" ||
      check.parameter_id === "source_review" ||
      check.requirement_claim?.normalization_state === "unresolved";
    const labDestination = requirement.capability_id
      ? `/my-lab?${new URLSearchParams({ capability: requirement.capability_id })}`
      : reportDimension(check) === "method" && check.status === "gap"
        ? "/my-lab"
        : "";
    if (!editable && !needsSource) return null;
    const allowOutcome =
      editable && canRecordOutcome(report, requirement, check);
    const checks = requirement.comparison.checks;
    const index = checks.indexOf(check);
    const conversation = findingConversation(
      report.customer_clarifications?.[requirement.requirement_id]?.events ??
        [],
      report,
      requirement.requirement_id,
      checks,
      index,
    );
    const relatedActions = (
      <div className="finding-followup__related">
        {editable && (
          <Button
            variant={allowOutcome ? "text" : "outlined"}
            size="small"
            disabled={index < 0}
            aria-haspopup="dialog"
            onClick={(event) => {
              if (currentManualKey)
                setQuestion({
                  assessmentKey: currentManualKey,
                  requirementId: requirement.requirement_id,
                  index,
                  trigger: event.currentTarget,
                });
            }}
          >
            {findingQuestionLabel(conversation)}
          </Button>
        )}
        {needsSource ? (
          <Button
            component={RouterLink}
            size="small"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Review source PDF in a new tab"
            endIcon={<OpenInNewRoundedIcon fontSize="small" />}
            to={reviewUrl(
              documentId,
              requirement.requirement_id,
              check.source_pages.find(
                (page) => Number.isInteger(page) && page > 0,
              ),
            )}
          >
            Review source PDF
          </Button>
        ) : editable && labDestination === "/my-lab" ? (
          addCapabilityAction(requirement)
        ) : editable && labDestination ? (
          <Button
            component={RouterLink}
            size="small"
            target="_blank"
            rel="noopener noreferrer"
            endIcon={<OpenInNewRoundedIcon fontSize="small" />}
            to={labDestination}
          >
            {requirement.capability_id
              ? "Review lab capability"
              : "View lab capabilities"}
          </Button>
        ) : null}
      </div>
    );
    return (
      <section
        className="finding-followup"
        aria-label="Follow-up for this finding"
      >
        <h3 className="finding-followup__heading">Requirement follow-up</h3>
        {allowOutcome ? (
          <CheckFollowUp
            key={JSON.stringify([
              currentManualKey,
              requirement.requirement_id,
              check.id,
            ])}
            report={report}
            requirement={requirement}
            check={check}
            onSaved={applyManualReview}
            onRefresh={reloadSavedReport}
          >
            {relatedActions}
          </CheckFollowUp>
        ) : (
          relatedActions
        )}
      </section>
    );
  }
  const recentJob = operationStatus.data?.recent_job;
  const lastObserved = operationStatus.data?.latest;
  const failedAt = Date.parse(recentJob?.started_at ?? "");
  const newerSavedSuccess = Boolean(
    report?.matching_run_id &&
    lastObserved?.kind === "matching" &&
    ["success", "cache_reuse"].includes(lastObserved.status) &&
    lastObserved.run_id === report.matching_run_id &&
    Date.parse(lastObserved.started_at) >= failedAt,
  );
  const showSavedFailure = Boolean(
    report &&
    recentJob?.document_id === documentId &&
    recentJob.kind === "matching" &&
    recentJob.state === "failed" &&
    Number.isFinite(failedAt) &&
    !newerSavedSuccess,
  );
  const visible = useMemo(
    () => selectRequirements(report, view),
    [report, view.filter, view.query, view.order],
  );
  const selected =
    visible.find((item) => item.requirement_id === view.selectedId) ||
    visible[0];
  const query = view.query.trim();
  const matchingElsewhere =
    !visible.length && query && view.filter !== "all"
      ? selectRequirements(report, { ...view, filter: "all" }).length
      : 0;
  // Commit the visible selection. A previously hidden ID must not reappear when
  // a filter is cleared or a saved comparison is refreshed.
  useEffect(() => {
    if (selected && selected.requirement_id !== view.selectedId)
      setViews((current) => ({
        ...current,
        [documentId]: {
          ...current[documentId],
          selectedId: selected.requirement_id,
        },
      }));
  }, [documentId, selected?.requirement_id, view.selectedId]);
  const changeView = (changes: Partial<ReportView>) => {
    const next = { ...view, ...changes };
    const available = selectRequirements(report, next);
    const selectedId = available.some(
      (item) => item.requirement_id === next.selectedId,
    )
      ? next.selectedId
      : available[0]?.requirement_id || next.selectedId;
    updateView({ ...changes, selectedId });
  };
  const [expanded, setExpanded] = useState<
    Record<string, Partial<Record<ReportDimension, boolean>>>
  >({});
  const selectedKey = `${documentId}:${selected?.requirement_id ?? ""}`;
  const selectedHandled = new Set(
    selected && report
      ? selected.comparison.checks.filter((check) =>
          isHandled(checkDisposition(report, selected, check)),
        )
      : [],
  );
  const [tab, setTab] = useState("comparison");
  const [issuesVisited, setIssuesVisited] = useState(false);
  const issuesTab = useRef<HTMLButtonElement>(null);
  const finding = useRef<ReportFindingHandle>(null);
  const [issueEntry, setIssueEntry] = useState({
    snapshot: "",
    test: "",
    visit: 0,
    handled: false,
  });
  const issueSnapshot = JSON.stringify([documentId, report?.comparison_id]);

  useEffect(() => {
    setIssueEntry((last) =>
      last.snapshot && last.snapshot !== issueSnapshot
        ? { snapshot: "", test: "", visit: 0, handled: false }
        : last,
    );
  }, [issueSnapshot]);

  function showTestIssues(
    requirement: ComparisonRequirement,
    trigger: HTMLButtonElement,
    handled = false,
  ) {
    const open = requirement.comparison.checks.filter(
      (check) =>
        (check.status === "gap" || check.status === "unknown") &&
        selectedHandled.has(check) === handled,
    );
    if (open.length === 1) {
      finding.current?.openCheck(open[0], trigger);
      return;
    }
    setIssueEntry((last) => ({
      snapshot: issueSnapshot,
      test: requirement.requirement_id,
      visit: last.visit + 1,
      handled,
    }));
    setIssuesVisited(true);
    setTab("issues");
    issuesTab.current?.focus({ preventScroll: true });
  }

  const [focusCheck, setFocusCheck] = useState<ComparisonCheck | null>(null);
  const issueRow = useRef<HTMLTableRowElement>(null);

  function inspectInComparison(requirementId: string, check: ComparisonCheck) {
    const item = report?.requirements.find(
      (row) => row.requirement_id === requirementId,
    );
    if (
      !item ||
      !item.comparison.checks.includes(check) ||
      item.comparison.status === "excluded"
    )
      return;
    const includesTest = (candidate: ReportView) =>
      selectRequirements(report, candidate).some(
        (row) => row.requirement_id === requirementId,
      );
    const filter = includesTest({ ...view, query: "" }) ? view.filter : "all";
    updateView({
      selectedId: requirementId,
      filter,
      query: includesTest({ ...view, filter }) ? view.query : "",
    });
    const key = `${documentId}:${requirementId}`;
    setExpanded((current) => ({
      ...current,
      [key]: { ...current[key], [reportDimension(check)]: true },
    }));
    setFocusCheck(check);
    setTab("comparison");
  }
  useLayoutEffect(() => {
    if (!focusCheck) return;
    const row = issueRow.current;
    if (row) {
      const target = row.querySelector<HTMLElement>(".field-verdict") ?? row;
      target.focus({ preventScroll: true });
      row.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    setFocusCheck(null);
  }, [focusCheck]);
  const [notice, setNotice] = useState("");
  const [toolsAnchor, setToolsAnchor] = useState<HTMLElement | null>(null);
  const [summarySelection, setSummarySelection] =
    useState<ReviewSummarySelection | null>(null);
  const openReviewSummary = () => {
    if (!report?.export_snapshot_id) return;
    setToolsAnchor(null);
    setSummarySelection({
      documentId,
      comparisonId: report.comparison_id,
      exportSnapshotId: report.export_snapshot_id,
      sourceRunId: report.source_run_id,
      inputFingerprint: report.report_input_fingerprint,
    });
  };
  useEffect(() => {
    setSummarySelection(null);
  }, [documentId, report?.comparison_id]);
  const [filterAnchor, setFilterAnchor] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setFilterAnchor(null);
    setToolsAnchor(null);
  }, [documentId]);
  const detailPane = useRef<HTMLDivElement>(null);
  const testPicker = useRef<HTMLElement>(null);
  const previousWorkspace = useRef({
    labVersion: workspace.lab.version,
    documents: workspace.documents,
  });
  useEffect(() => {
    const previous = previousWorkspace.current;
    if (
      previous.labVersion === workspace.lab.version &&
      previous.documents === workspace.documents
    )
      return;
    previousWorkspace.current = {
      labVersion: workspace.lab.version,
      documents: workspace.documents,
    };
    data.refresh();
  }, [workspace.lab.version, workspace.documents, data.refresh]);

  const [page, setPage] = useState(1);
  const [pageImage, setPageImage] = useState("");
  const [pageLoading, setPageLoading] = useState(false);
  const [pageError, setPageError] = useState("");
  useEffect(() => {
    setPage(1);
    setNotice("");
  }, [documentId]);
  useEffect(() => {
    setPage(1);
  }, [report?.comparison_id, report?.export_snapshot_id]);
  const reportBase = report
    ? `/api/comparison-snapshots/${encodeURIComponent(report.export_snapshot_id ?? report.comparison_id)}`
    : "";
  const snapshot = useResource<{ page_count: number }>(
    tab === "report" && reportBase ? reportBase : null,
  );
  const pages = Math.max(
    1,
    snapshot.data?.page_count ?? report?.pdf_page_count ?? 1,
  );
  useEffect(() => {
    if (tab !== "report" || !reportBase) return;
    const controller = new AbortController();
    let objectUrl = "";
    setPageLoading(true);
    setPageError("");
    setPageImage("");
    apiFetch(`${reportBase}/pages/${page}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok)
          throw new Error(
            "The report preview could not be opened. You can retry or download the PDF.",
          );
        return response.blob();
      })
      .then((blob) => {
        objectUrl = URL.createObjectURL(blob);
        if (!controller.signal.aborted) setPageImage(objectUrl);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setPageError(error.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setPageLoading(false);
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [tab, reportBase, page]);
  const actions = selected ? nextActions(documentId, selected) : [];
  const sourceAction = actions.find((action) =>
    action.to.startsWith("/specifications?"),
  );
  const detailActions = selected
    ? [
        sourceAction ?? {
          label: "Review source PDF",
          to: reviewUrl(documentId, selected.requirement_id),
          description:
            "View this test in the specification and correct extracted information if needed.",
        },
        ...actions.filter(
          (action) => !action.to.startsWith("/specifications?"),
        ),
      ]
    : [];
  const docTitle = (id: string, fallback: string) => {
    const document = libraryDocuments.get(id);
    return document
      ? [
          document.company_name,
          document.specification_id || document.title || fallback,
          specificationVersionLabel(document),
        ]
          .filter(Boolean)
          .join(" · ")
      : fallback;
  };
  const scopeSaved = (updated: ComparisonData) => {
    const oldIndex = visible.findIndex(
      (item) => item.requirement_id === selected?.requirement_id,
    );
    const next = selectRequirements(updated, view);
    const stayed = next.some(
      (item) => item.requirement_id === selected?.requirement_id,
    );
    updateView({
      selectedId: stayed
        ? selected!.requirement_id
        : next[Math.min(Math.max(oldIndex, 0), next.length - 1)]
            ?.requirement_id || "",
    });
    latestManualView.current = { documentId, report: updated };
    manualRead.current?.abort();
    manualSequence.current += 1;
    data.setData(updated);
    setNotice(
      selected?.report_scope_exclusion
        ? "Test restored to this report."
        : "Test removed from this report. Select it in All tests to restore it.",
    );
  };
  const documentNotesControl = report?.document_notes_review ? (
    <DocumentNotes
      key={`document-notes-${documentId}`}
      documentId={documentId}
      presentation="dialog"
      review={report.document_notes_review}
      sourceReviewUrl={`/specifications?${new URLSearchParams({ document: documentId })}`}
      onUpdated={(notes) => {
        const saved = latestManualView.current.report;
        if (
          !saved ||
          !sameManualAssessment(saved, report) ||
          saved.document_notes_review?.source_fingerprint !==
            notes.source_fingerprint ||
          (saved.document_notes_review?.version ?? 0) > notes.version
        )
          return;
        const updated = { ...saved, document_notes_review: notes };
        latestManualView.current = { documentId, report: updated };
        data.setData(updated);
      }}
    />
  ) : null;

  const testNavigator = report && tab === "comparison" && (
    <Paper
      variant="outlined"
      component="nav"
      ref={testPicker}
      id="report-test-picker"
      tabIndex={-1}
      aria-label="Requested tests"
      sx={{
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        maxHeight: { xs: "min(75svh, 520px)", md: "100%" },
        alignSelf: "start",
        scrollMarginTop: "calc(var(--workspace-header-height, 64px) + 8px)",
      }}
    >
      <Box
        sx={{
          p: 1.5,
          borderBottom: "1px solid",
          borderColor: "divider",
          flexShrink: 0,
        }}
      >
        <Stack
          direction="row"
          justifyContent="space-between"
          alignItems="baseline"
          sx={{ mb: 1.25 }}
        >
          <Typography
            variant="subtitle1"
            sx={{ fontSize: 15, fontWeight: 700 }}
          >
            Test items
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {visible.length} of {report.requirements.length}
          </Typography>
        </Stack>
        <TextField
          fullWidth
          size="small"
          placeholder="Search test or method"
          value={view.query}
          onChange={(event) => changeView({ query: event.target.value })}
          inputProps={{
            "aria-label": "Search requested tests",
            "data-report-focus": true,
          }}
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <SearchRoundedIcon fontSize="small" />
              </InputAdornment>
            ),
          }}
        />
        <Stack direction="row" spacing={0.5} sx={{ mt: 1.25 }}>
          <ToggleButtonGroup
            exclusive
            size="small"
            value={view.filter}
            aria-label="Report list view"
            onChange={(_, filter: string | null) => {
              if (filter) changeView({ filter });
            }}
            sx={{
              flex: 1,
              "& .MuiToggleButton-root": {
                flex: 1,
                px: 0.75,
                py: 0.75,
                fontSize: 12,
                lineHeight: 1.4,
                textTransform: "none",
              },
              "& .MuiToggleButton-root:first-of-type": {
                flex: 1.8,
              },
            }}
          >
            <ToggleButton value="attention" aria-label="Needs attention">
              Needs attention ({attentionCount})
            </ToggleButton>
            <ToggleButton value="all" aria-label="All tests">
              All tests
            </ToggleButton>
          </ToggleButtonGroup>
          <Tooltip title="Filter and sort tests">
            <IconButton
              size="small"
              aria-label="Filter and sort tests"
              aria-haspopup="dialog"
              aria-expanded={Boolean(filterAnchor)}
              color={
                !["all", "attention"].includes(view.filter) ||
                view.order !== "priority"
                  ? "primary"
                  : "default"
              }
              onClick={(event) => setFilterAnchor(event.currentTarget)}
            >
              <FilterListRoundedIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        </Stack>
        {!["all", "attention"].includes(view.filter) && (
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ mt: 0.75, display: "block" }}
          >
            Showing: {filters.find((item) => item.value === view.filter)?.label}
          </Typography>
        )}
        <Popover
          open={Boolean(filterAnchor)}
          anchorEl={filterAnchor}
          onClose={() => setFilterAnchor(null)}
          anchorOrigin={{
            vertical: "bottom",
            horizontal: "right",
          }}
          transformOrigin={{
            vertical: "top",
            horizontal: "right",
          }}
          slotProps={{
            paper: {
              role: "dialog",
              "aria-label": "Filter and sort tests",
              sx: { p: 2, width: 290 },
            },
          }}
        >
          <Stack gap={1.75}>
            <Typography variant="subtitle2">Filter and sort tests</Typography>
            <FormControl size="small" sx={{ flex: 1, minWidth: 0 }}>
              <InputLabel id="comparison-result-label">Show</InputLabel>
              <Select
                labelId="comparison-result-label"
                label="Show"
                value={view.filter}
                onChange={(event) => {
                  changeView({ filter: event.target.value });
                  setFilterAnchor(null);
                }}
              >
                {filters.map(({ value, label }) => (
                  <MenuItem key={value} value={value}>
                    {label}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <FormControl size="small" sx={{ width: "100%" }}>
              <InputLabel id="comparison-order-label">Order</InputLabel>
              <Select
                labelId="comparison-order-label"
                label="Order"
                value={view.order}
                renderValue={(value) =>
                  value === "source" ? "Source" : "Priority"
                }
                sx={{
                  fontSize: 13,
                  "& .MuiSelect-select": {
                    pl: 1,
                    pr: "24px !important",
                  },
                  "& .MuiSelect-icon": {
                    right: 3,
                    fontSize: 20,
                  },
                }}
                onChange={(event) => {
                  changeView({ order: event.target.value });
                  setFilterAnchor(null);
                }}
              >
                <MenuItem value="priority">Priority</MenuItem>
                <MenuItem value="source">Source order</MenuItem>
              </Select>
            </FormControl>
          </Stack>
        </Popover>
      </Box>
      <List
        disablePadding
        sx={{
          flex: 1,
          overflowY: "auto",
          overflowAnchor: "none",
          scrollbarGutter: "stable",
          minHeight: 100,
        }}
      >
        {visible.map((requirement) => (
          <ListItemButton
            key={requirement.requirement_id}
            selected={selected?.requirement_id === requirement.requirement_id}
            aria-label={requirement.test_name}
            aria-current={
              selected?.requirement_id === requirement.requirement_id
                ? "true"
                : undefined
            }
            onClick={() => {
              updateView({
                selectedId: requirement.requirement_id,
              });
              if (detailPane.current) detailPane.current.scrollTop = 0;
              if (!desktopPreview) {
                detailPane.current?.focus({ preventScroll: true });
                detailPane.current?.scrollIntoView({ block: "start" });
              }
            }}
            sx={{
              display: "block",
              px: 1.5,
              py: 1.25,
              borderBottom: "1px solid",
              borderColor: "divider",
              borderLeft: "3px solid transparent",
              "&.Mui-selected": {
                bgcolor: "#f1f5fc",
                borderLeftColor: "primary.main",
              },
              "&.Mui-selected:hover": { bgcolor: "#e4edff" },
            }}
          >
            <Typography
              variant="body2"
              fontWeight={700}
              sx={{
                overflowWrap: "anywhere",
                mb: 0.5,
                fontSize: 14,
                lineHeight: 1.45,
              }}
            >
              {requirement.test_name}
            </Typography>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{
                display: "block",
                mb: 0.75,
                overflowWrap: "anywhere",
              }}
            >
              {requirement.methods.join(" · ") || "Method not specified"}
            </Typography>
            <Stack
              direction="row"
              gap={0.75}
              alignItems="center"
              flexWrap="wrap"
            >
              <Typography
                variant="caption"
                fontWeight={650}
                sx={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 0.75,
                  color: resultLabel(requirement.comparison.status).tone,
                  "&::before": {
                    content: '""',
                    width: 7,
                    height: 7,
                    borderRadius: "50%",
                    bgcolor: "currentColor",
                    flexShrink: 0,
                  },
                }}
              >
                {resultLabel(requirement.comparison.status).label}
              </Typography>
              {report.assessment_reviews?.[requirement.requirement_id]
                ?.review_status === "accepted" && (
                <Typography variant="caption" color="text.secondary">
                  Reviewed
                </Typography>
              )}
            </Stack>
            {requirement.comparison.status !== "excluded" && (
              <Box sx={{ mt: 0.45 }}>
                <ComparisonCheckSummary
                  label={`${requirement.test_name}: comparison checks`}
                  checks={requirement.comparison.checks}
                  quiet
                />
              </Box>
            )}
          </ListItemButton>
        ))}
        {!visible.length && (
          <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
            {query
              ? "No results in this list."
              : view.filter === "attention"
                ? "No tests need attention."
                : "No tests match this filter."}
          </Typography>
        )}
      </List>
    </Paper>
  );

  return (
    <Box
      sx={{
        px: { xs: 2, md: 2.5 },
        py: 1.25,
        maxWidth: 1800,
        mx: "auto",
        height: {
          md: "calc(100dvh - var(--workspace-header-height, 64px))",
        },
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        minWidth: 0,
      }}
    >
      <Stack
        direction={{ xs: "column", md: "row" }}
        justifyContent="space-between"
        alignItems={{ md: "center" }}
        spacing={1}
        sx={{ mb: 0.75, flexShrink: 0, minWidth: 0 }}
      >
        <Stack
          direction="row"
          alignItems="center"
          justifyContent="space-between"
          gap={1}
        >
          <Typography
            variant="h5"
            sx={{ fontSize: 24, lineHeight: 1.25, whiteSpace: "nowrap" }}
          >
            Gap report
          </Typography>
          {!desktopPreview && report && tab === "comparison" && (
            <Button
              variant="outlined"
              size="small"
              startIcon={<FormatListBulletedRoundedIcon />}
              aria-controls="report-test-picker"
              sx={{ flexShrink: 0 }}
              onClick={() => {
                testPicker.current?.focus({ preventScroll: true });
                testPicker.current?.scrollIntoView({ block: "start" });
              }}
            >
              Choose test
            </Button>
          )}
        </Stack>
        <Stack
          direction="row"
          spacing={1}
          alignItems="center"
          useFlexGap
          flexWrap={{ xs: "wrap", sm: "nowrap" }}
          sx={{ minWidth: 0, flex: 1, justifyContent: { md: "flex-end" } }}
        >
          {docs.length > 0 && (
            <Autocomplete<DocumentSummary, false, boolean, false>
              size="small"
              disableClearable
              options={docs}
              value={docs.find((doc) => doc.document_id === documentId) ?? null}
              getOptionKey={(doc) => doc.document_id}
              getOptionLabel={(doc) =>
                docTitle(doc.document_id, doc.original_name)
              }
              isOptionEqualToValue={(option, value) =>
                option.document_id === value.document_id
              }
              filterOptions={(options, { inputValue }) => {
                const needle = inputValue.trim().toLocaleLowerCase();
                return options.filter((doc) => {
                  const saved = libraryDocuments.get(doc.document_id);
                  return [
                    doc.original_name,
                    docTitle(doc.document_id, doc.original_name),
                    saved?.title,
                    saved?.specification_date,
                  ]
                    .filter(Boolean)
                    .join(" ")
                    .toLocaleLowerCase()
                    .includes(needle);
                });
              }}
              onChange={(_, document) => {
                if (document && document.document_id !== documentId)
                  setParams({ document: document.document_id });
              }}
              noOptionsText="No specification matches this search."
              sx={{
                flex: { xs: "1 1 100%", sm: "1 1 240px", lg: "0 1 360px" },
                minWidth: { sm: 220 },
                maxWidth: { lg: 360 },
                bgcolor: "background.paper",
              }}
              renderInput={(input) => (
                <TextField
                  {...input}
                  label="Customer specification"
                  placeholder="Search customer, specification or PDF"
                  sx={{ fontSize: 14 }}
                />
              )}
            />
          )}
          {report && (
            <ReportGenerationControls
              key={documentId}
              documentId={documentId}
              comparisonId={report.comparison_id}
              matchingRunId={report.matching_run_id}
              aiApplied={report.comparison_engine === "ai_semantic_matching"}
              providers={workspace.providers}
              requirementCount={report.requirements.length}
              generationIntentId={
                generationIntent?.generateReportFor === documentId
                  ? generationIntent.generationIntentId
                  : null
              }
              onComplete={data.refresh}
            />
          )}
          <Stack direction="row" spacing={0.25} sx={{ flexShrink: 0 }}>
            {documentId && (
              <IconButton
                aria-label="Report options"
                onClick={(event) => setToolsAnchor(event.currentTarget)}
                size="small"
              >
                <MoreHorizRoundedIcon />
              </IconButton>
            )}
          </Stack>
        </Stack>
      </Stack>
      {showSavedFailure && (
        <Alert severity="warning" sx={{ mb: 1.5 }}>
          The latest comparison attempt did not finish. Showing the saved
          report. No automatic retry was made.
        </Alert>
      )}
      {report && !report.document_notes_review && (
        <DocumentRevisionNotice
          issues={report.document.document_review_issues}
          sourceReviewUrl={`/specifications?${new URLSearchParams({ document: documentId })}`}
        />
      )}
      {!report?.document_notes_review && report && (
        <SourceCoverageNotice
          key={`coverage-${documentId}`}
          issues={report.source_coverage_issues ?? []}
          sourceReviewUrl={`/specifications?${new URLSearchParams({ document: documentId })}`}
        />
      )}
      <Menu
        anchorEl={toolsAnchor}
        open={Boolean(toolsAnchor)}
        onClose={() => setToolsAnchor(null)}
      >
        {tab !== "report" && report?.export_snapshot_id && (
          <MenuItem onClick={openReviewSummary}>
            <DescriptionOutlinedIcon fontSize="small" sx={{ mr: 1 }} />
            Review summary
          </MenuItem>
        )}
        <MenuItem
          onClick={() => {
            setToolsAnchor(null);
            void reloadSavedReport();
          }}
          disabled={data.loading}
        >
          <RefreshRoundedIcon fontSize="small" sx={{ mr: 1 }} />
          Reload saved report
        </MenuItem>
        {canDevelop && (
          <MenuItem
            component={RouterLink}
            to={`/reports/advanced?${new URLSearchParams({ document: documentId })}`}
            onClick={() => setToolsAnchor(null)}
          >
            Review test matching
          </MenuItem>
        )}
      </Menu>
      {report &&
        summarySelection?.documentId === documentId &&
        summarySelection.comparisonId === report.comparison_id && (
          <ReportReviewSummary
            key={`${documentId}-${summarySelection.comparisonId}-${summarySelection.exportSnapshotId}`}
            selection={summarySelection}
            latestExportSnapshotId={report.export_snapshot_id}
            onClose={() => setSummarySelection(null)}
          />
        )}
      {!documentId ? (
        <Paper variant="outlined" sx={{ p: 5, textAlign: "center" }}>
          <Typography variant="h6">
            Start with a customer specification
          </Typography>
          <Typography color="text.secondary" sx={{ mt: 1, mb: 2 }}>
            Save and extract a specification to compare its requirements with
            your lab.
          </Typography>
          <Button
            component={RouterLink}
            to="/specifications/library"
            variant="contained"
            endIcon={<ArrowForwardRoundedIcon />}
          >
            Open specification library
          </Button>
        </Paper>
      ) : (
        <>
          {manualSyncIssue === currentManualKey && manualSyncIssue && (
            <Alert
              severity="info"
              sx={{ mb: 1.5 }}
              action={
                <Button
                  disabled={data.loading}
                  onClick={() => void reloadSavedReport()}
                >
                  Reload saved report
                </Button>
              }
            >
              Your changes were saved, but the latest combined review could not
              be loaded. Your saved records have been kept.
            </Alert>
          )}
          {data.error && (
            <Alert
              severity="error"
              action={<Button onClick={data.refresh}>Retry</Button>}
              sx={{ mb: 1.5 }}
            >
              {data.error}
            </Alert>
          )}
          {data.loading && !report && (
            <Box sx={{ py: 8, textAlign: "center" }}>
              <CircularProgress size={28} />
              <Typography color="text.secondary" sx={{ mt: 1.5 }}>
                Comparing saved requirements with your lab…
              </Typography>
            </Box>
          )}
          {report && (
            <>
              <Stack
                direction="row"
                gap={1}
                useFlexGap
                flexWrap="wrap"
                alignItems="center"
                justifyContent="space-between"
                sx={{ mb: 1, flexShrink: 0, minHeight: 34 }}
              >
                <Tabs
                  value={tab}
                  onChange={(_, value: string) => {
                    if (value === "issues") setIssuesVisited(true);
                    setTab(value);
                  }}
                  aria-label="Gap report views"
                  sx={{
                    minHeight: 36,
                    minWidth: 0,
                    maxWidth: "100%",
                    p: 0.5,
                    bgcolor: "#eaf0fa",
                    border: "1px solid #dce5f1",
                    borderRadius: 1.5,
                    "& .MuiTabs-indicator": { display: "none" },
                    "& .MuiTab-root": {
                      minHeight: 30,
                      minWidth: 0,
                      px: { xs: 0.85, sm: 1.25 },
                      py: 0.5,
                      fontSize: { xs: 13, sm: 14 },
                      "& .MuiTab-icon": {
                        display: { xs: "none", sm: "inline-block" },
                      },
                      borderRadius: 1,
                      "&.Mui-selected": {
                        bgcolor: "#fff",
                        color: "primary.main",
                        boxShadow: "0 1px 3px #173b6520",
                      },
                    },
                  }}
                >
                  <Tab
                    label="Comparison"
                    value="comparison"
                    icon={<CompareArrowsOutlinedIcon sx={{ fontSize: 18 }} />}
                    iconPosition="start"
                  />
                  <Tab
                    component="button"
                    ref={issuesTab}
                    label="Open issues"
                    value="issues"
                    icon={
                      <FormatListBulletedRoundedIcon sx={{ fontSize: 18 }} />
                    }
                    iconPosition="start"
                  />
                  <Tab
                    label="PDF & download"
                    value="report"
                    icon={<PictureAsPdfOutlinedIcon sx={{ fontSize: 18 }} />}
                    iconPosition="start"
                  />
                </Tabs>

                {documentNotesControl}
              </Stack>
              <Stack
                direction="row"
                alignItems="center"
                columnGap={1.75}
                rowGap={0.65}
                useFlexGap
                flexWrap="wrap"
                sx={{
                  mb: 1.25,
                  flexShrink: 0,
                  display: tab === "issues" ? "none" : "flex",
                }}
              >
                <Stack
                  direction="row"
                  columnGap={1.25}
                  useFlexGap
                  flexWrap="wrap"
                  alignItems="center"
                  aria-label="Report summary"
                  sx={{ minWidth: 0, rowGap: 0.25 }}
                >
                  <Typography
                    variant="caption"
                    fontWeight={650}
                    color="text.secondary"
                  >
                    Tests
                  </Typography>
                  {(
                    [
                      ["fully_matched", "Fully matched"],
                      ["partially_matched", "Partial"],
                      ["not_matched", "Not matched"],
                      ["needs_information", "Needs information"],
                      ...(counts.excluded ? [["excluded", "Excluded"]] : []),
                    ] as [ComparisonStatus, string][]
                  )
                    .filter(
                      ([status]) =>
                        status === "fully_matched" || counts[status] > 0,
                    )
                    .map(([status, label]) => (
                      <Stack
                        key={status}
                        direction="row"
                        spacing={0.4}
                        alignItems="baseline"
                        sx={{ flexShrink: 0 }}
                      >
                        <Typography
                          component="span"
                          sx={{
                            fontSize: 15,
                            fontWeight: 750,
                            lineHeight: 1,
                            color: counts[status]
                              ? resultLabel(status).tone
                              : "text.secondary",
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          {counts[status] ?? 0}
                        </Typography>
                        <Typography
                          component="span"
                          variant="caption"
                          color="text.secondary"
                        >
                          {label}
                        </Typography>
                      </Stack>
                    ))}
                </Stack>
                {tab === "comparison" && reportChecks.length > 0 && (
                  <Stack
                    direction="row"
                    columnGap={1}
                    rowGap={0.25}
                    alignItems="center"
                    useFlexGap
                    flexWrap="wrap"
                    sx={{
                      borderInlineStart: { md: "1px solid" },
                      borderColor: { md: "divider" },
                      pl: { md: 1.75 },
                    }}
                  >
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      fontWeight={650}
                    >
                      Requirement checks
                    </Typography>
                    <ComparisonCheckSummary
                      label="Requirement check totals"
                      checks={reportChecks}
                    />
                  </Stack>
                )}
              </Stack>
              {tab === "comparison" && (
                <>
                  <Box
                    sx={{
                      display: "grid",
                      gridTemplateColumns: {
                        xs: "minmax(0,1fr)",
                        md: "clamp(220px, 23%, 270px) minmax(0,1fr)",
                        xl: "clamp(250px, 22%, 290px) minmax(0,1fr)",
                      },
                      gridTemplateRows: { md: "minmax(0, 1fr)" },
                      gap: { xs: 1.5, md: 1.5 },
                      flex: 1,
                      minHeight: 0,
                    }}
                  >
                    {desktopPreview && testNavigator}
                    <Paper
                      variant="outlined"
                      data-testid="report-comparison-panel"
                      sx={{
                        minWidth: 0,
                        minHeight: { xs: 380, md: 0 },
                        alignSelf: "start",
                        maxHeight: { md: "100%" },
                        display: "flex",
                        flexDirection: "column",
                        overflow: "hidden",
                      }}
                    >
                      <Box
                        ref={detailPane}
                        data-testid="report-detail-pane"
                        role="region"
                        aria-label="Selected test details"
                        tabIndex={-1}
                        sx={{
                          flex: "0 1 auto",
                          minHeight: 0,
                          scrollMarginTop:
                            "calc(var(--workspace-header-height, 64px) + 8px)",
                          overflowY: { md: "auto" },
                          overflowAnchor: "none",
                          scrollbarGutter: "stable",
                          outline: "none",
                        }}
                      >
                        {selected ? (
                          <>
                            <Box
                              sx={{
                                px: 2,
                                pt: { xs: 1.5, sm: 2 },
                                pb: 1,
                                bgcolor: "background.paper",
                              }}
                            >
                              <Stack
                                direction="row"
                                justifyContent="space-between"
                                alignItems="center"
                                spacing={1.5}
                              >
                                <Typography
                                  variant="h6"
                                  sx={{
                                    overflowWrap: "anywhere",
                                    fontSize: 19,
                                    lineHeight: 1.35,
                                    flex: 1,
                                    minWidth: 0,
                                  }}
                                >
                                  {selected.test_name}
                                </Typography>
                                <ReportScopeControls
                                  key={`${documentId}-${report.comparison_id}-${selected.requirement_id}`}
                                  documentId={documentId}
                                  report={report}
                                  requirement={selected}
                                  onSaved={scopeSaved}
                                />
                              </Stack>
                              <Stack
                                direction="row"
                                alignItems="center"
                                useFlexGap
                                flexWrap="wrap"
                                columnGap={1.5}
                                rowGap={0.5}
                                sx={{ mt: 1 }}
                              >
                                <Chip
                                  size="small"
                                  sx={statusStyle(selected.comparison.status)}
                                  label={
                                    resultLabel(selected.comparison.status)
                                      .label
                                  }
                                />

                                {!isExcludedFromReport(selected) && (
                                  <ComparisonCheckSummary
                                    label="Comparison checks"
                                    checks={selected.comparison.checks.filter(
                                      (check) => !selectedHandled.has(check),
                                    )}
                                    onOpenIssues={(trigger) =>
                                      showTestIssues(selected, trigger)
                                    }
                                  />
                                )}
                                {selectedHandled.size > 0 && (
                                  <Button
                                    size="small"
                                    onClick={(event) =>
                                      showTestIssues(
                                        selected,
                                        event.currentTarget,
                                        true,
                                      )
                                    }
                                  >
                                    {selectedHandled.size} handled
                                  </Button>
                                )}
                              </Stack>
                            </Box>
                            <Box
                              component="section"
                              aria-label="Source and lab details"
                              sx={{
                                px: 2,
                                pb: 1,
                                borderBottom: "1px solid",
                                borderColor: "divider",
                              }}
                            >
                              <Stack
                                direction="row"
                                gap={1.25}
                                alignItems="center"
                                useFlexGap
                                flexWrap="wrap"
                              >
                                {["needs_attention", "needs_review"].includes(
                                  selected.source_review_state,
                                ) && (
                                  <Typography
                                    variant="caption"
                                    fontWeight={600}
                                    color="warning.dark"
                                  >
                                    Source check needed
                                  </Typography>
                                )}
                                {detailActions.map((action) => (
                                  <Tooltip
                                    key={action.label}
                                    title={action.description}
                                    describeChild
                                  >
                                    <Button
                                      component={RouterLink}
                                      to={action.to}
                                      size="small"
                                      startIcon={
                                        action.to.startsWith(
                                          "/specifications?",
                                        ) ? (
                                          <DescriptionOutlinedIcon fontSize="small" />
                                        ) : (
                                          <ScienceOutlinedIcon fontSize="small" />
                                        )
                                      }
                                      sx={{
                                        px: 0.5,
                                        minHeight: 30,
                                        fontSize: 13,
                                        fontWeight: 500,
                                      }}
                                    >
                                      {action.label}
                                    </Button>
                                  </Tooltip>
                                ))}
                                {canDraftCapability(selected) &&
                                  addCapabilityAction(selected)}
                              </Stack>
                            </Box>
                            {selected.comparison.status !== "excluded" ? (
                              <ReportDimensions
                                key={`${currentManualKey}:${selectedKey}:${view.filter}`}
                                findingRef={finding}
                                documentId={documentId}
                                attentionOnly={view.filter === "attention"}
                                focusCheck={focusCheck}
                                focusRef={issueRow}
                                requirement={selected}
                                renderCheckActions={(check) =>
                                  findingActions(selected, check)
                                }
                                reasonSources={
                                  report.explanation_sources?.[
                                    selected.requirement_id
                                  ]
                                }
                                expanded={expanded[selectedKey] ?? {}}
                                onToggle={(group, open) =>
                                  setExpanded((current) => ({
                                    ...current,
                                    [selectedKey]: {
                                      ...current[selectedKey],
                                      [group]: open,
                                    },
                                  }))
                                }
                              />
                            ) : (
                              <Typography
                                variant="body2"
                                color="text.secondary"
                                sx={{ px: 2.5, pb: 2 }}
                              >
                                This test is outside the report's active scope.
                                Its source requirements remain saved.
                              </Typography>
                            )}
                          </>
                        ) : (
                          <Stack
                            alignItems="center"
                            justifyContent="center"
                            sx={{ minHeight: 320, height: "100%", p: 3 }}
                          >
                            <Typography variant="subtitle1">
                              {query
                                ? "No matching tests in this view"
                                : view.filter === "attention"
                                  ? "No tests need attention"
                                  : "No tests in this view"}
                            </Typography>
                            <Typography
                              variant="body2"
                              color="text.secondary"
                              sx={{ mt: 0.75, textAlign: "center" }}
                            >
                              {matchingElsewhere
                                ? `${matchingElsewhere} ${matchingElsewhere === 1 ? "test matches" : "tests match"} your search in All tests.`
                                : query
                                  ? "Try a different test name or method."
                                  : view.filter === "attention"
                                    ? "You can still inspect every test in All tests."
                                    : "Choose All tests to see the rest of this report."}
                            </Typography>
                            <Button
                              sx={{ mt: 1 }}
                              onClick={() => {
                                changeView(
                                  query && !matchingElsewhere
                                    ? { query: "" }
                                    : { filter: "all" },
                                );
                                requestAnimationFrame(() =>
                                  document
                                    .querySelector<HTMLElement>(
                                      "[data-report-focus]",
                                    )
                                    ?.focus({ preventScroll: true }),
                                );
                              }}
                            >
                              {matchingElsewhere
                                ? "Show matching tests"
                                : query
                                  ? "Clear search"
                                  : "Show all tests"}
                            </Button>
                          </Stack>
                        )}
                      </Box>
                      {selected && (
                        <ReportAssessmentReview
                          key={`${report.comparison_id}-${selected.requirement_id}`}
                          documentId={documentId}
                          report={report}
                          requirement={selected}
                          onSaved={applyManualReview}
                          onViewCheck={inspectInComparison}
                        />
                      )}
                    </Paper>
                    {!desktopPreview && testNavigator}
                  </Box>
                </>
              )}
              {issuesVisited && (
                <Box
                  hidden={tab !== "issues"}
                  sx={{
                    display: tab === "issues" ? "flex" : "none",
                    flexDirection: "column",
                    minHeight: 0,
                    flex: 1,
                  }}
                >
                  <ReportIssues
                    key={`${issueSnapshot}:${issueEntry.visit}`}
                    initialBucket={
                      issueEntry.snapshot === issueSnapshot &&
                      issueEntry.handled
                        ? "handled"
                        : "open"
                    }
                    initialTest={
                      issueEntry.snapshot === issueSnapshot
                        ? issueEntry.test
                        : ""
                    }
                    report={report}
                    renderCheckActions={findingActions}
                    onInspect={inspectInComparison}
                  />
                </Box>
              )}
              {tab === "report" && (
                <Box
                  sx={{
                    minHeight: 0,
                    flex: 1,
                    display: "flex",
                    flexDirection: "column",
                    overflow: { md: "hidden" },
                  }}
                >
                  <Paper
                    variant="outlined"
                    sx={{
                      p: { xs: 1.5, md: 2 },
                      minHeight: 0,
                      flex: 1,
                      display: "flex",
                      flexDirection: "column",
                    }}
                  >
                    <Stack
                      direction={{ xs: "column", sm: "row" }}
                      justifyContent="space-between"
                      alignItems={{ sm: "center" }}
                      spacing={2}
                      sx={{ mb: 2, flexShrink: 0 }}
                    >
                      <Box>
                        <Typography variant="h6">Draft gap report</Typography>
                        <Typography variant="body2" color="text.secondary">
                          Includes the latest saved review decisions in this
                          report.
                        </Typography>
                      </Box>
                      <Stack
                        direction="row"
                        gap={1}
                        useFlexGap
                        flexWrap="wrap"
                        alignItems="center"
                      >
                        <Button
                          component="a"
                          href={`${reportBase}/pdf?download=true`}
                          download
                          variant="contained"
                          startIcon={<DownloadRoundedIcon />}
                        >
                          Download PDF
                        </Button>
                        {report.export_snapshot_id && (
                          <Button
                            variant="outlined"
                            startIcon={<DescriptionOutlinedIcon />}
                            onClick={openReviewSummary}
                          >
                            Review summary &amp; CSV
                          </Button>
                        )}
                        <Button
                          component="a"
                          href={`${reportBase}/json`}
                          download
                          variant="text"
                        >
                          JSON
                        </Button>
                      </Stack>
                    </Stack>
                    {snapshot.error && (
                      <Alert
                        severity="error"
                        sx={{ mb: 2 }}
                        action={
                          <Button onClick={snapshot.refresh}>Retry</Button>
                        }
                      >
                        {snapshot.error}
                      </Alert>
                    )}
                    <PdfPageViewer
                      title="Report preview"
                      imageUrl={pageImage}
                      alt={`Gap report page ${page}`}
                      loading={pageLoading}
                      error={pageError}
                      documentUrl={`${reportBase}/pdf`}
                      documentLabel="Open report PDF"
                      height={desktopPreview ? "100%" : "70dvh"}
                      initialFit="page"
                      navigation={
                        <Stack direction="row" alignItems="center" spacing={1}>
                          <Button
                            size="small"
                            aria-label="Previous report page"
                            disabled={page <= 1}
                            onClick={() => setPage((value) => value - 1)}
                            startIcon={<ChevronLeftRoundedIcon />}
                          >
                            Previous
                          </Button>
                          <Typography
                            variant="body2"
                            sx={{ whiteSpace: "nowrap" }}
                          >
                            Page {page} of {pages}
                          </Typography>
                          <Button
                            size="small"
                            aria-label="Next report page"
                            disabled={page >= pages}
                            onClick={() => setPage((value) => value + 1)}
                            endIcon={<ChevronRightRoundedIcon />}
                          >
                            Next
                          </Button>
                        </Stack>
                      }
                    />
                  </Paper>
                </Box>
              )}
            </>
          )}
        </>
      )}
      {report &&
        question &&
        question.assessmentKey === currentManualKey &&
        report.requirements.some(
          (test) =>
            test.requirement_id === question.requirementId &&
            !isExcludedFromReport(test),
        ) && (
          <CustomerClarifications
            documentId={documentId}
            report={report}
            requirementId={question.requirementId}
            findingQuestion={{
              index: question.index,
              onClose: closeFindingQuestion,
            }}
            onSaved={(updated, kind) => {
              applyManualReview(updated);
              setNotice(
                kind === "customer_reply"
                  ? "Customer reply saved."
                  : "Question saved in Customer clarifications for this test.",
              );
            }}
          />
        )}
      <Snackbar
        open={Boolean(notice)}
        autoHideDuration={6500}
        onClose={() => setNotice("")}
        message={notice}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
      />
    </Box>
  );
}
