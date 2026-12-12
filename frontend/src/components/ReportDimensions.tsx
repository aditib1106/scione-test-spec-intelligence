import { Link as RouterLink } from "react-router-dom";
import { reviewUrl } from "../specificationLinks";
import {
  Fragment,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Box,
  Button,
  ButtonBase,
  Chip,
  IconButton,
  Popover,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import ContrastRoundedIcon from "@mui/icons-material/ContrastRounded";
import ChevronRightRoundedIcon from "@mui/icons-material/ChevronRightRounded";
import HelpOutlineRoundedIcon from "@mui/icons-material/HelpOutlineRounded";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import type {
  ComparisonCheck,
  ComparisonRequirement,
  ReasonSource,
} from "../comparisonTypes";
import type { PopoverActions } from "@mui/material";
import ComparisonCheckSummary from "./ComparisonCheckSummary";
import "./ReportDimensions.css";

export type ReportDimension = "method" | "condition" | "criterion";
type ResultState = "match" | "partial" | "gap" | "unknown" | "note" | "empty";

export function isGenericCheckLabel(label: string) {
  return /^(?:source detail|unstructured requirement|customer condition|customer criteri(?:on|a))$/i.test(
    label.trim(),
  );
}

const resultStyles = {
  match: { label: "Match", color: "#24745a", background: "#eaf5ee" },
  partial: { label: "Partial match", color: "#815112", background: "#fff2d7" },
  gap: { label: "Gap", color: "#b34552", background: "#fdecef" },
  unknown: {
    label: "Needs information",
    color: "#315c9f",
    background: "#edf3fd",
  },
  note: { label: "Note", color: "#64748b", background: "#f0f3f7" },
  empty: { label: "Not specified", color: "#64748b", background: "#f0f3f7" },
};
const groups = [
  { key: "condition", label: "Condition", accessibleLabel: "Conditions" },
  {
    key: "criterion",
    label: "Test specification",
    accessibleLabel: "Test specification",
  },
] as const;

export function reportDimension(check: ComparisonCheck): ReportDimension {
  if (
    check.kind === "method" ||
    ["method", "test_method"].includes(check.parameter_id ?? "")
  )
    return "method";
  if (/criter|report|measurement/.test(check.kind)) return "criterion";
  // Source questions and workflow notes must remain available for review.
  return "condition";
}

function groupState(checks: ComparisonCheck[]): ResultState {
  const hasGap = checks.some((check) => check.status === "gap");
  const hasMatch = checks.some((check) => check.status === "supported");
  if (hasGap) return hasMatch ? "partial" : "gap";
  if (checks.some((check) => check.status === "unknown")) return "unknown";
  if (hasMatch) return "match";
  return checks.length ? "note" : "empty";
}

function checkState(check: ComparisonCheck): ResultState {
  if (check.status === "supported") return "match";
  if (check.status === "gap") return "gap";
  if (check.status === "unknown") return "unknown";
  return "note";
}

export function explanationText(reason: string) {
  if (!reason?.trim())
    return "No assessment reason was recorded for this check.";
  const validationMessages: Record<string, string> = {
    "A condition cannot stand in for a specimen acceptance criterion.":
      "The cited condition describes how to run the test. Check the test specification for the result the specimen must meet.",
    "A specimen criterion cannot become administrative or descriptive context.":
      "This test specification describes a result the specimen must meet. Keep it with the test requirements.",
    "Execution conditions, specimen criteria, and reporting capability have different roles.":
      "Check that both entries describe the same test condition, required result or reporting capability.",
    "Numeric capability requires a typed value or range; prose is retained for review.":
      "The lab has a numerical range, but the customer requirement is recorded as text. Check the specification for a value to compare.",
    "Semantic scope cannot equate explicit distinct phases.":
      "The customer requirement and this lab entry apply to different test stages.",
    "Semantic scope cannot merge distinct configurations.":
      "The customer requirement and this lab entry use different test setups.",
    "Semantic scope cannot change an explicit step sequence.":
      "The customer requirement and this lab entry refer to different test steps.",
    "Semantic scope cannot change medium, layer or location.":
      "The customer requirement and this lab entry refer to different materials, layers or measurement locations.",
    "Semantic scope cannot supply a missing setup identifier.":
      "The lab entry does not identify the setup required by the customer.",
    "Linked declarations use different parameter policies.":
      "The selected lab entries describe different measurements and cannot be combined for this requirement.",
    "The source fact has not been normalized reliably; semantic correspondence does not repair or replace source facts.":
      "Clarify the extracted requirement before comparing it with the lab's capability.",
  };
  if (validationMessages[reason]) return validationMessages[reason];
  if (
    reason ===
    "The stage, subject, source context, sequence or configuration is not equivalent."
  )
    return "Check whether this lab record applies to the requested conditions and test stage.";
  return reason
    .split(" Wording correspondence uses")[0]
    .replace(/^req_\d+:\s*/i, "");
}

function reasonAuthor(
  check: ComparisonCheck,
  source?: ReasonSource,
): "AI" | "System" | "AI-assisted" | null {
  if (source === "system") return "System";
  if (source === "ai") return "AI";
  if (source === "ai_assisted") return "AI-assisted";
  if (
    (check.comparison_metadata ?? []).some(
      (entry) =>
        entry.semantic_inference &&
        !!entry.reason &&
        entry.reason.trim() === check.reason?.trim(),
    )
  )
    return "AI";
  if (
    [
      "deterministic_exact_fields",
      "deterministic_literal_text",
      "source_optional_route_policy",
    ].includes(check.comparison_basis ?? "") ||
    check.comparison_metadata?.some((entry) => entry.numeric_evaluation) ||
    new Set([
      "The requested setting or range is covered by this lab declaration in the same context.",
      "The request exceeds this lab declaration's stated range in the same context.",
      "The lab has not declared a complete selectable or reportable range.",
      "The lab has no declaration for this parameter in the requested stage.",
      "The requested test/method is present in the selected lab declaration.",
      "The requested test/method is not listed by this lab.",
      "The requested test/method still needs an identity decision.",
    ]).has(explanationText(check.reason))
  )
    return "System";
  return null;
}

function AuthorBadge({ label }: { label: "AI" | "System" | "AI-assisted" }) {
  return (
    <Chip
      size="small"
      label={label}
      sx={{
        height: 21,
        fontSize: 10.5,
        fontWeight: 650,
        bgcolor: label === "System" ? "#eef1f5" : "#eaf0fc",
        color: label === "System" ? "#556477" : "#315b96",
        "& .MuiChip-label": { px: 0.8 },
      }}
    />
  );
}

function ResultBadge({ state }: { state: ResultState }) {
  const style = resultStyles[state];
  const icon =
    state === "match" ? (
      <CheckRoundedIcon />
    ) : state === "gap" ? (
      <CloseRoundedIcon />
    ) : state === "partial" ? (
      <ContrastRoundedIcon />
    ) : state === "unknown" ? (
      <HelpOutlineRoundedIcon />
    ) : undefined;
  return (
    <Chip
      size="small"
      icon={icon}
      label={style.label}
      sx={{
        height: "auto",
        minHeight: 28,
        maxWidth: "100%",
        borderRadius: "6px",
        bgcolor: style.background,
        color: style.color,
        fontSize: 12,
        fontWeight: 650,
        "& .MuiChip-label": { whiteSpace: "normal", py: 0.5, px: 1 },
        "& .MuiChip-icon": { color: "inherit", fontSize: 17, ml: 0.75 },
      }}
    />
  );
}

export function contextLabel(
  check: ComparisonCheck,
  siblings: ComparisonCheck[],
  sectionStage?: string | null,
) {
  const phase =
    !check.stage || ["general", "measurement"].includes(check.stage)
      ? ""
      : check.stage.replaceAll("_", " ");
  const claim = check.requirement_claim;
  const step = claim?.sequence ? `Step ${claim.sequence}` : "";
  const temperatures =
    claim?.sequence && check.parameter_id !== "temperature"
      ? [
          ...new Set(
            siblings
              .filter(
                (other) =>
                  other.parameter_id === "temperature" &&
                  other.stage === check.stage &&
                  other.requirement_claim?.sequence === claim.sequence &&
                  (other.requirement_claim?.configuration ?? null) ===
                    (claim.configuration ?? null),
              )
              .map((other) => other.requested),
          ),
        ]
      : [];
  const sourceContext = claim?.source_context?.trim();
  const fold = (value: string) =>
    value.toLocaleLowerCase().replaceAll("_", " ").replace(/\s+/g, " ").trim();
  const redundantContext =
    sourceContext &&
    (fold(sourceContext).replace(/^measured /, "") === fold(check.label) ||
      fold(sourceContext) === `during ${fold(phase)}` ||
      fold(sourceContext) === fold(phase));
  return [
    ...new Set(
      [
        check.stage === sectionStage ? "" : phase,
        step,
        temperatures.length === 1 ? temperatures[0] : "",
        claim?.configuration,
        redundantContext ? "" : sourceContext,
      ].filter(Boolean),
    ),
  ].join(" · ");
}

// Long passages have one disclosure per parameter. Never shorten a confirmed gap:
// the explanation of the limitation belongs beside the customer's requirement.
function wordingPreview(text: string) {
  if (text.length <= 165) return text;
  const boundary = text.slice(0, 146).search(/\s+\S*$/u);
  return boundary < 60 ? text : `${text.slice(0, boundary).trimEnd()}…`;
}

function ParameterRow({
  check,
  context,
  outcome,
  focusRef,
}: {
  check: ComparisonCheck;
  context: string;
  outcome: ReactNode;
  focusRef?: RefObject<HTMLTableRowElement | null>;
}) {
  const [full, setFull] = useState(false);
  const id = useId();
  const candidates = check.declared ? [] : (check.candidate_lab_entries ?? []);
  const texts = [
    check.requested,
    context,
    check.declared ?? "",
    ...candidates.flatMap((entry) => [entry.value, entry.context ?? ""]),
  ];
  const canShorten =
    check.status !== "gap" &&
    (candidates.length > 1 ||
      texts.some((text) => wordingPreview(text) !== text));
  const shorten = canShorten && !full;
  const show = (text: string) => (shorten ? wordingPreview(text) : text);
  const longPair = [
    check.requested,
    check.declared,
    ...candidates.map((entry) => entry.value),
  ].some((text) => text && text.length > 76);

  return (
    <TableRow
      className={`reading-row${longPair ? " prose-row" : ""}`}
      data-finding={check.status}
      ref={focusRef}
      tabIndex={-1}
    >
      <TableCell className="field-name">
        <Typography component="span" className="parameter-name">
          {check.label}
        </Typography>
        {context && (
          <Typography component="span" className="parameter-context">
            {show(context)}
          </Typography>
        )}
        {canShorten && (
          <Button
            size="small"
            variant="text"
            aria-expanded={full}
            aria-controls={id + "-request " + id + "-lab"}
            aria-label={`${full ? "Shorten" : "Show full"} wording for ${check.label}`}
            onClick={() => setFull((value) => !value)}
            sx={{ minHeight: 26, mt: 0.25, px: 0, fontSize: 12 }}
          >
            {full ? "Show less" : "Full wording"}
          </Button>
        )}
      </TableCell>
      <TableCell className="field-request" id={id + "-request"}>
        <span className="mobile-column">Customer specification</span>
        <span className="field-value">{show(check.requested)}</span>
      </TableCell>
      <TableCell className="field-lab" id={id + "-lab"}>
        <span className="mobile-column">Lab capability</span>
        {check.declared ? (
          <span className="field-value">{show(check.declared)}</span>
        ) : candidates.length ? (
          <Stack gap={0.65}>
            <Typography
              component="span"
              variant="caption"
              fontWeight={600}
              color="warning.dark"
            >
              Lab information to review
            </Typography>
            {(shorten ? candidates.slice(0, 1) : candidates).map((entry) => (
              <Box key={entry.claim_id}>
                <span className="field-value">{show(entry.value)}</span>
                {entry.context && (
                  <span className="parameter-context">
                    {show(entry.context)}
                  </span>
                )}
              </Box>
            ))}
            {shorten && candidates.length > 1 && (
              <span className="parameter-context">
                +{candidates.length - 1} more
              </span>
            )}
          </Stack>
        ) : (
          <span className="missing-value">Not recorded</span>
        )}
      </TableCell>
      <TableCell className="field-result">{outcome}</TableCell>
    </TableRow>
  );
}

export interface ReportFindingHandle {
  openCheck: (check: ComparisonCheck, trigger: HTMLButtonElement) => void;
}

export default function ReportDimensions({
  findingRef,
  documentId,
  requirement,
  attentionOnly,
  focusCheck,
  focusRef,
  reasonSources,
  renderCheckActions,
  expanded,
  onToggle,
}: {
  findingRef: RefObject<ReportFindingHandle | null>;
  documentId: string;
  requirement: ComparisonRequirement;
  attentionOnly: boolean;
  focusCheck?: ComparisonCheck | null;
  focusRef?: RefObject<HTMLTableRowElement | null>;
  reasonSources?: Record<string, ReasonSource>;
  renderCheckActions?: (check: ComparisonCheck) => ReactNode;
  expanded: Partial<Record<ReportDimension, boolean>>;
  onToggle: (group: ReportDimension, open: boolean) => void;
}) {
  const [showOther, setShowOther] = useState<
    Partial<Record<ReportDimension, boolean>>
  >({});
  const [explanation, setExplanation] = useState<{
    anchor: HTMLElement;
    indices: number[];
  } | null>(null);
  const explainedChecks =
    explanation?.indices.map((index) => requirement.comparison.checks[index]) ??
    [];
  useImperativeHandle(
    findingRef,
    () => ({
      openCheck(check, trigger) {
        const index = requirement.comparison.checks.indexOf(check);
        if (index >= 0) setExplanation({ anchor: trigger, indices: [index] });
      },
    }),
    [requirement.comparison.checks],
  );
  const explanationActions = useRef<PopoverActions>(null);
  const methodChecks = requirement.comparison.checks.filter(
    (check) => reportDimension(check) === "method",
  );
  const requestedMethods =
    requirement.methods.join(" · ") ||
    [...new Set(methodChecks.map((check) => check.requested))].join(" · ");
  const declaredMethods = [
    ...new Set(methodChecks.map((check) => check.declared).filter(Boolean)),
  ].join(" · ");
  const methodState = methodChecks.length
    ? groupState(methodChecks)
    : requestedMethods
      ? "unknown"
      : "empty";

  const closeExplanation = () => {
    const anchor = explanation?.anchor;
    setExplanation(null);
    requestAnimationFrame(() => {
      if (anchor?.isConnected) anchor.focus({ preventScroll: true });
    });
  };

  function resultControl(state: ResultState, checks: ComparisonCheck[]) {
    const style = resultStyles[state];
    if (!checks.some((check) => check.reason))
      return <ResultBadge state={state} />;
    return (
      <ButtonBase
        aria-label={`Reason for ${checks.length === 1 ? checks[0].label : "method comparison"}`}
        aria-description={style.label}
        title="Why this result?"
        onClick={(event) =>
          setExplanation({
            anchor: event.currentTarget,
            indices: checks.map((check) =>
              requirement.comparison.checks.indexOf(check),
            ),
          })
        }
        className="field-verdict"
        sx={{
          color: style.color,
          textAlign: "left",
          justifyContent: "flex-start",
          fontSize: 12.5,
          fontWeight: 650,
          gap: 0.65,
          minHeight: 30,
          borderRadius: 1,
          "&:hover, &.Mui-focusVisible": { bgcolor: style.background },
          "&.Mui-focusVisible": { outline: "2px solid", outlineOffset: 2 },
        }}
      >
        <span>{style.label}</span>
        <InfoOutlinedIcon aria-hidden sx={{ fontSize: 16, flexShrink: 0 }} />
      </ButtonBase>
    );
  }

  return (
    <>
      <TableContainer sx={{ containerType: "inline-size" }}>
        <Table
          aria-label="Test capability comparison"
          className="comparison-reading-table"
        >
          <colgroup>
            <col style={{ width: "22%" }} />
            <col style={{ width: "29%" }} />
            <col style={{ width: "29%" }} />
            <col style={{ width: "var(--outcome-column)" }} />
          </colgroup>
          <TableHead>
            <TableRow>
              <TableCell>Comparison</TableCell>
              <TableCell>Customer specification</TableCell>
              <TableCell>Lab capability</TableCell>
              <TableCell>Result</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            <TableRow
              className="reading-row method-row"
              tabIndex={-1}
              ref={
                focusCheck && methodChecks.includes(focusCheck)
                  ? focusRef
                  : undefined
              }
            >
              <TableCell className="field-name">
                <span className="parameter-name">Method</span>
              </TableCell>
              <TableCell className="field-request">
                <span className="mobile-column">Customer specification</span>
                <span className="field-value">
                  {requestedMethods || "Not specified"}
                </span>
              </TableCell>
              <TableCell className="field-lab">
                <span className="mobile-column">Lab capability</span>
                <span
                  className={declaredMethods ? "field-value" : "missing-value"}
                >
                  {declaredMethods ||
                    (methodState === "match"
                      ? "Matching method listed"
                      : "Not recorded")}
                </span>
              </TableCell>
              <TableCell className="field-result">
                {resultControl(methodState, methodChecks)}
              </TableCell>
            </TableRow>
          </TableBody>
          {groups.map(({ key, label, accessibleLabel }) => {
            const checks = requirement.comparison.checks.filter(
              (check) => reportDimension(check) === key,
            );
            const open = Boolean(expanded[key]);
            const firstStage = checks[0]?.stage;
            const sectionStage =
              checks.length > 1 &&
              firstStage &&
              !["general", "measurement"].includes(firstStage) &&
              checks.every((check) => check.stage === firstStage)
                ? firstStage
                : null;
            const actionable = checks.filter(
              (check) => check.status === "gap" || check.status === "unknown",
            );
            const otherCount =
              attentionOnly && actionable.length > 0
                ? checks.length - actionable.length
                : 0;
            const detailsId = `report-${requirement.requirement_id}-${key}-details`;
            return (
              <Fragment key={key}>
                <TableBody>
                  <TableRow>
                    <TableCell className="dimension-cell" colSpan={4}>
                      <ButtonBase
                        aria-label={accessibleLabel}
                        aria-expanded={open}
                        aria-controls={detailsId}
                        onClick={() => onToggle(key, !open)}
                        className="dimension-toggle"
                      >
                        <Box className="dimension-heading">
                          <ChevronRightRoundedIcon className="dimension-chevron" />
                          <Box>
                            <Typography
                              component="span"
                              className="dimension-title"
                            >
                              {label}
                              {open && sectionStage && (
                                <span className="section-stage">
                                  {" "}
                                  · {sectionStage.replaceAll("_", " ")}
                                </span>
                              )}
                            </Typography>
                            {checks.length ? (
                              <ComparisonCheckSummary
                                label={`${label}: check breakdown`}
                                checks={checks}
                              />
                            ) : (
                              <Typography
                                variant="caption"
                                color="text.secondary"
                              >
                                No requirements recorded
                              </Typography>
                            )}
                          </Box>
                        </Box>
                        <Box className="dimension-outcome">
                          <ResultBadge state={groupState(checks)} />
                        </Box>
                      </ButtonBase>
                    </TableCell>
                  </TableRow>
                </TableBody>
                {open && (
                  <TableBody
                    id={detailsId}
                    aria-label={`${requirement.test_name} ${accessibleLabel.toLowerCase()} comparison`}
                  >
                    {checks.length ? (
                      checks.map((check, sourceIndex) => {
                        if (
                          otherCount &&
                          !showOther[key] &&
                          check.status !== "gap" &&
                          check.status !== "unknown"
                        )
                          return null;
                        return (
                          <ParameterRow
                            key={
                              check.id ?? `${check.parameter_id}-${sourceIndex}`
                            }
                            check={check}
                            focusRef={
                              focusCheck === check ? focusRef : undefined
                            }
                            context={contextLabel(
                              check,
                              requirement.comparison.checks,
                              sectionStage,
                            )}
                            outcome={resultControl(checkState(check), [check])}
                          />
                        );
                      })
                    ) : (
                      <TableRow>
                        <TableCell
                          colSpan={4}
                          sx={{ color: "text.secondary" }}
                        >{`No ${label.toLowerCase()} recorded for this test.`}</TableCell>
                      </TableRow>
                    )}
                    {otherCount > 0 && (
                      <TableRow>
                        <TableCell colSpan={4}>
                          <Button
                            size="small"
                            aria-expanded={Boolean(showOther[key])}
                            onClick={() =>
                              setShowOther((current) => ({
                                ...current,
                                [key]: !current[key],
                              }))
                            }
                          >
                            {showOther[key] ? "Hide" : "Show"} {otherCount}{" "}
                            other {otherCount === 1 ? "check" : "checks"}
                          </Button>
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                )}
              </Fragment>
            );
          })}
        </Table>
      </TableContainer>
      <Popover
        action={explanationActions}
        open={Boolean(explanation)}
        anchorEl={explanation?.anchor}
        onClose={closeExplanation}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        disableScrollLock
        disableRestoreFocus
        slotProps={{
          paper: {
            role: "dialog",
            "aria-label": `Reason for ${explainedChecks.length === 1 ? explainedChecks[0].label : "method comparison"}`,
            sx: {
              width: 480,
              maxWidth: "calc(100vw - 32px)",
              maxHeight: "min(680px, calc(100dvh - 48px))",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              borderRadius: 2,
              border: "1px solid #dfe7ef",
            },
          },
        }}
      >
        <Stack
          direction="row"
          alignItems="center"
          justifyContent="space-between"
          sx={{ px: 2.5, py: 1.5, bgcolor: "#f6f8fb", flexShrink: 0 }}
        >
          <Typography fontSize={15} fontWeight={650}>
            Why this result?
          </Typography>
          <IconButton
            size="small"
            aria-label="Close explanation"
            onClick={closeExplanation}
          >
            <CloseRoundedIcon fontSize="small" />
          </IconButton>
        </Stack>
        {explanation && (
          <ReportCheckDetails
            documentId={documentId}
            requirementId={requirement.requirement_id}
            checks={explainedChecks}
            reasonSources={reasonSources}
            renderCheckActions={renderCheckActions}
            onEvidenceToggle={() =>
              requestAnimationFrame(() =>
                explanationActions.current?.updatePosition(),
              )
            }
          />
        )}
      </Popover>
    </>
  );
}

function ComparedValues({ check }: { check: ComparisonCheck }) {
  return (
    <dl className="check-values">
      <div>
        <dt>Customer requirement</dt>
        <dd>{check.requested || "Not recorded"}</dd>
      </div>
      <div>
        <dt>Recorded lab capability</dt>
        <dd>{check.declared || "No matching lab declaration recorded"}</dd>
      </div>
    </dl>
  );
}

export function ReportCheckDetails({
  checks,
  documentId,
  requirementId,
  reasonSources,
  onEvidenceToggle,
  renderCheckActions,
}: {
  checks: ComparisonCheck[];
  documentId: string;
  requirementId: string;
  reasonSources?: Record<string, ReasonSource>;
  onEvidenceToggle?: () => void;
  renderCheckActions?: (check: ComparisonCheck) => ReactNode;
}) {
  return (
    <div
      role="region"
      aria-label="Result explanation details"
      className="result-explanation"
      tabIndex={0}
    >
      {checks.map((check, index) => {
        const author = reasonAuthor(
          check,
          check.id ? reasonSources?.[check.id] : undefined,
        );
        const assisted = [
          "semantic_alignment",
          "literal_descriptive_correspondence",
        ].includes(check.comparison_basis ?? "");
        const notes = [
          ...new Set(
            (check.comparison_metadata ?? [])
              .filter((entry) => entry.semantic_inference)
              .map((entry) => entry.reason?.trim())
              .filter((text): text is string =>
                Boolean(text && text !== check.reason?.trim()),
              ),
          ),
        ];
        const quote = check.requirement_claim?.raw_text?.trim();
        const pages = [...new Set(check.source_pages)].filter(
          (page) => Number.isInteger(page) && page > 0,
        );
        const candidates = check.candidate_lab_entries ?? [];
        const longValues =
          Boolean(check.reason?.trim()) &&
          [check.requested, check.declared].some(
            (value) => value && (value.length > 74 || value.includes("\n")),
          );
        const subject = isGenericCheckLabel(check.label)
          ? check.requirement_claim?.source_context?.trim()
          : undefined;
        const hasExtra = Boolean(
          longValues ||
          candidates.length ||
          notes.length ||
          quote ||
          pages.length,
        );
        const values = <ComparedValues check={check} />;
        const detailsLabel = longValues
          ? "Comparison & evidence"
          : quote || pages.length
            ? "Specification evidence"
            : "Supporting details";
        return (
          <article
            key={`${documentId}:${requirementId}:${check.id ?? index}`}
            className="check-detail"
          >
            <header className="check-detail-heading">
              <div className="check-heading-name">
                <h3>
                  {subject && subject.length <= 72 ? subject : check.label}
                </h3>
                {assisted && author !== "AI" && author !== "AI-assisted" && (
                  <AuthorBadge label="AI-assisted" />
                )}
              </div>
              <ResultBadge state={checkState(check)} />
            </header>
            <div
              className="check-reason"
              role="group"
              aria-label="Assessment reason"
            >
              {author && <AuthorBadge label={author} />}
              <p>{explanationText(check.reason)}</p>
            </div>
            {!longValues && values}
            {hasExtra && (
              <details className="check-support" onToggle={onEvidenceToggle}>
                <summary>
                  <ChevronRightRoundedIcon
                    aria-hidden="true"
                    fontSize="small"
                  />
                  <span>
                    {detailsLabel}
                    {pages.length
                      ? ` · ${pages.length === 1 ? "Page" : "Pages"} ${pages.join(", ")}`
                      : ""}
                  </span>
                </summary>
                <div className="check-support-body">
                  {longValues && values}
                  {candidates.length > 0 && (
                    <section>
                      <h4>Related lab information</h4>
                      <p className="check-caption">
                        These entries still need verification.
                      </p>
                      <ul>
                        {candidates.map((entry) => (
                          <li key={entry.claim_id}>
                            {entry.label}: {entry.value}
                            {entry.context ? ` · ${entry.context}` : ""}
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                  {notes.length > 0 && (
                    <section>
                      <h4>
                        <AuthorBadge label="AI" /> Matching note
                      </h4>
                      {notes.map((note) => (
                        <p key={note}>{note}</p>
                      ))}
                    </section>
                  )}
                  {quote &&
                    !(longValues && quote === check.requested?.trim()) && (
                      <blockquote>{quote}</blockquote>
                    )}
                  {pages.length > 0 && (
                    <div className="check-source-links">
                      {pages.map((page) => (
                        <RouterLink
                          key={page}
                          to={reviewUrl(documentId, requirementId, page)}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Open PDF page {page}
                        </RouterLink>
                      ))}
                    </div>
                  )}
                </div>
              </details>
            )}
            {renderCheckActions?.(check)}
          </article>
        );
      })}
    </div>
  );
}
