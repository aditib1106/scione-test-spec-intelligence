import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Box,
  Button,
  Drawer,
  ToggleButton,
  ToggleButtonGroup,
  IconButton,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import FileDownloadOutlinedIcon from "@mui/icons-material/FileDownloadOutlined";
import ExpandMoreRoundedIcon from "@mui/icons-material/ExpandMoreRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import ChevronLeftRoundedIcon from "@mui/icons-material/ChevronLeftRounded";
import ChevronRightRoundedIcon from "@mui/icons-material/ChevronRightRounded";
import FilterListRoundedIcon from "@mui/icons-material/FilterListRounded";
import { identifierMatcher } from "../identifierSearch";
import { canRecordCustomerQuestion } from "../manualReviewVersions";
import {
  groupSharedWording,
  issueCsv,
  issueLabels,
  reportIssues,
  type Issue,
  type IssueEntry,
} from "../reportIssues";
import { dispositionLabel, isHandled } from "../checkDispositions";
import { reviewUrl } from "../specificationLinks";
import type {
  ComparisonCheck,
  ComparisonData,
  ComparisonRequirement,
} from "../comparisonTypes";
import {
  explanationText,
  isGenericCheckLabel,
  ReportCheckDetails,
} from "./ReportDimensions";
import "./ReportIssues.css";

const pageSize = 10;

type OpenCheck = (issue: Issue, button: HTMLButtonElement) => void;

function CheckRow({
  issue,
  rowAction,
  onExplain,
  sharedQuote,
}: {
  issue: Issue;
  rowAction: string;
  onExplain: OpenCheck;
  sharedQuote?: string;
}) {
  const { check, requirement } = issue;
  const requested =
    check.requested?.trim() || check.requirement_claim?.raw_text?.trim();
  const useWording = Boolean(requested) && isGenericCheckLabel(check.label);
  const title = useWording ? requested : check.label;
  const stage = check.stage?.replaceAll("_", " ");
  const context = [
    ...new Set(
      [
        !sharedQuote && stage !== "general" && stage,
        check.requirement_claim?.sequence != null &&
          `Step ${check.requirement_claim.sequence}`,
        check.requirement_claim?.configuration,
        check.requirement_claim?.source_context,
      ].filter(
        (value) =>
          value &&
          (!sharedQuote ||
            (String(value).trim().toLowerCase() !== stage?.toLowerCase() &&
              value !== sharedQuote)),
      ),
    ),
  ].join(" · ");
  return (
    <tr className="issue-check">
      <td className="issue-request">
        <strong className={useWording ? "issue-wording" : undefined}>
          {sharedQuote && title === sharedQuote ? check.label : title}
        </strong>
        {context && <span className="issue-meta">{context}</span>}
        {!useWording && requested !== sharedQuote && (
          <span className="issue-preview">
            {requested || "No requirement wording recorded"}
          </span>
        )}
      </td>
      <td className="issue-finding">
        <strong data-issue-type={issue.type}>{issueLabels[issue.type]}</strong>
        <span className="issue-preview">
          {issue.type === "gap" && check.declared?.trim()
            ? `Lab declaration · ${check.declared}`
            : explanationText(check.reason)}
        </span>
        {issue.followUp && (
          <span className="issue-disposition">
            {dispositionLabel(issue.followUp)}
          </span>
        )}
      </td>
      <td className="issue-action">
        <Button
          size="small"
          aria-label={`${rowAction}: ${title} for ${requirement.test_name}`}
          onClick={(e) => onExplain(issue, e.currentTarget)}
        >
          {rowAction}
        </Button>
      </td>
    </tr>
  );
}

/** Consecutive single findings retain their test header and ordering. */
function pageSections(entries: IssueEntry[]) {
  const sections: (
    { singles: Issue[] } | Extract<IssueEntry, { passage: unknown }>
  )[] = [];
  for (const entry of entries) {
    const last = sections.at(-1);
    if ("passage" in entry) sections.push(entry);
    else if (
      last &&
      "singles" in last &&
      last.singles[0].requirement === entry.issue.requirement
    )
      last.singles.push(entry.issue);
    else sections.push({ singles: [entry.issue] });
  }
  return sections;
}

