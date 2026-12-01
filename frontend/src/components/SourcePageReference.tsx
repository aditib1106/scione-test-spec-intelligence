import { Button, Tooltip } from "@mui/material";

export default function SourcePageReference({
  page,
  label,
  onClick,
  compact = false,
  children,
}: {
  page: number;
  label: string;
  onClick: () => void;
  compact?: boolean;
  children?: string;
}) {
  return (
    <Tooltip title={label}>
      <Button
        size="small"
        aria-label={label}
        onClick={onClick}
        sx={{
          minWidth: 0,
          flexShrink: 0,
          ...(compact ? { minHeight: 24 } : {}),
          px: children ? 0 : 0.5,
          py: 0.25,
          fontSize: children ? "0.875rem" : 12,
          fontWeight: children ? 550 : 500,
          lineHeight: 1.5,
          maxWidth: "100%",
          whiteSpace: children ? "normal" : "nowrap",
          textAlign: "left",
          overflowWrap: "anywhere",
          borderRadius: 1,
          color: "#4166a3",
          textDecoration: "underline",
          textDecorationColor: "#a2b6d4",
          textUnderlineOffset: "0.18em",
          "&:hover": { bgcolor: "#eaf1fb", textDecoration: "underline" },
          "&.Mui-focusVisible": { outline: "2px solid currentColor" },
        }}
      >
        {children ?? (
          <span>
            <span className="source-pdf-prefix">PDF </span>Page {page}
          </span>
        )}
      </Button>
    </Tooltip>
  );
}
