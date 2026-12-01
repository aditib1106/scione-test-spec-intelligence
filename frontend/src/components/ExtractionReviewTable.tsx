import { useEffect, useState } from "react";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  Chip,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  Typography,
} from "@mui/material";
import "./ExtractionReviewTable.css";
import ExpandMoreRoundedIcon from "@mui/icons-material/ExpandMoreRounded";
import SourcePageReference from "./SourcePageReference";
import type { AtomicClaim, Requirement, RequirementValue } from "../types";
import {
  claimContext,
  claimValue,
  originalValue,
  isReviewParameter,
  isSamplePlanClaim,
  type SourceReviewClaim,
} from "./sourceReviewClaims";

export type SourceField = "name" | "method" | "condition" | "criterion";

// Preserve document order. A repeated stage can be read once for adjacent parameters.
function stageRuns(claims: SourceReviewClaim[]) {
  const groups: SourceReviewClaim[][] = [];
  for (const claim of claims) {
    const previous = groups.at(-1);
    if (previous && previous[0].stage === claim.stage) previous.push(claim);
    else groups.push([claim]);
  }
  return groups;
}

type Group = "condition" | "criterion";
function readingSection(
  group: Group,
  label: string,
  claims: SourceReviewClaim[],
  wording: RequirementValue[],
) {
  const parameters = claims.filter(isReviewParameter);
  // Isolated connectives are parser residue. The saved wording is still available in evidence.
  const notes = claims.filter(
    (claim) =>
      !isReviewParameter(claim) &&
      !/^(?:we want|we require|we ask|please|and|or|between|the latter|before|after)[.!:]?$/i.test(
        (claim.text_value || claim.raw_text).trim(),
      ),
  );
  return { group, label, parameters, notes, wording };
}

type ReadingSection = ReturnType<typeof readingSection>;

function isBriefPair(text: ReadingSection, facts: ReadingSection) {
  return (
    !text.parameters.length &&
    !text.notes.length &&
    text.wording.length > 0 &&
    text.wording.length <= 2 &&
    text.wording.map(originalValue).join(" ").length <= 240 &&
    facts.parameters.length > 0 &&
    facts.parameters.length <= 3 &&
    !facts.notes.length &&
    facts.parameters
      .map((claim) => claimValue(claim) + claimContext(claim))
      .join(" ").length <= 360
  );
}

// A test can cite a condition on one page and its method on another.
// Only label a page as the source of the wording when the saved quotation
// contains that phrase. Short fragments and paraphrases keep the test-level links.
function wordingReferences(
  values: RequirementValue[],
  evidence: Requirement["evidence"],
) {
  const tokens = (text: string) =>
    text.match(/[\p{L}\p{M}\p{N}]+|[^\s]/gu) ?? [];
  const quotes = evidence.map(({ page, quote }) => ({
    page,
    text: " " + tokens(quote).join(" ") + " ",
  }));
  const matched = new Set<number>();
  for (const value of values) {
    const words = tokens(value.raw_value);
    const phrase = " " + words.join(" ") + " ";
    const hits =
      words.length >= 3
        ? quotes.filter(({ text }) => text.includes(phrase))
        : [];
    if (!hits.length)
      return {
        label: "Test sources",
        pages: [...new Set(evidence.map(({ page }) => page))].sort(
          (a, b) => a - b,
        ),
      };
    for (const { page } of hits) matched.add(page);
  }
  return { label: "PDF", pages: [...matched].sort((a, b) => a - b) };
}

