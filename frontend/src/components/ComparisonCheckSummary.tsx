import { Box, Stack, Typography } from "@mui/material";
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
}: {
  checks: ComparisonCheck[];
  label: string;
  quiet?: boolean;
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
  return (
    <Box role="group" aria-label={label} sx={{ minWidth: 0 }}>
      <Stack
        direction="row"
        columnGap={quiet ? 0.75 : 1.25}
        useFlexGap
        flexWrap="wrap"
      >
        {present.map((state, index) => (
          <Typography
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
                  "&::before": {
                    content: '"·"',
                    mr: 0.75,
                    color: "text.disabled",
                  },
                }),
            }}
          >
            {state.count}{" "}
            {["gap", "source"].includes(state.status) && state.count !== 1
              ? `${state.label}s`
              : state.label}
          </Typography>
        ))}
      </Stack>
    </Box>
  );
}
