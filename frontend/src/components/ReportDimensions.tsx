import { Fragment, useId, useRef, useState, type ReactNode } from "react";
import {
  Box,
  Divider,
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

function belongs(check: ComparisonCheck): ReportDimension {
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

function explanationText(reason: string) {
  const validationMessages: Record<string, string> = {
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
  return reason.split(" Wording correspondence uses")[0];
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
        entry.reason?.trim() === check.reason.trim(),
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

function contextLabel(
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
}: {
  check: ComparisonCheck;
  context: string;
  outcome: ReactNode;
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

export default function ReportDimensions({
  requirement,
  attentionOnly,
  reasonSources,
  expanded,
  onToggle,
}: {
  requirement: ComparisonRequirement;
  attentionOnly: boolean;
  reasonSources?: Record<string, ReasonSource>;
  expanded: Partial<Record<ReportDimension, boolean>>;
  onToggle: (group: ReportDimension, open: boolean) => void;
}) {
  const [showOther, setShowOther] = useState<
    Partial<Record<ReportDimension, boolean>>
  >({});
  const [explanation, setExplanation] = useState<{
    anchor: HTMLElement;
    checks: ComparisonCheck[];
  } | null>(null);
  const explanationActions = useRef<PopoverActions>(null);
  const methodChecks = requirement.comparison.checks.filter(
    (check) => belongs(check) === "method",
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
          setExplanation({ anchor: event.currentTarget, checks })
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
            <TableRow className="reading-row method-row">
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
              (check) => belongs(check) === key,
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
            "aria-label": `Reason for ${explanation?.checks.length === 1 ? explanation.checks[0].label : "method comparison"}`,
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
        <Stack
          role="region"
          aria-label="Result explanation details"
          tabIndex={0}
          divider={<Divider />}
          sx={{
            minHeight: 0,
            overflowY: "auto",
            overscrollBehavior: "contain",
          }}
        >
          {explanation?.checks.map((check, index) => {
            const author = reasonAuthor(
              check,
              check.id ? reasonSources?.[check.id] : undefined,
            );
            const aiAssisted = [
              "semantic_alignment",
              "literal_descriptive_correspondence",
            ].includes(check.comparison_basis ?? "");
            const notes = [
              ...new Set(
                (check.comparison_metadata ?? [])
                  .filter((entry) => entry.semantic_inference && entry.reason)
                  .map((entry) => entry.reason!.trim())
                  .filter((reason) => reason !== check.reason),
              ),
            ];
            const quote = check.requirement_claim?.raw_text?.trim();
            return (
              <Stack key={index} spacing={1.75} sx={{ p: 2.5 }}>
                <Stack
                  direction="row"
                  alignItems="flex-start"
                  justifyContent="space-between"
                  gap={1.5}
                >
                  <Stack
                    direction="row"
                    alignItems="center"
                    flexWrap="wrap"
                    gap={0.75}
                  >
                    <Typography fontSize={15} fontWeight={650}>
                      {check.label}
                    </Typography>
                    {aiAssisted && <AuthorBadge label="AI-assisted" />}
                  </Stack>
                  <ResultBadge state={checkState(check)} />
                </Stack>
                <Box
                  sx={{
                    display: "grid",
                    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                    border: "1px solid #e3e9ee",
                    borderRadius: 1.5,
                    overflow: "hidden",
                  }}
                >
                  {[
                    {
                      label: "Customer requirement",
                      text: check.requested,
                    },
                    {
                      label: "Recorded lab capability",
                      text:
                        check.declared ||
                        "No matching lab declaration recorded",
                    },
                  ].map(({ label, text }, cellIndex) => (
                    <Box
                      key={label}
                      sx={{
                        p: 1.5,
                        minWidth: 0,
                        bgcolor: cellIndex ? "#f6f8fb" : "#fff",
                        borderLeft: cellIndex ? "1px solid #e3e9ee" : undefined,
                      }}
                    >
                      <Typography
                        fontSize={11.5}
                        fontWeight={600}
                        color="text.secondary"
                        sx={{ mb: 0.75 }}
                      >
                        {label}
                      </Typography>
                      <Typography
                        fontSize={13}
                        lineHeight={1.6}
                        sx={{ overflowWrap: "anywhere" }}
                      >
                        {text}
                      </Typography>
                    </Box>
                  ))}
                </Box>
                <Box>
                  <Stack
                    direction="row"
                    alignItems="center"
                    gap={0.75}
                    sx={{ mb: 0.5 }}
                  >
                    {author && <AuthorBadge label={author} />}
                    <Typography fontSize={12} fontWeight={650}>
                      Assessment reason
                    </Typography>
                  </Stack>
                  <Typography fontSize={13} lineHeight={1.7}>
                    {explanationText(check.reason)}
                  </Typography>
                </Box>
                {check.candidate_lab_entries?.length ? (
                  <Box>
                    <Typography fontSize={12} fontWeight={650} sx={{ mb: 0.5 }}>
                      Related lab information
                    </Typography>
                    {check.candidate_lab_entries.map((entry) => (
                      <Typography
                        key={entry.claim_id}
                        fontSize={13}
                        lineHeight={1.7}
                        sx={{ mb: 0.5 }}
                      >
                        {entry.label}: {entry.value}
                        {entry.context ? ` · ${entry.context}` : ""}
                      </Typography>
                    ))}
                    <Typography
                      fontSize={12}
                      lineHeight={1.6}
                      color="text.secondary"
                    >
                      This entry was not used to confirm support.
                    </Typography>
                  </Box>
                ) : null}
                {notes.map((note) => (
                  <Box key={note}>
                    <Stack
                      direction="row"
                      alignItems="center"
                      gap={0.75}
                      sx={{ mb: 0.5 }}
                    >
                      <AuthorBadge label="AI" />
                      <Typography fontSize={12} fontWeight={650}>
                        Matching note
                      </Typography>
                    </Stack>
                    <Typography fontSize={13} lineHeight={1.7}>
                      {note}
                    </Typography>
                  </Box>
                ))}
                {(quote || check.source_pages.length > 0) && (
                  <Box
                    component="details"
                    sx={{ fontSize: 12 }}
                    onToggle={() =>
                      requestAnimationFrame(() =>
                        explanationActions.current?.updatePosition(),
                      )
                    }
                  >
                    <Box
                      component="summary"
                      sx={{
                        cursor: "pointer",
                        color: "primary.main",
                        fontWeight: 600,
                        py: 0.25,
                      }}
                    >
                      Specification evidence
                      {check.source_pages.length > 0 &&
                        ` · ${check.source_pages.length === 1 ? "Page" : "Pages"} ${check.source_pages.join(", ")}`}
                    </Box>
                    {quote && (
                      <Typography
                        component="blockquote"
                        fontSize={12.5}
                        lineHeight={1.75}
                        sx={{
                          m: 0,
                          mt: 1,
                          pl: 1.5,
                          borderLeft: "3px solid #d6e3f2",
                          color: "text.secondary",
                        }}
                      >
                        {quote}
                      </Typography>
                    )}
                  </Box>
                )}
              </Stack>
            );
          })}
        </Stack>
      </Popover>
    </>
  );
}
