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
import { visuallyHidden } from "@mui/utils";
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
  const [group, setGroup] = useState<"condition" | "criterion">("condition");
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
        claim?.source_pages.length
          ? claim.source_pages
          : requirement.evidence.map((evidence) => evidence.page),
      ),
    ].sort((a, b) => a - b);
  const sourceLinks = (field: SourceField, claim?: AtomicClaim) => (
    <Stack direction="row" gap={0.25} flexWrap="wrap" justifyContent="flex-end">
      {pages(claim).map((page) => (
        <SourcePageReference
          key={page}
          compact
          page={page}
          label={`View ${field === "criterion" ? "test specification" : field} source on page ${page}${claim ? ` for ${claim.label}` : ""}`}
          onClick={() => onSource(field, page, claim?.id)}
        />
      ))}
    </Stack>
  );
  const active = group === "condition" ? conditions : criteria;
  const concrete = active.filter(isReviewParameter);
  const runs = stageRuns(concrete);
  const useStageHeadings =
    runs.length * 2 <= concrete.length &&
    runs.some(
      (rows) =>
        rows.length >= 3 && rows[0].stage && rows[0].stage !== "general",
    );
  // These closed connective fragments add no requirement; original wording and
  // saved machine claims remain intact and available separately.
  const other = active.filter(
    (claim) =>
      !isReviewParameter(claim) &&
      !/^(?:we want|we require|we ask|please|and|or|between|the latter|before|after)[.!:]?$/i.test(
        (claim.text_value || claim.raw_text).trim(),
      ),
  );
  const rawValues =
    group === "condition"
      ? requirement.conditions
      : requirement.acceptance_criteria;
  const originalWording = (items: RequirementValue[]) => (
    <Stack gap={1.25}>
      {items.map((item, index) => (
        <Typography
          key={index}
          variant="body2"
          sx={{ whiteSpace: "pre-wrap", lineHeight: 1.65 }}
        >
          {originalValue(item)}
        </Typography>
      ))}
    </Stack>
  );
  // A group can retain quoted instructions even when it has no parsed parameters.
  const groupLabel = (
    text: string,
    rows: SourceReviewClaim[],
    wording: RequirementValue[],
  ) => {
    const count = rows.filter(isReviewParameter).length;
    return !count && (rows.length || wording.length)
      ? text
      : `${text} (${count})`;
  };
  return (
    <Box>
      <Tabs
        value={group}
        onChange={(_, value) => setGroup(value)}
        variant="fullWidth"
        aria-label="Requirement groups"
        sx={{
          minHeight: 36,
          borderBottom: "1px solid #dce4ef",
          "& .MuiTab-root": {
            minHeight: 36,
            py: 0.5,
            fontSize: 13,
            fontWeight: 700,
          },
        }}
      >
        <Tab
          value="condition"
          label={groupLabel("Conditions", conditions, requirement.conditions)}
        />
        <Tab
          value="criterion"
          label={groupLabel(
            "Test specification",
            criteria,
            requirement.acceptance_criteria,
          )}
        />
      </Tabs>
      {concrete.length > 0 && (
        <TableContainer sx={{ containerType: "inline-size" }}>
          <Table
            aria-label={
              group === "condition"
                ? "Condition parameters"
                : "Test specification parameters"
            }
            size="small"
            sx={{
              tableLayout: "fixed",
              "& th, & td": {
                verticalAlign: "top",
                borderColor: "#e1e8f1",
                px: 1.25,
                py: 1.15,
              },
              "& th": {
                color: "#526278",
                fontSize: 12,
                fontWeight: 650,
                py: 0.75,
              },
              "& tbody tr:hover": { bgcolor: "#f6f8fb" },
              "& td:last-child, & th:last-child": { pr: 0.5 },
              "@container (max-width: 430px)": {
                display: "block",
                "& thead": visuallyHidden,
                "& tbody": { display: "block" },
                "& tbody tr": {
                  display: "grid",
                  gridTemplateColumns: "minmax(0,1fr) auto",
                  alignItems: "start",
                  columnGap: 1,
                  rowGap: 0.25,
                  px: 1,
                  py: 1,
                  borderBottom: "1px solid",
                  borderColor: "divider",
                },
                "& tbody td": {
                  display: "block",
                  minWidth: 0,
                  border: 0,
                  p: 0,
                },
                "& tbody td:first-of-type": {
                  gridColumn: 1,
                  gridRow: 1,
                  alignSelf: "center",
                  color: "text.secondary",
                },
                "& tbody td:nth-of-type(2)": {
                  gridColumn: "1 / -1",
                  gridRow: 2,
                },
                "& tbody td:last-of-type": { gridColumn: 2, gridRow: 1, pr: 0 },
                "& tbody tr:has(th[scope=rowgroup])": {
                  display: "block",
                  p: 0,
                  border: 0,
                },
                "& tbody th[scope=rowgroup]": { display: "block", px: 1 },
              },
            }}
          >
            <TableHead>
              <TableRow sx={{ bgcolor: "#f0f4fa" }}>
                <TableCell sx={{ width: "38%" }}>Parameter</TableCell>
                <TableCell>Customer requirement</TableCell>
                <TableCell align="right" sx={{ width: 65 }}>
                  Source
                </TableCell>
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
                        colSpan={3}
                        sx={{
                          "&&": {
                            color: "#354965",
                            bgcolor: "#f6f8fb",
                            fontWeight: 650,
                            py: 0.65,
                          },
                        }}
                      >
                        {(stage || "Stage not specified")
                          .replaceAll("_", " ")
                          .replace(/^./, (c) => c.toUpperCase())}
                      </TableCell>
                    </TableRow>
                  )}
                  {rows.map((claim) => {
                    const context = claimContext(claim, {
                      includeStage: !useStageHeadings,
                    });
                    return (
                      <TableRow
                        key={claim.id}
                        selected={sourceClaimId === claim.id}
                        sx={{ "&.Mui-selected": { bgcolor: "#edf4ff" } }}
                      >
                        <TableCell>
                          <Typography
                            variant="body2"
                            fontWeight={550}
                            sx={{ overflowWrap: "anywhere", lineHeight: 1.5 }}
                          >
                            {claim.label.replace(/\b(?:Astm|Iso)\b/g, (word) =>
                              word.toUpperCase(),
                            )}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Typography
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
                        <TableCell align="right">
                          {sourceLinks(group, claim)}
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
                const alternative = /if (?:an? )?ASTM route is approved/i.test(
                  wording,
                );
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
        <Box sx={{ p: 1.25 }}>
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ display: "block", mb: 1 }}
          >
            Requirement as written in the specification
          </Typography>
          {originalWording(rawValues)}
          {sourceLinks(group)}
        </Box>
      )}
    </Box>
  );
}
