import { useEffect, useState } from "react";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from "@mui/material";
import ExpandMoreRoundedIcon from "@mui/icons-material/ExpandMoreRounded";
import FindInPageOutlinedIcon from "@mui/icons-material/FindInPageOutlined";
import SourcePageReference from "./SourcePageReference";
import type { SourceField } from "./ExtractionReviewTable";
import type { Requirement } from "../types";
import {
  claimContext,
  claimValue,
  isSamplePlanClaim,
  originalValue,
  type SourceReviewClaim,
} from "./sourceReviewClaims";

export default function ExtractionEvidence({
  requirement,
  claims,
  notices,
  reviewReasons = [],
  note,
  onNote,
  onSource,
}: {
  requirement: Requirement;
  claims?: SourceReviewClaim[];
  notices: string[];
  reviewReasons?: string[];
  note: string;
  onNote: (value: string) => void;
  onSource: (field: SourceField | null, page: number, claimId?: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [tab, setTab] = useState<"evidence" | "instructions">("evidence");
  useEffect(() => {
    setExpanded(false);
    setTab("evidence");
  }, [requirement.id]);
  const planning = (claims ?? requirement.atomic_claims ?? []).filter(
    isSamplePlanClaim,
  );
  const fold = (text: string) =>
    text.toLocaleLowerCase().replace(/\s+/g, " ").trim();
  const quotesByPage = new Map<number, string[]>();
  for (const { page, quote } of requirement.evidence) {
    const quotes = quotesByPage.get(page);
    if (!quotes) quotesByPage.set(page, [quote]);
    else if (!quotes.some((other) => fold(other) === fold(quote)))
      quotes.push(quote);
  }
  const additionalWording = [
    ...requirement.conditions.map((item) => ({
      label: "Condition text",
      text: originalValue(item),
    })),
    ...requirement.acceptance_criteria.map((item) => ({
      label: "Test specification text",
      text: originalValue(item),
    })),
  ].filter(
    (item, index, all) =>
      item.text.trim() &&
      !requirement.evidence.some((excerpt) =>
        fold(excerpt.quote).includes(fold(item.text)),
      ) &&
      all.findIndex((other) => fold(other.text) === fold(item.text)) === index,
  );
  const instructions = [
    ...new Set([
      ...requirement.applicability,
      ...requirement.special_instructions,
    ]),
  ].filter(
    (text) =>
      text.trim() &&
      !planning.some((claim) => fold(claim.raw_text) === fold(text)),
  );
  const hasInstructions = planning.length > 0 || instructions.length > 0;
  const firstPage = requirement.evidence[0]?.page;
  const namePage =
    requirement.evidence.find(({ quote }) =>
      quote.includes(requirement.original_test_name),
    )?.page ?? firstPage;
  const methodPage =
    requirement.evidence.find(({ quote }) =>
      requirement.requested_methods.some(({ code }) => quote.includes(code)),
    )?.page ?? firstPage;

  return (
    <Accordion
      expanded={expanded}
      onChange={(_, open) => setExpanded(open)}
      disableGutters
      elevation={0}
      sx={{
        borderBottom: "1px solid #e2e8f0",
        borderRadius: "0 !important",
        overflow: "hidden",
        "&:before": { display: "none" },
      }}
    >
      <AccordionSummary
        aria-label="View extraction evidence"
        expandIcon={<ExpandMoreRoundedIcon fontSize="small" />}
        sx={{
          minHeight: 32,
          px: 0.5,
          "& .MuiAccordionSummary-content": { my: 0.75 },
        }}
      >
        <Stack direction="row" alignItems="center" gap={0.75}>
          <FindInPageOutlinedIcon sx={{ fontSize: 18, color: "#4166a3" }} />
          <Typography variant="body2" fontWeight={650} color="#315b96">
            View extraction evidence
          </Typography>
          {reviewReasons.length > 0 && (
            <Typography variant="caption" color="warning.dark">
              · Review note
            </Typography>
          )}
        </Stack>
      </AccordionSummary>
      <AccordionDetails sx={{ px: 1.5, pt: 0.5, pb: 1.5 }}>
        {reviewReasons.length > 0 && (
          <Box sx={{ mb: 1.5, pl: 1.25, borderLeft: "3px solid #cc861e" }}>
            <Typography variant="caption" fontWeight={700} color="warning.dark">
              Why this needs review
            </Typography>
            {reviewReasons.map((reason, index) => (
              <Typography
                key={index}
                variant="body2"
                sx={{ mt: 0.5, overflowWrap: "anywhere" }}
              >
                {reason ===
                "No conditions or acceptance criteria were extracted; check the source."
                  ? "No conditions or test specification were extracted. Check the PDF."
                  : reason.replace(/\breq_[A-Za-z0-9_-]+\b[: ]*/g, "")}
              </Typography>
            ))}
          </Box>
        )}
        {hasInstructions && (
          <Tabs
            value={tab}
            onChange={(_, value) => setTab(value)}
            variant="fullWidth"
            aria-label="Extraction evidence sections"
            sx={{
              minHeight: 36,
              mb: 1.5,
              borderBottom: "1px solid #e2e8f0",
              "& .MuiTab-root": { minHeight: 36, fontSize: 12, px: 1 },
            }}
          >
            <Tab value="evidence" label="PDF evidence" />
            <Tab value="instructions" label="Sample & instructions" />
          </Tabs>
        )}
        {tab === "evidence" ? (
          <Stack gap={1.5}>
            {namePage != null && (
              <Stack
                role="group"
                aria-label="Test and method sources"
                direction="row"
                flexWrap="wrap"
                columnGap={2}
              >
                <SourcePageReference
                  compact
                  page={namePage}
                  label={`View name source on PDF page ${namePage}`}
                  onClick={() => onSource("name", namePage)}
                >
                  {`Test name · page ${namePage}`}
                </SourcePageReference>
                {requirement.requested_methods.length > 0 &&
                  methodPage != null && (
                    <SourcePageReference
                      compact
                      page={methodPage}
                      label={`View method source on PDF page ${methodPage}`}
                      onClick={() => onSource("method", methodPage)}
                    >
                      {`Method · page ${methodPage}`}
                    </SourcePageReference>
                  )}
              </Stack>
            )}
            {Array.from(quotesByPage, ([page, quotes]) => (
              <Box
                key={page}
                sx={{
                  pl: 1.25,
                  borderLeft: "3px solid #c8d8ef",
                }}
              >
                <SourcePageReference
                  page={page}
                  label={`Locate extraction evidence on PDF page ${page}`}
                  onClick={() => onSource(null, page)}
                />
                {quotes.map((quote) => (
                  <Typography
                    key={quote}
                    component="blockquote"
                    variant="body2"
                    sx={{
                      m: 0,
                      mt: 0.5,
                      whiteSpace: "pre-wrap",
                      lineHeight: 1.65,
                    }}
                  >
                    {quote}
                  </Typography>
                ))}
              </Box>
            ))}
            {quotesByPage.size === 0 && (
              <Typography variant="body2" color="text.secondary">
                No PDF quotation was saved for this test.
              </Typography>
            )}
            {additionalWording.map((item, index) => (
              <Box key={index}>
                <Typography
                  variant="caption"
                  fontWeight={650}
                  color="text.secondary"
                >
                  {item.label}
                </Typography>
                <Typography
                  variant="body2"
                  sx={{ whiteSpace: "pre-wrap", lineHeight: 1.65 }}
                >
                  {item.text}
                </Typography>
              </Box>
            ))}
            {notices.map((notice, index) => (
              <Box
                key={index}
                sx={{ p: 1.25, bgcolor: "#fff8e9", borderRadius: 1 }}
              >
                <Typography variant="caption" fontWeight={650}>
                  Method note
                </Typography>
                <Typography variant="body2" sx={{ mt: 0.5, lineHeight: 1.6 }}>
                  {notice.replace(/\breq_[A-Za-z0-9_-]+\b[: ]*/g, "")}
                </Typography>
              </Box>
            ))}
            <TextField
              multiline
              minRows={2}
              maxRows={5}
              size="small"
              fullWidth
              label="Review note (optional)"
              value={note}
              onChange={(event) => onNote(event.target.value)}
              inputProps={{ maxLength: 4000 }}
            />
          </Stack>
        ) : (
          <Stack gap={1.5}>
            <Typography variant="caption" color="text.secondary">
              Sample preparation, quantities and other instructions saved from
              this specification.
            </Typography>
            {planning.map((claim) => (
              <Box
                key={claim.id}
                sx={{
                  display: "grid",
                  gridTemplateColumns: "minmax(100px, 0.8fr) minmax(0, 1.2fr)",
                  gap: 1.25,
                  pb: 1.25,
                  borderBottom: "1px solid #e5ebf3",
                }}
              >
                <Typography
                  variant="body2"
                  fontWeight={600}
                  sx={{ overflowWrap: "anywhere" }}
                >
                  {claim.label}
                </Typography>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
                    {claimValue(claim)}
                  </Typography>
                  {claimContext(claim) && (
                    <Typography variant="caption" color="text.secondary">
                      {claimContext(claim)}
                    </Typography>
                  )}
                  <Stack direction="row" flexWrap="wrap" gap={0.25}>
                    {[...new Set(claim.source_pages)].map((page) => (
                      <SourcePageReference
                        key={page}
                        page={page}
                        label={`View sample plan source on PDF page ${page} for ${claim.label}`}
                        onClick={() => onSource(null, page, claim.id)}
                      />
                    ))}
                  </Stack>
                </Box>
              </Box>
            ))}
            {instructions.map((text, index) => (
              <Typography key={index} variant="body2" sx={{ lineHeight: 1.65 }}>
                {text}
              </Typography>
            ))}
          </Stack>
        )}
      </AccordionDetails>
    </Accordion>
  );
}
