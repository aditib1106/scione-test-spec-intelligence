import { Box, Button, Stack, Typography } from "@mui/material";
import ArrowForwardRoundedIcon from "@mui/icons-material/ArrowForwardRounded";
import type { ComparisonCheck } from "../comparisonTypes";

const states = [
  { status: "supported", label: "matched", color: "#24745a" },
  { status: "gap", label: "gap", color: "#b34552" },
  { status: "unknown", label: "to clarify", color: "#315c9f" },
  { status: "source", label: "source check", color: "#a56817" },
] as const;

/** Counts checks, never changes the overall test assessment. Notes are not matches. */
export default function ComparisonCheckSummary({
  checks,
  label,
  quiet = false,
  onOpenIssues,
}: {
  checks: ComparisonCheck[];
  label: string;
  quiet?: boolean;
  onOpenIssues?: (trigger: HTMLButtonElement) => void;
}) {
  const counts = states.map((state) => ({
    ...state,
    count: checks.filter((check) =>
      state.status === "source"
        ? check.status === "unknown" && check.kind === "source"
        : check.status === state.status &&
          !(state.status === "unknown" && check.kind === "source"),
    ).length,
  }));
  const present = counts.filter((state) => state.count > 0);
  if (!present.length) return null;
  function countLabel(state: (typeof present)[number], index: number) {
    return (
      <Typography
        component="span"
        key={state.status}
        variant="caption"
        sx={{
          color: quiet ? "text.secondary" : state.color,
          fontWeight: quiet ? 400 : 650,
          fontVariantNumeric: "tabular-nums",
          whiteSpace: "nowrap",
          lineHeight: 1.55,
          ...(quiet &&
            index > 0 && {
              "&::before": { content: '"·"', mr: 0.75, color: "text.disabled" },
            }),
        }}
      >
        {state.count}{" "}
        {["gap", "source"].includes(state.status) && state.count !== 1
          ? `${state.label}s`
          : state.label}
      </Typography>
    );
  }
  const open = present.filter((state) => state.status !== "supported");
  const openCount = open.reduce((sum, state) => sum + state.count, 0);
  const labelOpen = `View ${openCount} open ${openCount === 1 ? "check" : "checks"} for this test`;
  return (
    <Box role="group" aria-label={label} sx={{ minWidth: 0 }}>
      <Stack
        direction="row"
        alignItems="center"
        columnGap={quiet ? 0.75 : 1.25}
        useFlexGap
        flexWrap="wrap"
      >
        {onOpenIssues && openCount > 0 ? (
          <>
            {present
              .filter((state) => state.status === "supported")
              .map(countLabel)}
            <Button
              size="small"
              onClick={(event) => onOpenIssues(event.currentTarget)}
              aria-label={labelOpen}
              aria-haspopup={openCount === 1 ? "dialog" : undefined}
              title={
                openCount === 1
                  ? "Show details of the remaining check"
                  : "Show this test in Open issues"
              }
              endIcon={openCount > 1 ? <ArrowForwardRoundedIcon /> : undefined}
              sx={{
                minWidth: 0,
                px: 0.65,
                py: 0.25,
                gap: 0.75,
                flexWrap: "wrap",
                minHeight: 28,
                bgcolor: "#f1f5fa",
                "& .MuiButton-endIcon": { ml: 0, mr: 0 },
              }}
            >
              {open.map(countLabel)}
              <Box
                component="span"
                sx={{
                  borderInlineStart: "1px solid #c7d4e4",
                  pl: 0.75,
                  fontSize: 12,
                }}
              >
                {openCount === 1 ? "View details" : "View list"}
              </Box>
            </Button>
          </>
        ) : (
          present.map(countLabel)
        )}
      </Stack>
    </Box>
  );
}