function SharedWordingRows({
  documentId,
  passage,
  rowAction,
  onExplain,
}: {
  documentId: string;
  passage: Extract<IssueEntry, { passage: unknown }>["passage"];
  rowAction: string;
  onExplain: OpenCheck;
}) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const byTest = new Map<ComparisonRequirement, Issue[]>();
  for (const issue of passage.issues) {
    const group = byTest.get(issue.requirement);
    if (group) group.push(issue);
    else byTest.set(issue.requirement, [issue]);
  }
  const groups = [...byTest.values()];
  return (
    <>
      <tbody className="issue-shared">
        <tr>
          <td colSpan={3}>
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={
                expanded
                  ? groups.map((_, index) => `${detailsId}-${index}`).join(" ")
                  : undefined
              }
              className="issue-passage"
              onClick={() => setExpanded(!expanded)}
            >
              <ExpandMoreRoundedIcon aria-hidden="true" />
              <span>
                <span className="issue-passage-label">
                  Shared wording · PDF page {passage.page}
                  {passage.stage !== "general" &&
                    ` · ${passage.stage.replaceAll("_", " ")}`}
                </span>
                <span className="issue-passage-quote">{passage.quote}</span>
                <span className="issue-passage-count">
                  {passage.testCount} tests · {passage.issues.length} checks
                </span>
              </span>
            </button>
            {expanded && (
              <a
                className="issue-source-link"
                target="_blank"
                rel="noopener noreferrer"
                href={reviewUrl(
                  documentId,
                  passage.issues[0].requirement.requirement_id,
                  passage.page,
                )}
              >
                Open PDF page {passage.page}
              </a>
            )}
          </td>
        </tr>
      </tbody>
      {expanded &&
        groups.map((issues, index) => {
          const { requirement, methods } = issues[0];
          return (
            <tbody
              className="issue-passage-children"
              id={`${detailsId}-${index}`}
              key={requirement.requirement_id}
              aria-label={`${requirement.test_name} checks for shared wording on PDF page ${passage.page}`}
            >
              <tr className="issue-group">
                <th colSpan={3} scope="rowgroup">
                  <div className="issue-group-label">
                    <strong>{requirement.test_name}</strong>
                    <span className="issue-meta">
                      {methods.join(" · ") || "No method recorded"}
                    </span>
                  </div>
                </th>
              </tr>
              {issues.map((issue) => (
                <CheckRow
                  key={issue.key}
                  issue={issue}
                  rowAction={rowAction}
                  onExplain={onExplain}
                  sharedQuote={passage.quote}
                />
              ))}
            </tbody>
          );
        })}
    </>
  );
}