export default function ExtractionReviewTable({
  requirement,
  claims,
  sourceClaimId,
  onSource,
}: {
  requirement: Requirement;
  claims?: SourceReviewClaim[];
  sourceClaimId?: string | null;
  onSource: (field: SourceField, page: number, claimId?: string) => void;
}) {
  const atoms = claims ?? requirement.atomic_claims ?? [];
  const conditions = atoms.filter(
    (claim) => claim.kind === "condition" && !isSamplePlanClaim(claim),
  );
  const criteria = atoms.filter((claim) =>
    ["criterion", "reporting"].includes(claim.kind),
  );
  const conditionSection = readingSection(
    "condition",
    "Conditions",
    conditions,
    requirement.conditions,
  );
  const criterionSection = readingSection(
    "criterion",
    "Test specification",
    criteria,
    requirement.acceptance_criteria,
  );
  const paired =
    isBriefPair(conditionSection, criterionSection) ||
    isBriefPair(criterionSection, conditionSection);
  const [group, setGroup] = useState<Group>("condition");
  useEffect(() => {
    setGroup(
      conditions.length || requirement.conditions.length
        ? "condition"
        : "criterion",
    );
  }, [requirement.id]);
  const pages = (claim?: AtomicClaim) =>
    [
      ...new Set(
        claim?.source_pages ??
          requirement.evidence.map((evidence) => evidence.page),
      ),
    ].sort((a, b) => a - b);
  const sourceLink = (
    field: SourceField,
    page: number,
    claim?: AtomicClaim,
    text?: string,
  ) => (
    <SourcePageReference
      key={page}
      compact
      page={page}
      label={`View ${field === "criterion" ? "test specification" : field} source on PDF page ${page}${claim ? ` for ${claim.label}` : ""}`}
      onClick={() => onSource(field, page, claim?.id)}
    >
      {text}
    </SourcePageReference>
  );
  const sourceLinks = (field: SourceField, claim?: AtomicClaim) => (
    <Stack direction="row" gap={0.25} flexWrap="wrap" justifyContent="flex-end">
      {pages(claim).map((page) => sourceLink(field, page, claim))}
    </Stack>
  );
  function sectionBody(section: ReadingSection) {
    const {
      group,
      parameters: concrete,
      notes: other,
      wording: rawValues,
    } = section;
    const wordSources =
      !concrete.length && !other.length && rawValues.length
        ? wordingReferences(rawValues, requirement.evidence)
        : undefined;
    const runs = stageRuns(concrete);
    const useStageHeadings =
      runs.length * 2 <= concrete.length &&
      runs.some(
        (rows) =>
          rows.length >= 3 && rows[0].stage && rows[0].stage !== "general",
      );
    return (
      <>
        {concrete.length > 0 && (
          <TableContainer className="extraction-fields">
            <Table
              aria-label={
                group === "condition"
                  ? "Condition parameters"
                  : "Test specification parameters"
              }
              size="small"
              className="extraction-fields-table"
            >
              <TableHead>
                <TableRow>
                  <TableCell className="parameter-column">
                    {concrete.some((claim) => pages(claim).length)
                      ? "Parameter & PDF source"
                      : "Parameter"}
                  </TableCell>
                  <TableCell>Customer requirement</TableCell>
                </TableRow>
              </TableHead>
              {runs.map((rows) => {
                const stage = rows[0].stage;
                return (
                  <TableBody key={rows[0].id}>
                    {useStageHeadings && (
                      <TableRow>
                        <TableCell
                          component="th"
                          scope="rowgroup"
                          colSpan={2}
                          className="extraction-stage"
                        >
                          {(stage || "Stage not specified")
                            .replaceAll("_", " ")
                            .replace(/^./, (c) => c.toUpperCase())}
                        </TableCell>
                      </TableRow>
                    )}
                    {rows.map((claim) => {
                      const citedPages = pages(claim);
                      const label = claim.label.replace(
                        /\b(?:Astm|Iso)\b/g,
                        (word) => word.toUpperCase(),
                      );
                      const context = claimContext(claim, {
                        includeStage: !useStageHeadings,
                      });
                      return (
                        <TableRow
                          key={claim.id}
                          selected={sourceClaimId === claim.id}
                          className={
                            claimValue(claim).length > 36 || context.length > 60
                              ? "wordy-field"
                              : "short-field"
                          }
                        >
                          <TableCell>
                            {citedPages.length === 1 ? (
                              sourceLink(group, citedPages[0], claim, label)
                            ) : (
                              <>
                                <Typography
                                  variant="body2"
                                  fontWeight={550}
                                  sx={{
                                    overflowWrap: "anywhere",
                                    lineHeight: 1.5,
                                  }}
                                >
                                  {label}
                                </Typography>
                                {citedPages.length > 1 && (
                                  <Stack
                                    direction="row"
                                    flexWrap="wrap"
                                    gap={0.25}
                                  >
                                    {citedPages.map((page) =>
                                      sourceLink(group, page, claim),
                                    )}
                                  </Stack>
                                )}
                              </>
                            )}
                          </TableCell>
                          <TableCell>
                            <Typography
                              className="extracted-value"
                              variant="body2"
                              sx={{
                                fontWeight:
                                  claim.operator === "text" ||
                                  claim.operator === "required"
                                    ? 400
                                    : 650,
                                fontVariantNumeric: "tabular-nums",
                                lineHeight: 1.5,
                                overflowWrap: "anywhere",
                              }}
                            >
                              {claimValue(claim)}
                            </Typography>
                            {context && (
                              <Typography
                                variant="caption"
                                color="text.secondary"
                                sx={{
                                  display: "block",
                                  mt: 0.35,
                                  overflowWrap: "anywhere",
                                }}
                              >
                                {context}
                              </Typography>
                            )}
                            {claim.normalization_state === "unresolved" && (
                              <Chip
                                size="small"
                                label="Check interpretation"
                                sx={{
                                  mt: 0.75,
                                  height: 22,
                                  fontSize: 11,
                                  bgcolor: "#fff2db",
                                  color: "#92590c",
                                }}
                              />
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                );
              })}
            </Table>
          </TableContainer>
        )}
        {!concrete.length && !rawValues.length && !other.length && (
          <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
            No {group === "condition" ? "conditions" : "test specification"}{" "}
            stated.
          </Typography>
        )}
        {other.length > 0 && (
          <Accordion
            disableGutters
            elevation={0}
            sx={{
              border: "1px solid #e1e7ef",
              borderRadius: "8px !important",
              mt: 1.25,
              overflow: "hidden",
              "&:before": { display: "none" },
            }}
          >
            <AccordionSummary
              expandIcon={<ExpandMoreRoundedIcon />}
              sx={{ minHeight: 40, bgcolor: "#f8fafc" }}
            >
              <Typography variant="body2" fontWeight={600}>
                Source notes ({other.length})
              </Typography>
            </AccordionSummary>
            <AccordionDetails sx={{ p: 0 }}>
              <Stack divider={<Box sx={{ borderTop: "1px solid #e5ebf2" }} />}>
                {other.map((claim) => {
                  // An unresolved parser residual is an internal comparison
                  // token, not readable source wording. Keep its original text
                  // in this presentation; the saved claim remains unchanged.
                  const wording =
                    claim.normalization_state === "unresolved"
                      ? claim.raw_text
                      : claim.text_value || claim.raw_text;
                  const alternative =
                    /if (?:an? )?ASTM route is approved/i.test(wording);
                  return (
                    <Box
                      key={claim.id}
                      sx={{
                        display: "grid",
                        gridTemplateColumns: "minmax(0, 1fr) auto",
                        gap: 1,
                        p: 1.25,
                      }}
                    >
                      <Box sx={{ minWidth: 0 }}>
                        {alternative ? (
                          <Box component="details">
                            <Typography
                              component="summary"
                              variant="body2"
                              fontWeight={600}
                              sx={{ cursor: "pointer" }}
                            >
                              Alternative method needs customer approval
                            </Typography>
                            <Typography
                              variant="body2"
                              color="text.secondary"
                              sx={{
                                mt: 0.75,
                                lineHeight: 1.6,
                                overflowWrap: "anywhere",
                              }}
                            >
                              {wording}
                            </Typography>
                          </Box>
                        ) : (
                          <Typography
                            variant="body2"
                            sx={{
                              whiteSpace: "pre-wrap",
                              lineHeight: 1.6,
                              overflowWrap: "anywhere",
                            }}
                          >
                            {wording}
                          </Typography>
                        )}
                      </Box>
                      <Stack direction="row" alignItems="flex-start" gap={0.25}>
                        {sourceLinks(group, claim)}
                      </Stack>
                    </Box>
                  );
                })}
              </Stack>
            </AccordionDetails>
          </Accordion>
        )}
        {rawValues.length > 0 && !concrete.length && !other.length && (
          <Box className="extraction-wording">
            {!paired && (
              <Typography component="p" className="wording-label">
                Specification wording
              </Typography>
            )}
            {rawValues.map((item, index) => (
              <Typography component="p" key={index} className="wording-text">
                {originalValue(item)}
              </Typography>
            ))}
            {wordSources && wordSources.pages.length > 0 && (
              <Box className="wording-references">
                <span>{wordSources.label}</span>
                {wordSources.pages.map((page) => sourceLink(group, page))}
              </Box>
            )}
          </Box>
        )}
      </>
    );
  }
  const sections = [conditionSection, criterionSection];
  return (
    <Box className="requirement-reader">
      {paired ? (
        sections.map((section) => (
          <section
            className="brief-requirement-section"
            key={section.group}
            aria-label={section.label}
          >
            <Typography component="h3" className="brief-section-title">
              {section.label}
            </Typography>
            {sectionBody(section)}
          </section>
        ))
      ) : (
        <>
          <Tabs
            value={group}
            onChange={(_, next: Group) => setGroup(next)}
            aria-label="Requirement groups"
            className="reading-tabs"
          >
            {sections.map((section) => {
              const count = section.parameters.length;
              const showCount =
                count > 0 || (!section.notes.length && !section.wording.length);
              return (
                <Tab
                  key={section.group}
                  value={section.group}
                  aria-label={
                    showCount ? `${section.label} (${count})` : section.label
                  }
                  label={
                    <span>
                      {section.label}
                      {showCount && (
                        <span className="field-count">{count}</span>
                      )}
                    </span>
                  }
                />
              );
            })}
          </Tabs>
          {sectionBody(
            group === "condition" ? conditionSection : criterionSection,
          )}
        </>
      )}
    </Box>
  );
}
