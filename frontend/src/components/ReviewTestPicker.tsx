import { useState } from "react";
import { Autocomplete, Box, TextField, Typography } from "@mui/material";
import { identifierMatcher } from "../identifierSearch";
import type { Requirement } from "../types";

interface Props {
  options: Requirement[];
  selected?: Requirement;
  displayName: (test: Requirement) => string;
  onSelect: (id: string) => void;
  disabled: boolean;
  highlighted: boolean;
}

function methodLabel(method: Requirement["requested_methods"][number]) {
  const { code, revision } = method;
  if (
    !revision ||
    code.endsWith(`:${revision}`) ||
    code.endsWith(`-${revision}`)
  )
    return code;
  return `${code} (${revision})`;
}

export default function ReviewTestPicker({
  options,
  selected,
  displayName,
  onSelect,
  disabled,
  highlighted,
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selectedName = selected ? displayName(selected) : "";
  return (
    <Autocomplete<Requirement, false, boolean, false>
      fullWidth
      size="small"
      open={open}
      disableClearable
      disabled={disabled || !options.length}
      value={selected ?? null}
      inputValue={open ? query : selectedName}
      onKeyDown={(event) => {
        // Keyboard focus keeps the current title visible. Typing starts a fresh
        // search, including when the user has just closed the list with Escape.
        if (
          !open &&
          event.key.length === 1 &&
          event.target instanceof HTMLInputElement
        )
          event.target.select();
      }}
      onOpen={() => setOpen(true)}
      onClose={() => {
        setOpen(false);
        setQuery("");
      }}
      onInputChange={(_, text, reason) => {
        if (reason === "input") setQuery(text);
      }}
      onChange={(_, item) => {
        if (item && item.id !== selected?.id) onSelect(item.id);
      }}
      options={options}
      getOptionLabel={displayName}
      getOptionKey={(item) => item.id}
      isOptionEqualToValue={(item, value) => item.id === value.id}
      filterOptions={(items) => {
        const needle = query.trim().toLocaleLowerCase();
        if (!needle) return items;
        const matchesCode = identifierMatcher(needle);
        return items.filter(
          (item) =>
            [displayName(item), item.original_test_name].some((name) =>
              name.toLocaleLowerCase().includes(needle),
            ) ||
            item.requested_methods.some(
              (method) =>
                methodLabel(method).toLocaleLowerCase().includes(needle) ||
                matchesCode(method.code) ||
                (method.revision &&
                  matchesCode(`${method.code}:${method.revision}`)),
            ),
        );
      }}
      noOptionsText="No matching tests in this list."
      renderOption={({ key, ...props }, item) => {
        const name = displayName(item);
        const methods = item.requested_methods.map(methodLabel).join(" · ");
        return (
          <li
            {...props}
            key={key}
            aria-label={name}
            aria-description={methods || undefined}
          >
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
                {name}
              </Typography>
              {methods && (
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ overflowWrap: "anywhere" }}
                >
                  {methods}
                </Typography>
              )}
            </Box>
          </li>
        );
      }}
      renderInput={(params) => (
        <TextField
          {...params}
          placeholder={open ? "Search by test name or method" : "Select a test"}
          inputProps={{ ...params.inputProps, "aria-label": "Selected test" }}
          InputProps={{
            ...params.InputProps,
            startAdornment:
              !open && selected ? (
                <Typography
                  component="h2"
                  variant="subtitle1"
                  title={selected.original_test_name}
                  sx={{
                    fontSize: { xs: 18, sm: 20 },
                    fontWeight: 650,
                    lineHeight: 1.3,
                    letterSpacing: "-.025em",
                    overflowWrap: "anywhere",
                    minWidth: 0,
                  }}
                >
                  {selectedName}
                </Typography>
              ) : undefined,
          }}
        />
      )}
      sx={{
        minWidth: 0,
        "& .MuiOutlinedInput-root": {
          minHeight: 36,
          py: 0.5,
          pl: 0.5,
          bgcolor: highlighted ? "#edf4ff" : "background.paper",
          "& fieldset": { borderColor: open ? undefined : "transparent" },
          "&:hover fieldset": { borderColor: "divider" },
          "&.Mui-focused fieldset": { borderColor: "primary.main" },
        },
        // The closed value is a wrapping heading. Its native input remains the
        // focus and pointer target, in the same footprint, for keyboard search.
        ...(!open &&
          selected && {
            "& .MuiAutocomplete-input": {
              position: "absolute",
              inset: 0,
              opacity: 0,
              width: "100% !important",
              boxSizing: "border-box",
            },
          }),
      }}
    />
  );
}