export default function ReportIssues({
  report,
  onInspect,
  renderCheckActions,
  initialTest = "",
  initialBucket = "open",
}: {
  initialTest?: string;
  initialBucket?: "open" | "handled";
  renderCheckActions: (
    requirement: ComparisonRequirement,
    check: ComparisonCheck,
  ) => ReactNode;
  report: ComparisonData;
  onInspect: (requirementId: string, check: ComparisonCheck) => void;
}) {
  const rowAction = canRecordCustomerQuestion(report)
    ? "Review check"
    : "View check";
  const issues = useMemo(() => reportIssues(report), [report]);
  const methods = useMemo(
    () =>
      Array.from(new Set(issues.flatMap((issue) => issue.methods))).sort(
        (a, b) => a.localeCompare(b),
      ),
    [issues],
  );
  const [bucket, setBucket] = useState<"open" | "handled">(initialBucket);
  const handledCount = issues.filter((issue) =>
    isHandled(issue.followUp),
  ).length;
  const showingHandled = bucket === "handled" && handledCount > 0;
  useEffect(() => {
    if (!handledCount) setBucket("open");
  }, [handledCount]);
  const queue = issues.filter(
    (issue) => isHandled(issue.followUp) === showingHandled,
  );
  const [type, setType] = useState("");
  const [method, setMethod] = useState("");
  const tests = useMemo(
    () => [...new Set(issues.map((issue) => issue.requirement))],
    [issues],
  );
  const [testId, setTestId] = useState(initialTest);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersId = useId();
  const pager = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [selectedKey, setSelectedKey] = useState("");
  const trigger = useRef<HTMLButtonElement | null>(null);
  const scrollArea = useRef<HTMLDivElement>(null);

  const search = query.trim().toLocaleLowerCase();
  const methodMatches = identifierMatcher(search);
  const filterCount = [testId, type, method].filter(Boolean).length;
  const filtered = queue.filter((issue) => {
    if (testId && issue.requirement.requirement_id !== testId) return false;
    if (type && issue.type !== type) return false;
    if (method === "none" && issue.methods.length) return false;
    if (
      method.startsWith("method:") &&
      !issue.methods.includes(method.slice(7))
    )
      return false;
    return (
      !search ||
      [
        issue.requirement.test_name,
        issue.check.label,
        issue.check.requested,
        issue.check.requirement_claim?.raw_text,
        ...(showingHandled
          ? [dispositionLabel(issue.followUp), issue.followUp?.note]
          : []),
        ...issue.methods,
      ].some((value) => value?.toLocaleLowerCase().includes(search)) ||
      issue.methods.some(methodMatches)
    );
  });
  const entries = groupSharedWording(filtered);
  const hasShared = entries.length < filtered.length;
  const pageCount = Math.ceil(entries.length / pageSize);
  const currentPage = Math.min(page, pageCount || 1);
  const first = (currentPage - 1) * pageSize;
  const visible = entries.slice(first, first + pageSize);
  const sections = pageSections(visible);
  const selected = issues.find((issue) => issue.key === selectedKey);

  function showPage(next: number) {
    setPage(next);
    scrollArea.current?.scrollTo({ top: 0 });
  }
  function clearFilters() {
    setTestId("");
    setType("");
    setMethod("");
    setQuery("");
    showPage(1);
  }
  function showExplanation(issue: Issue, button: HTMLButtonElement) {
    trigger.current = button;
    setSelectedKey(issue.key);
  }
  function exportFilteredChecks() {
    const url = URL.createObjectURL(
      new Blob([issueCsv(report, filtered)], {
        type: "text/csv;charset=utf-8",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `scione-${showingHandled ? "handled" : "open"}-checks-${report.comparison_id}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function closeExplanation() {
    setSelectedKey("");
    requestAnimationFrame(() =>
      (trigger.current?.isConnected ? trigger.current : pager.current)?.focus({
        preventScroll: true,
      }),
    );
  }

  const selectedTest = tests.find((test) => test.requirement_id === testId);
  function turnPage(next: number) {
    showPage(Math.max(1, Math.min(next, pageCount)));
    if (window.matchMedia("(max-width: 899px)").matches) {
      requestAnimationFrame(() => {
        const list = scrollArea.current;
        const bar = pager.current;
        if (!list || !bar) return;
        const offset =
          list.getBoundingClientRect().top - bar.getBoundingClientRect().bottom;
        if (offset < -1) window.scrollBy({ top: offset, behavior: "instant" });
      });
    }
  }
  return (
    <Paper
      component="section"
      aria-label="Open issues"
      variant="outlined"
      className="report-issues"
    >
      {issues.length > 0 && (
        <>
          <div className="issue-controls">
            <div className="issue-filters">
              <TextField
                className="issue-search"
                size="small"
                type="search"
                label={
                  showingHandled
                    ? "Search test, outcome or note"
                    : "Search test or item"
                }
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  showPage(1);
                }}
              />
              <Button
                className="issue-filter-toggle"
                variant="outlined"
                size="small"
                startIcon={<FilterListRoundedIcon />}
                aria-label="Filter checks"
                aria-expanded={filtersOpen}
                aria-controls={filtersId}
                onClick={() => setFiltersOpen((open) => !open)}
              >
                Filters{filterCount > 0 ? ` (${filterCount})` : ""}
              </Button>
              <div
                id={filtersId}
                data-expanded={filtersOpen}
                className="issue-selects"
              >
                <TextField
                  select
                  size="small"
                  label="Test item"
                  value={testId}
                  slotProps={{
                    select: { native: true },
                    inputLabel: { shrink: true },
                  }}
                  onChange={(event) => {
                    setTestId(event.target.value);
                    showPage(1);
                  }}
                >
                  <option value="">All tests</option>
                  {tests.map((test) => (
                    <option
                      key={test.requirement_id}
                      value={test.requirement_id}
                    >
                      {test.test_name}
                    </option>
                  ))}
                  {testId && !selectedTest && (
                    <option value={testId}>Previously selected test</option>
                  )}
                </TextField>
                <TextField
                  select
                  size="small"
                  label="Method"
                  value={method}
                  slotProps={{
                    select: { native: true },
                    inputLabel: { shrink: true },
                  }}
                  onChange={(event) => {
                    setMethod(event.target.value);
                    showPage(1);
                  }}
                >
                  <option value="">All methods</option>
                  {methods.map((value) => (
                    <option key={value} value={`method:${value}`}>
                      {value}
                    </option>
                  ))}
                  {issues.some((issue) => issue.methods.length === 0) && (
                    <option value="none">No method recorded</option>
                  )}
                </TextField>
                <TextField
                  select
                  size="small"
                  label="Issue type"
                  value={type}
                  slotProps={{
                    select: { native: true },
                    inputLabel: { shrink: true },
                  }}
                  onChange={(event) => {
                    setType(event.target.value);
                    showPage(1);
                  }}
                >
                  <option value="">All issue types</option>
                  {Object.entries(issueLabels).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </TextField>
              </div>
            </div>
            {!filtersOpen && filterCount > 0 && (
              <div className="issue-filter-summary">
                {[
                  selectedTest?.test_name,
                  method === "none" ? "No method recorded" : method.slice(7),
                  issueLabels[type as Issue["type"]],
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            )}
          </div>
          <div className="issue-index" ref={pager} tabIndex={-1}>
            <div className="issue-count">
              {handledCount > 0 && (
                <ToggleButtonGroup
                  size="small"
                  exclusive
                  value={showingHandled ? "handled" : "open"}
                  aria-label="Follow-up status"
                  onChange={(_, value: "open" | "handled" | null) => {
                    if (value) {
                      setBucket(value);
                      showPage(1);
                    }
                  }}
                >
                  <ToggleButton value="open">
                    Open ({issues.length - handledCount})
                  </ToggleButton>
                  <ToggleButton value="handled">
                    Handled ({handledCount})
                  </ToggleButton>
                </ToggleButtonGroup>
              )}
              <Typography variant="body2" role="status">
                {pageCount > 1 &&
                  !hasShared &&
                  `${first + 1}–${first + visible.length} of `}
                <strong>{filtered.length}</strong>{" "}
                {showingHandled ? "handled" : "open"}{" "}
                {filtered.length === 1 ? "check" : "checks"}
                {filtered.length < queue.length && (
                  <span className="issue-total"> · {queue.length} total</span>
                )}
              </Typography>
              {(filterCount > 0 || query) && (
                <Button size="small" onClick={clearFilters}>
                  Clear filters
                </Button>
              )}
            </div>
            <div className="issue-page-tools">
              {filtered.length > 0 && (
                <Button
                  size="small"
                  startIcon={<FileDownloadOutlinedIcon />}
                  onClick={exportFilteredChecks}
                  aria-label="Export filtered checks as CSV"
                >
                  Export CSV
                </Button>
              )}
              {filtered.length > 0 &&
                (pageCount > 1 ? (
                  <nav className="issue-pager" aria-label="Open issue pages">
                    <Button
                      size="small"
                      variant="outlined"
                      aria-label="Previous page of open checks"
                      disabled={currentPage === 1}
                      startIcon={<ChevronLeftRoundedIcon />}
                      onClick={() => turnPage(currentPage - 1)}
                    >
                      Previous
                    </Button>
                    <select
                      aria-label="Issue page"
                      value={currentPage}
                      onChange={(event) => turnPage(Number(event.target.value))}
                    >
                      {Array.from({ length: pageCount }, (_, i) => (
                        <option key={i + 1} value={i + 1}>
                          Page {i + 1} of {pageCount}
                        </option>
                      ))}
                    </select>
                    <Button
                      size="small"
                      variant="outlined"
                      aria-label="Next page of open checks"
                      disabled={currentPage === pageCount}
                      endIcon={<ChevronRightRoundedIcon />}
                      onClick={() => turnPage(currentPage + 1)}
                    >
                      Next
                    </Button>
                  </nav>
                ) : (
                  <span className="issue-single-page">Page 1 of 1</span>
                ))}
            </div>
          </div>
        </>
      )}
      {visible.length ? (
        <div className="issue-scroll" ref={scrollArea}>
          <table
            aria-label={
              showingHandled
                ? "Handled requirement checks"
                : "Open requirement checks"
            }
            className="issue-table"
          >
            <thead>
              <tr>
                <th scope="col">Customer requirement</th>
                <th scope="col">Issue</th>
                <th scope="col">Details</th>
              </tr>
            </thead>
            {sections.map((section) => {
              if ("passage" in section)
                return (
                  <SharedWordingRows
                    key={section.passage.key}
                    documentId={report.document.document_id}
                    passage={section.passage}
                    rowAction={rowAction}
                    onExplain={showExplanation}
                  />
                );
              const group = section.singles;
              return (
                <tbody key={group[0].key}>
                  <tr className="issue-group">
                    <th colSpan={3} scope="rowgroup">
                      <div className="issue-group-label">
                        <strong>{group[0].requirement.test_name}</strong>
                        <span className="issue-meta">
                          {group[0].methods.join(" · ") || "No method recorded"}
                        </span>
                      </div>
                    </th>
                  </tr>
                  {group.map((issue) => (
                    <CheckRow
                      key={issue.key}
                      issue={issue}
                      rowAction={rowAction}
                      onExplain={showExplanation}
                    />
                  ))}
                </tbody>
              );
            })}
          </table>
        </div>
      ) : (
        <Box sx={{ p: 3, textAlign: "center" }}>
          <Typography variant="body2">
            {queue.length
              ? `No ${showingHandled ? "handled" : "open"} checks match these filters.`
              : handledCount
                ? "All findings have a recorded outcome."
                : "No open requirement checks in this report."}
          </Typography>
        </Box>
      )}
      {selected && (
        <Drawer
          anchor="right"
          open
          onClose={closeExplanation}
          slotProps={{
            paper: {
              role: "dialog",
              "aria-modal": true,
              "aria-label": `Reason for ${selected.check.label}`,
              sx: {
                width: { xs: "100%", sm: 510 },
                maxWidth: "100%",
                overflow: "hidden",
              },
            },
          }}
          ModalProps={{ disableRestoreFocus: true }}
        >
          <Stack
            direction="row"
            alignItems="flex-start"
            justifyContent="space-between"
            gap={1}
            sx={{
              px: 2.5,
              py: 1.5,
              bgcolor: "#f6f8fb",
              borderBottom: "1px solid",
              borderColor: "divider",
            }}
          >
            <Box sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
              <Typography component="h2" variant="h6">
                Why this result?
              </Typography>
              <button
                type="button"
                className="finding-test-link"
                aria-label="View test comparison"
                title="View test comparison"
                onClick={() => {
                  setSelectedKey("");
                  onInspect(
                    selected.requirement.requirement_id,
                    selected.check,
                  );
                }}
              >
                <span>{selected.requirement.test_name}</span>
                <ChevronRightRoundedIcon
                  fontSize="inherit"
                  aria-hidden="true"
                />
              </button>
            </Box>
            <IconButton
              aria-label="Close explanation"
              onClick={closeExplanation}
            >
              <CloseRoundedIcon fontSize="small" />
            </IconButton>
          </Stack>
          <ReportCheckDetails
            documentId={report.document.document_id}
            requirementId={selected.requirement.requirement_id}
            checks={[selected.check]}
            renderCheckActions={(check) =>
              renderCheckActions(selected.requirement, check)
            }
            reasonSources={
              report.explanation_sources?.[selected.requirement.requirement_id]
            }
          />
        </Drawer>
      )}
    </Paper>
  );
}
