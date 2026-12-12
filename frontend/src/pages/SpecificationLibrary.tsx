import { reviewUrl } from "../specificationLinks";
import { useEffect, useMemo, useState } from "react";
import {
  Link as RouterLink,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  InputAdornment,
  InputLabel,
  IconButton,
  List,
  ListItemButton,
  Menu,
  MenuItem,
  Paper,
  Select,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  Tabs,
  TextField,
  Typography,
  Tooltip,
  useMediaQuery,
} from "@mui/material";
import AddRoundedIcon from "@mui/icons-material/AddRounded";
import ArrowBackRoundedIcon from "@mui/icons-material/ArrowBackRounded";
import ArrowForwardRoundedIcon from "@mui/icons-material/ArrowForwardRounded";
import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import OpenInNewRoundedIcon from "@mui/icons-material/OpenInNewRounded";
import SearchRoundedIcon from "@mui/icons-material/SearchRounded";
import DeleteOutlineRoundedIcon from "@mui/icons-material/DeleteOutlineRounded";
import AssessmentOutlinedIcon from "@mui/icons-material/AssessmentOutlined";
import MoreHorizRoundedIcon from "@mui/icons-material/MoreHorizRounded";
import HistoryRoundedIcon from "@mui/icons-material/HistoryRounded";
import ChevronRightRoundedIcon from "@mui/icons-material/ChevronRightRounded";
import { ApiError, request, useResource } from "../api";
import { useAuth } from "../auth";
import {
  compareSpecificationDates,
  specificationVersionLabel,
} from "../specificationDates";
import SpecificationDetailsDialog from "../components/SpecificationDetailsDialog";
import { useSpecificationLibrary } from "../useSpecificationLibrary";
import FactSummary from "../components/FactSummary";
import DocumentRevisionNotice from "../components/DocumentRevisionNotice";
import { identifierMatcher } from "../identifierSearch";
import type { PageProps } from "../types";
import type {
  LibraryDetail,
  LibraryClaim,
  LibraryDocument,
} from "../libraryTypes";

function documentTitle(document: LibraryDocument) {
  return document.title || document.specification_id || document.original_name;
}

function LibraryStatus({
  document,
  canDevelop,
}: {
  document: LibraryDocument;
  canDevelop: boolean;
}) {
  const label =
    canDevelop && document.provider === "manual_reference"
      ? "Prepared example"
      : !document.run_id
        ? "Ready to analyze"
        : document.review_count > 0
          ? `${document.review_count} to review`
          : "Extracted";
  return (
    <Chip
      size="small"
      variant="outlined"
      color={document.review_count > 0 ? "warning" : "default"}
      label={label}
    />
  );
}

function dateLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? "—"
    : date.toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
}

function stageLabel(value: string | null) {
  if (!value) return "Not specified";
  const text = value.replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function stepLabel(claim: LibraryClaim, siblings: LibraryClaim[]) {
  if (!claim.sequence) return claim.configuration || "";
  const temperatures = [
    ...new Set(
      siblings
        .filter(
          (item) =>
            item.parameter_id === "temperature" &&
            item.stage === claim.stage &&
            item.sequence === claim.sequence &&
            (item.configuration ?? null) === (claim.configuration ?? null),
        )
        .map((item) => item.display_value),
    ),
  ];
  const temperature =
    claim.parameter_id !== "temperature" && temperatures.length === 1
      ? ` · ${temperatures[0]}`
      : "";
  return `Step ${claim.sequence}${temperature}${claim.configuration ? ` · ${claim.configuration}` : ""}`;
}

function requirementValue(value: string, unit: string | null) {
  return unit && value.endsWith(` ${unit}`)
    ? value.slice(0, -(unit.length + 1))
    : value;
}

export default function SpecificationLibrary({
  workspace,
  onRefresh,
}: PageProps) {
  const { canDevelop } = useAuth();
  const compactList = useMediaQuery("(max-width:599px)");
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { library, documents, versionGroups, families } =
    useSpecificationLibrary();
  const [query, setQuery] = useState("");
  const [company, setCompany] = useState("");
  const [listPage, setListPage] = useState(0);
  const [listRowsPerPage, setListRowsPerPage] = useState(10);
  const selectedId = params.get("document") || "";
  const requestedTestId = params.get("test") || "";
  const detail = useResource<LibraryDetail>(
    selectedId ? `/api/library/${encodeURIComponent(selectedId)}` : null,
  );
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<LibraryDocument | null>(null);
  const [notice, setNotice] = useState("");
  const [selectedTestId, setSelectedTestId] = useState("");
  const [detailTab, setDetailTab] = useState("tests");
  const [recordQuery, setRecordQuery] = useState("");
  const [recordPage, setRecordPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [removing, setRemoving] = useState<LibraryDocument | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState("");
  const [removeStale, setRemoveStale] = useState(false);
  const [specificationActions, setSpecificationActions] =
    useState<HTMLElement | null>(null);
  const [versionsFamilyId, setVersionsFamilyId] = useState<string | null>(null);

  useEffect(() => {
    library.refresh();
  }, [workspace.documents, library.refresh]);

  useEffect(() => {
    setSelectedTestId(requestedTestId);
    setDetailTab("tests");
    setRecordQuery("");
    setRecordPage(0);
    setSpecificationActions(null);
    setVersionsFamilyId(null);
  }, [selectedId, requestedTestId]);

  useEffect(() => {
    setRecordPage(0);
  }, [selectedTestId, recordQuery, rowsPerPage]);

  const requirementRecords = useMemo(() => {
    const needle = recordQuery.trim().toLocaleLowerCase();
    return (detail.data?.requirements ?? [])
      .filter(
        (item) => !selectedTestId || item.requirement_id === selectedTestId,
      )
      .flatMap((item) =>
        item.claims.map((claim, index) => ({
          key: `${item.requirement_id}-${index}`,
          test: item,
          claim,
        })),
      )
      .filter(({ test, claim }) =>
        [test.test_name, claim.label, claim.display_value, claim.stage]
          .filter(Boolean)
          .join(" ")
          .toLocaleLowerCase()
          .includes(needle),
      );
  }, [detail.data, selectedTestId, recordQuery]);

  const totalRecordCount = (detail.data?.requirements ?? []).reduce(
    (total, item) => total + item.claims.length,
    0,
  );

  const versionChoices = useMemo(() => {
    if (!versionsFamilyId) return [];
    const detailed =
      detail.data?.document.document_id === selectedId &&
      detail.data.document.family_id === versionsFamilyId
        ? detail.data.versions
        : undefined;
    return [...(detailed ?? versionGroups.get(versionsFamilyId) ?? [])]
      .filter((document) => document.family_id === versionsFamilyId)
      .sort(compareSpecificationDates);
  }, [versionsFamilyId, versionGroups, detail.data, selectedId]);
  const versionFamily = versionChoices[0];
  useEffect(() => {
    if (versionsFamilyId && !versionChoices.length) setVersionsFamilyId(null);
  }, [versionsFamilyId, versionChoices]);

  const companies = useMemo(
    () =>
      [...new Set(documents.map((item) => item.company_name).filter(Boolean))]
        .map(String)
        .sort((a, b) => a.localeCompare(b)),
    [documents],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    const matchesIdentifier = identifierMatcher(needle);
    const hits: {
      document: LibraryDocument;
      test?: NonNullable<LibraryDocument["search_tests"]>[number];
    }[] = [];
    for (const family of families) {
      if (
        company &&
        (company === "__unassigned__"
          ? Boolean(family.company_name)
          : family.company_name !== company)
      )
        continue;
      for (const document of versionGroups.get(family.family_id) ?? [family]) {
        const metadataMatches =
          !needle ||
          matchesIdentifier(document.specification_id) ||
          matchesIdentifier(document.original_name) ||
          [
            document.company_name,
            document.specification_id,
            document.title,
            document.original_name,
            document.revision,
            document.specification_date,
            specificationVersionLabel(document),
          ]
            .filter(Boolean)
            .join(" ")
            .toLocaleLowerCase()
            .includes(needle);
        const test =
          !metadataMatches &&
          document.search_tests?.find(
            (row) =>
              row.test_name.toLocaleLowerCase().includes(needle) ||
              row.methods.some(
                (method) =>
                  method.toLocaleLowerCase().includes(needle) ||
                  matchesIdentifier(method),
              ),
          );
        if (metadataMatches || test) {
          hits.push({ document, test: test || undefined });
          break;
        }
      }
    }
    return hits;
  }, [families, versionGroups, query, company]);

  useEffect(() => {
    setListPage(0);
  }, [query, company, listRowsPerPage]);
  const visibleListPage = Math.min(
    listPage,
    Math.max(0, Math.ceil(filtered.length / listRowsPerPage) - 1),
  );
  const visibleFamilies = filtered.slice(
    visibleListPage * listRowsPerPage,
    (visibleListPage + 1) * listRowsPerPage,
  );

  const current = detail.data?.document;
  const selectedTest =
    detail.data?.requirements.find(
      (item) => item.requirement_id === selectedTestId,
    ) || detail.data?.requirements[0];
  const selectedFamily =
    current?.family_id ||
    documents.find((document) => document.document_id === selectedId)
      ?.family_id;

  const openAdd = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const openEdit = (document: LibraryDocument) => {
    setEditing(document);
    setDialogOpen(true);
  };

  const removeSpecification = async () => {
    if (!removing || removeBusy) return;
    setRemoveBusy(true);
    setRemoveError("");
    try {
      await request(
        `/api/library/${encodeURIComponent(removing.document_id)}`,
        {
          method: "DELETE",
          body: JSON.stringify({ version: removing.version }),
        },
      );
      if (selectedId === removing.document_id) setParams({});
      setNotice("Specification removed from your library.");
      setRemoving(null);
      library.refresh();
      onRefresh();
    } catch (reason) {
      setRemoveStale(reason instanceof ApiError && reason.status === 409);
      setRemoveError(
        reason instanceof Error
          ? reason.message
          : "Unable to remove this specification.",
      );
    } finally {
      setRemoveBusy(false);
    }
  };

  return (
    <Box sx={{ maxWidth: 1520, mx: "auto", px: { xs: 2, md: 4 }, py: 3 }}>
      <Stack
        direction={{ xs: "column", sm: "row" }}
        justifyContent="space-between"
        alignItems={{ sm: "center" }}
        spacing={2}
        sx={{ mb: 3 }}
      >
        <Box>
          {selectedId && (
            <Button
              startIcon={<ArrowBackRoundedIcon />}
              onClick={() => setParams({})}
              sx={{ px: 0, mb: 0.5 }}
            >
              All specifications
            </Button>
          )}
          <Typography variant="h4">
            {selectedId ? "Specification details" : "Specification library"}
          </Typography>
          <Typography color="text.secondary" sx={{ mt: 0.5 }}>
            {selectedId
              ? "Browse the saved tests and requirements for this specification."
              : "Customer specifications, extracted tests and saved versions."}
          </Typography>
        </Box>
        {!selectedId && (
          <Stack
            direction="row"
            spacing={1}
            sx={{ flexShrink: 0, alignSelf: { xs: "flex-start", sm: "auto" } }}
          >
            <Button
              variant="contained"
              startIcon={<AddRoundedIcon />}
              onClick={openAdd}
            >
              Add specification
            </Button>
          </Stack>
        )}
      </Stack>

      {notice && (
        <Alert severity="success" onClose={() => setNotice("")} sx={{ mb: 2 }}>
          {notice}
        </Alert>
      )}
      {library.error && (
        <Alert
          severity="error"
          action={<Button onClick={library.refresh}>Retry</Button>}
          sx={{ mb: 2 }}
        >
          {library.error}
        </Alert>
      )}

      {!selectedId && (!library.error || library.data) && (
        <Paper
          variant="outlined"
          role="region"
          aria-label="Saved specification list"
          sx={{ overflow: "hidden", mb: 3 }}
        >
          {documents.length > 0 && (
            <Stack
              direction={{ xs: "column", sm: "row" }}
              spacing={1.5}
              alignItems={{ sm: "center" }}
              sx={{ p: 2 }}
            >
              <TextField
                placeholder="Search company, specification, test or method"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                inputProps={{ "aria-label": "Search specification library" }}
                sx={{ flex: 1, minWidth: 0 }}
                InputProps={{
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchRoundedIcon fontSize="small" />
                    </InputAdornment>
                  ),
                }}
              />
              <FormControl size="small" sx={{ minWidth: 190 }}>
                <InputLabel id="library-company-label">
                  Customer company
                </InputLabel>
                <Select
                  labelId="library-company-label"
                  label="Customer company"
                  value={company}
                  onChange={(event) => setCompany(event.target.value)}
                >
                  <MenuItem value="">All companies</MenuItem>
                  {companies.map((name) => (
                    <MenuItem value={name} key={name}>
                      {name}
                    </MenuItem>
                  ))}
                  <MenuItem value="__unassigned__">Not assigned yet</MenuItem>
                </Select>
              </FormControl>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ whiteSpace: "nowrap" }}
              >
                {families.length} specification
                {families.length === 1 ? "" : "s"}
                {" · "}
                {documents.length} saved version
                {documents.length === 1 ? "" : "s"}
              </Typography>
            </Stack>
          )}

          {library.loading && !library.data ? (
            <Box sx={{ py: 6, textAlign: "center" }}>
              <CircularProgress size={24} />
            </Box>
          ) : documents.length === 0 ? (
            <Box
              sx={{
                px: 3,
                py: { xs: 4, sm: 5 },
                textAlign: "center",
                borderTop: "1px solid",
                borderColor: "divider",
              }}
            >
              <DescriptionOutlinedIcon
                sx={{ fontSize: 38, color: "#8b9bb2", mb: 1 }}
              />
              <Typography variant="h6">
                Your customer specifications, in one place
              </Typography>
              <Typography
                color="text.secondary"
                sx={{ mt: 0.75, maxWidth: 430, mx: "auto" }}
              >
                Choose Add specification to upload a customer PDF and review its
                tests.
              </Typography>
            </Box>
          ) : !filtered.length ? (
            <Stack alignItems="center" spacing={1} sx={{ px: 2, py: 4 }}>
              <Typography>No specifications match this search.</Typography>
              <Button
                onClick={() => {
                  setQuery("");
                  setCompany("");
                }}
              >
                Clear filters
              </Button>
            </Stack>
          ) : (
            <TableContainer
              role="region"
              aria-label="Specification table scroll area"
              tabIndex={0}
              sx={{ maxHeight: "min(760px, calc(100dvh - 280px))" }}
            >
              <Table
                stickyHeader
                size="small"
                aria-label="Saved customer specifications"
                sx={{
                  minWidth: compactList ? 0 : 960,
                  tableLayout: "fixed",
                  "& th": {
                    bgcolor: "#f5f7fb",
                    color: "#53647b",
                    fontWeight: 650,
                  },
                  "& td": { py: 1.75, borderColor: "#e6ebf2" },
                  "& tbody tr:last-child td": { borderBottom: 0 },
                }}
              >
                {compactList ? (
                  <colgroup>
                    <col />
                    <col style={{ width: 84 }} />
                  </colgroup>
                ) : (
                  <colgroup>
                    <col style={{ width: 144 }} />
                    <col />
                    <col style={{ width: 132 }} />
                    <col style={{ width: 60 }} />
                    <col style={{ width: 140 }} />
                    <col style={{ width: 116 }} />
                    <col style={{ width: 88 }} />
                  </colgroup>
                )}
                <TableHead>
                  <TableRow>
                    {!compactList && <TableCell>Customer</TableCell>}
                    <TableCell>Specification</TableCell>
                    {!compactList && (
                      <>
                        <TableCell>Spec date</TableCell>
                        <TableCell align="right">Tests</TableCell>
                        <TableCell>Status</TableCell>
                        <TableCell>Updated</TableCell>
                      </>
                    )}
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {visibleFamilies.map(({ document, test }) => (
                    <TableRow
                      key={document.family_id}
                      selected={document.family_id === selectedFamily}
                      sx={{ "&.Mui-selected": { bgcolor: "#f0f5ff" } }}
                    >
                      {!compactList && (
                        <TableCell
                          sx={{
                            color: document.company_name
                              ? "text.primary"
                              : "text.secondary",
                            overflowWrap: "anywhere",
                          }}
                        >
                          {document.company_name || "Not assigned"}
                        </TableCell>
                      )}
                      <TableCell>
                        <Button
                          onClick={() =>
                            setParams({
                              document: document.document_id,
                              ...(test ? { test: test.requirement_id } : {}),
                            })
                          }
                          sx={{
                            px: 0,
                            minWidth: 0,
                            textAlign: "left",
                            justifyContent: "flex-start",
                            lineHeight: 1.5,
                            overflowWrap: "anywhere",
                          }}
                        >
                          {documentTitle(document)}
                        </Button>
                        {compactList && (
                          <Stack
                            direction="row"
                            alignItems="baseline"
                            flexWrap="wrap"
                            columnGap={0.75}
                            sx={{
                              color: "text.secondary",
                              overflowWrap: "anywhere",
                            }}
                          >
                            <Typography variant="caption">
                              {document.company_name || "Unassigned customer"}
                            </Typography>
                            <Typography variant="caption">
                              {specificationVersionLabel(document)}
                            </Typography>
                          </Stack>
                        )}
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          display="block"
                          sx={{ overflowWrap: "anywhere" }}
                        >
                          {document.specification_id && document.title
                            ? `${document.specification_id} · `
                            : ""}
                          {document.original_name}
                        </Typography>
                        {test && (
                          <Typography
                            variant="caption"
                            color="text.secondary"
                            display="block"
                            sx={{ overflowWrap: "anywhere" }}
                          >
                            Test: {test.test_name}
                            {test.methods.length
                              ? ` · ${test.methods.join(" · ")}`
                              : ""}
                          </Typography>
                        )}
                        <Stack
                          direction="row"
                          alignItems="center"
                          flexWrap="wrap"
                          columnGap={1}
                          rowGap={0.5}
                          sx={{ mt: compactList ? 0.5 : 0 }}
                        >
                          {compactList && (
                            <LibraryStatus
                              document={document}
                              canDevelop={canDevelop}
                            />
                          )}
                          {(versionGroups.get(document.family_id)?.length ??
                            0) > 1 && (
                            <Button
                              size="small"
                              startIcon={
                                <HistoryRoundedIcon sx={{ fontSize: 15 }} />
                              }
                              onClick={() =>
                                setVersionsFamilyId(document.family_id)
                              }
                              sx={{ mt: 0.25, p: 0, minWidth: 0, fontSize: 12 }}
                            >
                              {versionGroups.get(document.family_id)!.length}{" "}
                              versions
                            </Button>
                          )}
                        </Stack>
                      </TableCell>
                      {!compactList && (
                        <>
                          <TableCell>
                            {specificationVersionLabel(document)}
                          </TableCell>
                          <TableCell align="right">
                            {document.run_id ? document.requirement_count : "—"}
                          </TableCell>
                          <TableCell>
                            <LibraryStatus
                              document={document}
                              canDevelop={canDevelop}
                            />
                          </TableCell>
                          <TableCell
                            sx={{
                              whiteSpace: "nowrap",
                              color: "text.secondary",
                            }}
                          >
                            {dateLabel(document.updated_at)}
                          </TableCell>
                        </>
                      )}
                      <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                        <Tooltip title="Review PDF">
                          <IconButton
                            size="small"
                            component={RouterLink}
                            to={reviewUrl(document.document_id)}
                            aria-label={`Review ${documentTitle(document)}`}
                          >
                            <DescriptionOutlinedIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title="Remove from library">
                          <IconButton
                            size="small"
                            aria-label={`Remove ${documentTitle(document)}`}
                            onClick={() => {
                              setRemoving(document);
                              setRemoveError("");
                              setRemoveStale(false);
                            }}
                          >
                            <DeleteOutlineRoundedIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          {filtered.length > 10 && (
            <TablePagination
              component="div"
              count={filtered.length}
              page={visibleListPage}
              rowsPerPage={listRowsPerPage}
              rowsPerPageOptions={[10, 25, 50]}
              labelRowsPerPage="Specifications per page"
              onPageChange={(_event, value) => setListPage(value)}
              onRowsPerPageChange={(event) =>
                setListRowsPerPage(Number(event.target.value))
              }
              sx={{
                borderTop: "1px solid",
                borderColor: "divider",
                "& .MuiTablePagination-toolbar": {
                  flexWrap: "wrap",
                  justifyContent: "flex-end",
                  px: { xs: 1, sm: 2 },
                  py: { xs: 0.5, sm: 0 },
                },
                "& .MuiTablePagination-spacer": {
                  display: { xs: "none", sm: "block" },
                },
                "& .MuiTablePagination-actions": { ml: { xs: 1, sm: 2 } },
              }}
            />
          )}
        </Paper>
      )}

      {detail.loading && !detail.data && selectedId && (
        <Box sx={{ p: 4, textAlign: "center" }}>
          <CircularProgress size={24} />
        </Box>
      )}
      {detail.error && (
        <Alert
          severity="error"
          action={<Button onClick={detail.refresh}>Retry</Button>}
        >
          {detail.error}
        </Alert>
      )}
      {selectedId && current && detail.data && (
        <Paper variant="outlined" sx={{ overflow: "hidden" }}>
          <DocumentRevisionNotice
            issues={current.document_review_issues}
            sourceReviewUrl={reviewUrl(current.document_id)}
          />
          <Box
            sx={{
              p: 2,
              borderBottom: "1px solid",
              borderColor: "divider",
            }}
          >
            {canDevelop && current.provider === "manual_reference" && (
              <Alert severity="info" sx={{ mb: 1.5, py: 0.25 }}>
                Manually prepared example requirements. Analyze the PDF to
                evaluate a model.
              </Alert>
            )}
            <Stack
              direction={{ xs: "column", md: "row" }}
              spacing={2}
              justifyContent="space-between"
              alignItems={{ md: "flex-start" }}
            >
              <Box sx={{ minWidth: 0 }}>
                <Typography variant="caption" color="text.secondary">
                  SELECTED SPECIFICATION
                </Typography>
                <Typography variant="h6" sx={{ mt: 0.5 }}>
                  {documentTitle(current)}
                </Typography>
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ mt: 0.5 }}
                >
                  {current.company_name || "Customer not assigned"}
                  {current.specification_id
                    ? ` · ${current.specification_id}`
                    : ""}
                  {` · ${specificationVersionLabel(current)}`}
                </Typography>
              </Box>
              <Stack
                direction="row"
                spacing={1}
                flexWrap="wrap"
                useFlexGap
                sx={{ flexShrink: 0 }}
              >
                <Button
                  component={RouterLink}
                  to={reviewUrl(
                    current.document_id,
                    detailTab === "tests"
                      ? selectedTest?.requirement_id
                      : selectedTestId || undefined,
                  )}
                  variant="contained"
                  endIcon={<ArrowForwardRoundedIcon />}
                >
                  Read PDF & review
                </Button>
                <Button
                  component={RouterLink}
                  to={`/reports?document=${encodeURIComponent(current.document_id)}`}
                  startIcon={<AssessmentOutlinedIcon />}
                  variant="outlined"
                >
                  Gap report
                </Button>
                <Tooltip title="Specification actions">
                  <IconButton
                    id="specification-actions-button"
                    aria-label="Specification actions"
                    aria-haspopup="menu"
                    aria-expanded={Boolean(specificationActions)}
                    aria-controls={
                      specificationActions
                        ? "specification-actions-menu"
                        : undefined
                    }
                    onClick={(event) =>
                      setSpecificationActions(event.currentTarget)
                    }
                  >
                    <MoreHorizRoundedIcon />
                  </IconButton>
                </Tooltip>
                <Menu
                  id="specification-actions-menu"
                  anchorEl={specificationActions}
                  open={Boolean(specificationActions)}
                  onClose={() => setSpecificationActions(null)}
                  slotProps={{
                    list: {
                      "aria-labelledby": "specification-actions-button",
                    },
                  }}
                >
                  <MenuItem
                    onClick={() => {
                      setSpecificationActions(null);
                      openEdit(current);
                    }}
                  >
                    <EditOutlinedIcon fontSize="small" sx={{ mr: 1 }} />
                    Edit details
                  </MenuItem>
                  <MenuItem
                    onClick={() => {
                      setSpecificationActions(null);
                      setRemoving(current);
                      setRemoveError("");
                      setRemoveStale(false);
                    }}
                  >
                    <DeleteOutlineRoundedIcon fontSize="small" sx={{ mr: 1 }} />
                    Remove from library
                  </MenuItem>
                </Menu>
              </Stack>
            </Stack>
            <Stack
              direction={{ xs: "column", sm: "row" }}
              spacing={1.5}
              alignItems={{ sm: "center" }}
              sx={{ mt: 2 }}
            >
              {detail.data.versions.length > 1 && (
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<HistoryRoundedIcon fontSize="small" />}
                  onClick={() => setVersionsFamilyId(current.family_id)}
                  sx={{ alignSelf: "flex-start", flexShrink: 0 }}
                >
                  Versions ({detail.data.versions.length})
                </Button>
              )}
              <Typography variant="caption" color="text.secondary">
                {current.original_name} · {current.page_count} pages ·{" "}
                {current.requirement_count} tests
              </Typography>
            </Stack>
          </Box>
          {detail.data.requirements.length === 0 ? (
            <Box sx={{ p: 4 }}>
              <Typography fontWeight={600}>
                No extracted requirements yet
              </Typography>
              <Typography color="text.secondary" sx={{ mt: 0.5 }}>
                The PDF is saved. Choose Read PDF &amp; review above to extract
                its test requirements.
              </Typography>
            </Box>
          ) : (
            <>
              <Tabs
                value={detailTab}
                onChange={(_, value) => setDetailTab(value)}
                aria-label="Saved specification data"
                sx={{
                  px: { xs: 1, md: 2 },
                  borderBottom: "1px solid",
                  borderColor: "divider",
                }}
              >
                <Tab
                  value="tests"
                  label={`Test items (${detail.data.requirements.length})`}
                />
                <Tab value="records" label="Detailed records" />
              </Tabs>
              {detailTab === "tests" && (
                <Box
                  sx={{
                    display: "grid",
                    gridTemplateColumns: {
                      xs: "minmax(0, 1fr)",
                      md: "270px minmax(0, 1fr)",
                    },
                  }}
                >
                  <List
                    aria-label="Saved test items"
                    disablePadding
                    sx={{
                      maxHeight: { xs: 240, md: 560 },
                      overflowY: "auto",
                      borderRight: { md: "1px solid #e2e8f0" },
                      borderBottom: { xs: "1px solid #e2e8f0", md: 0 },
                      borderColor: "divider",
                    }}
                  >
                    {detail.data.requirements.map((requirement) => (
                      <ListItemButton
                        key={requirement.requirement_id}
                        aria-label={requirement.test_name}
                        selected={
                          selectedTest?.requirement_id ===
                          requirement.requirement_id
                        }
                        aria-current={
                          selectedTest?.requirement_id ===
                          requirement.requirement_id
                            ? "true"
                            : undefined
                        }
                        onClick={() =>
                          setSelectedTestId(requirement.requirement_id)
                        }
                        sx={{
                          p: 2.5,
                          display: "block",
                          borderBottom: "1px solid",
                          borderColor: "divider",
                          borderLeft: "3px solid transparent",
                          "&.Mui-selected": {
                            bgcolor: "#edf3ff",
                            borderLeftColor: "primary.main",
                          },
                        }}
                      >
                        <Typography variant="body2" fontWeight={600}>
                          {requirement.test_name}
                        </Typography>
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{
                            display: "block",
                            mt: 0.5,
                            overflowWrap: "anywhere",
                          }}
                        >
                          {requirement.methods.join(" · ") ||
                            "Customer-defined procedure"}
                        </Typography>
                      </ListItemButton>
                    ))}
                  </List>
                  {selectedTest && (
                    <Box sx={{ p: { xs: 2, md: 3 }, minWidth: 0 }}>
                      <Box sx={{ mb: 2.5, minWidth: 0 }}>
                        <Typography
                          variant="h6"
                          sx={{ overflowWrap: "anywhere" }}
                        >
                          {selectedTest.test_name}
                        </Typography>
                        <Typography
                          variant="body2"
                          color="text.secondary"
                          sx={{ mt: 0.5 }}
                        >
                          Saved customer requirements
                        </Typography>
                      </Box>
                      <Stack
                        spacing={2.5}
                        divider={
                          <Box
                            sx={{
                              borderBottom: "1px solid",
                              borderColor: "divider",
                            }}
                          />
                        }
                      >
                        <Box>
                          <Typography
                            variant="body2"
                            fontWeight={600}
                            sx={{ mb: 0.75 }}
                          >
                            Method
                          </Typography>
                          <Typography variant="body2">
                            {selectedTest.methods.join(" · ") ||
                              "Customer-defined procedure"}
                          </Typography>
                        </Box>
                        {(
                          [
                            ["condition", "Conditions and scope"],
                            ["criterion", "Test specification"],
                          ] as const
                        ).map(([kind, label]) => {
                          const claims = selectedTest.claims.filter((claim) =>
                            kind === "criterion"
                              ? ["criterion", "reporting"].includes(
                                  claim.kind || "",
                                )
                              : !["criterion", "reporting"].includes(
                                  claim.kind || "",
                                ),
                          );
                          const facts = claims
                            .filter(
                              (claim) =>
                                !["unknown", "unparsed", "unresolved"].includes(
                                  claim.status,
                                ),
                            )
                            .map((claim) => ({
                              label: claim.label,
                              value: claim.display_value,
                              context: claim.sequence
                                ? `step ${claim.sequence}`
                                : claim.stage &&
                                    !["general", "measurement"].includes(
                                      claim.stage,
                                    )
                                  ? stageLabel(claim.stage)
                                  : undefined,
                            }));
                          return (
                            <Box key={kind}>
                              <Typography
                                variant="body2"
                                fontWeight={600}
                                sx={{ mb: 0.75 }}
                              >
                                {label}
                              </Typography>
                              <FactSummary
                                facts={facts}
                                emptyLabel={
                                  claims.length
                                    ? "Additional wording is saved in the details."
                                    : "Not recorded"
                                }
                                limit={3}
                              />
                            </Box>
                          );
                        })}
                      </Stack>
                      <Box
                        sx={{
                          mt: 3,
                          pt: 2,
                          borderTop: "1px solid",
                          borderColor: "divider",
                        }}
                      >
                        <Button
                          variant="outlined"
                          onClick={() => {
                            setSelectedTestId(selectedTest.requirement_id);
                            setDetailTab("records");
                          }}
                          endIcon={<ArrowForwardRoundedIcon />}
                        >
                          View detailed requirements
                        </Button>
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{ display: "block", mt: 1 }}
                        >
                          Includes all saved parameters, stages and links to
                          their source pages.
                        </Typography>
                      </Box>
                    </Box>
                  )}
                </Box>
              )}
              {detailTab === "records" && (
                <>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ px: { xs: 2, md: 3 }, pt: 2, display: "block" }}
                  >
                    {totalRecordCount} saved parameter records across this
                    specification.
                  </Typography>
                  <Box sx={{ px: { xs: 2, md: 3 }, py: 2 }}>
                    <Stack
                      direction={{ xs: "column", sm: "row" }}
                      spacing={1.5}
                    >
                      <FormControl size="small" sx={{ minWidth: 240 }}>
                        <InputLabel id="library-test-label">
                          Test item
                        </InputLabel>
                        <Select
                          labelId="library-test-label"
                          label="Test item"
                          value={selectedTestId}
                          onChange={(event) =>
                            setSelectedTestId(event.target.value)
                          }
                        >
                          <MenuItem value="">All test items</MenuItem>
                          {detail.data.requirements.map((requirement) => (
                            <MenuItem
                              key={requirement.requirement_id}
                              value={requirement.requirement_id}
                            >
                              {requirement.test_name}
                            </MenuItem>
                          ))}
                        </Select>
                      </FormControl>
                      <TextField
                        size="small"
                        placeholder="Find a parameter or requirement"
                        value={recordQuery}
                        onChange={(event) => setRecordQuery(event.target.value)}
                        inputProps={{
                          "aria-label": "Search requirement records",
                        }}
                        sx={{ flex: 1 }}
                        InputProps={{
                          startAdornment: (
                            <InputAdornment position="start">
                              <SearchRoundedIcon fontSize="small" />
                            </InputAdornment>
                          ),
                        }}
                      />
                    </Stack>
                  </Box>
                  <TableContainer>
                    <Table
                      size="small"
                      aria-label="Saved requirement records"
                      sx={{
                        "& th": { whiteSpace: "nowrap" },
                        "& td": { verticalAlign: "top" },
                      }}
                    >
                      <TableHead>
                        <TableRow>
                          {!selectedTestId && (
                            <TableCell sx={{ pl: { xs: 2, md: 3 } }}>
                              Test item
                            </TableCell>
                          )}
                          <TableCell
                            sx={{
                              pl: selectedTestId ? { xs: 2, md: 3 } : undefined,
                            }}
                          >
                            Parameter
                          </TableCell>
                          <TableCell>Customer requirement</TableCell>
                          <TableCell>Unit</TableCell>
                          <TableCell>Stage / step</TableCell>
                          <TableCell>Source</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {requirementRecords
                          .slice(
                            recordPage * rowsPerPage,
                            (recordPage + 1) * rowsPerPage,
                          )
                          .map(({ key, test, claim }) => (
                            <TableRow key={key} hover>
                              {!selectedTestId && (
                                <TableCell
                                  sx={{ pl: { xs: 2, md: 3 }, minWidth: 160 }}
                                >
                                  {test.test_name}
                                </TableCell>
                              )}
                              <TableCell
                                sx={{
                                  pl: selectedTestId
                                    ? { xs: 2, md: 3 }
                                    : undefined,
                                  minWidth: 150,
                                }}
                              >
                                <Typography variant="body2" fontWeight={550}>
                                  {claim.label}
                                </Typography>
                              </TableCell>
                              <TableCell
                                sx={{
                                  minWidth: 210,
                                  maxWidth: 420,
                                  overflowWrap: "anywhere",
                                }}
                              >
                                <Typography variant="body2">
                                  {requirementValue(
                                    claim.display_value,
                                    claim.unit,
                                  )}
                                </Typography>
                                {["unknown", "unparsed", "unresolved"].includes(
                                  claim.status,
                                ) && (
                                  <Typography
                                    variant="caption"
                                    color="warning.main"
                                  >
                                    Needs interpretation
                                  </Typography>
                                )}
                              </TableCell>
                              <TableCell
                                sx={{
                                  color: "text.secondary",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {claim.unit || "—"}
                              </TableCell>
                              <TableCell
                                sx={{ color: "text.secondary", minWidth: 115 }}
                              >
                                <Typography variant="body2">
                                  {stageLabel(claim.stage)}
                                </Typography>
                                {stepLabel(claim, test.claims) && (
                                  <Typography
                                    variant="caption"
                                    display="block"
                                    color="text.secondary"
                                  >
                                    {stepLabel(claim, test.claims)}
                                  </Typography>
                                )}
                              </TableCell>
                              <TableCell sx={{ whiteSpace: "nowrap" }}>
                                <Button
                                  component={RouterLink}
                                  to={reviewUrl(
                                    current.document_id,
                                    test.requirement_id,
                                    claim.source_page,
                                  )}
                                  size="small"
                                  startIcon={
                                    <OpenInNewRoundedIcon
                                      sx={{ fontSize: "14px !important" }}
                                    />
                                  }
                                >
                                  {claim.source_page
                                    ? `Page ${claim.source_page}`
                                    : "View source"}
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        {!requirementRecords.length && (
                          <TableRow>
                            <TableCell
                              colSpan={selectedTestId ? 5 : 6}
                              sx={{
                                py: 4,
                                textAlign: "center",
                                color: "text.secondary",
                              }}
                            >
                              No requirement records match this filter.
                            </TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </TableContainer>
                  <TablePagination
                    component="div"
                    count={requirementRecords.length}
                    page={recordPage}
                    rowsPerPage={rowsPerPage}
                    rowsPerPageOptions={[10, 20, 50]}
                    labelRowsPerPage="Records per page"
                    onPageChange={(_, page) => setRecordPage(page)}
                    onRowsPerPageChange={(event) =>
                      setRowsPerPage(Number(event.target.value))
                    }
                  />
                </>
              )}
            </>
          )}
        </Paper>
      )}

      <Dialog
        open={Boolean(versionsFamilyId && versionFamily)}
        onClose={() => setVersionsFamilyId(null)}
        maxWidth="sm"
        fullWidth
        scroll="paper"
        aria-labelledby="specification-versions-title"
      >
        <DialogTitle id="specification-versions-heading">
          <Box component="span" id="specification-versions-title">
            Specification versions
          </Box>
          {versionFamily && (
            <Typography
              variant="body2"
              color="text.secondary"
              sx={{ mt: 0.5, overflowWrap: "anywhere" }}
            >
              {versionFamily.company_name || "Customer not assigned"} ·{" "}
              {documentTitle(versionFamily)}
            </Typography>
          )}
        </DialogTitle>
        <DialogContent dividers sx={{ p: 0 }}>
          <List disablePadding aria-label="Saved specification versions">
            {versionChoices.map((version) => (
              <ListItemButton
                key={version.document_id}
                selected={version.document_id === selectedId}
                aria-label={`Open version ${specificationVersionLabel(version)}: ${version.original_name}`}
                onClick={() => {
                  setVersionsFamilyId(null);
                  if (version.document_id !== selectedId)
                    setParams({ document: version.document_id });
                }}
                sx={{
                  px: 2.5,
                  py: 1.75,
                  gap: 1.25,
                  borderBottom: "1px solid",
                  borderColor: "divider",
                  alignItems: "center",
                }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack
                    direction="row"
                    alignItems="center"
                    gap={0.75}
                    useFlexGap
                    flexWrap="wrap"
                  >
                    <Typography variant="body2" fontWeight={650}>
                      {specificationVersionLabel(version)}
                    </Typography>
                    {version.document_id === selectedId && (
                      <Chip
                        size="small"
                        label="Viewing"
                        color="primary"
                        variant="outlined"
                        sx={{ height: 20, fontSize: 11 }}
                      />
                    )}
                  </Stack>
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={{ mt: 0.5, overflowWrap: "anywhere" }}
                  >
                    {version.original_name}
                  </Typography>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ display: "block", mt: 0.25 }}
                  >
                    {version.run_id
                      ? `${version.requirement_count} tests · ${version.review_count ? `${version.review_count} to review` : "Extracted"}`
                      : "Ready to analyze"}
                  </Typography>
                </Box>
                <ChevronRightRoundedIcon fontSize="small" color="action" />
              </ListItemButton>
            ))}
          </List>
        </DialogContent>
        <DialogActions sx={{ px: 2.5, py: 1.5 }}>
          <Button onClick={() => setVersionsFamilyId(null)}>Close</Button>
        </DialogActions>
      </Dialog>
      <Dialog
        open={Boolean(removing)}
        onClose={() => {
          if (!removeBusy) setRemoving(null);
        }}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>Remove this specification?</DialogTitle>
        <DialogContent>
          <Typography fontWeight={600} sx={{ mb: 1 }}>
            {removing ? documentTitle(removing) : ""}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            This version will no longer appear in your library or report
            selection. Other versions remain available. Its original PDF and
            saved history are retained.
          </Typography>
          {removeError && (
            <Alert
              severity="error"
              sx={{ mt: 2 }}
              action={
                removeStale ? (
                  <Button
                    color="inherit"
                    onClick={() => {
                      setRemoving(null);
                      library.refresh();
                      onRefresh();
                    }}
                  >
                    Reload library
                  </Button>
                ) : undefined
              }
            >
              {removeError}
            </Alert>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button disabled={removeBusy} onClick={() => setRemoving(null)}>
            Cancel
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={removeBusy || removeStale}
            onClick={() => void removeSpecification()}
          >
            {removeBusy ? "Removing…" : "Remove from library"}
          </Button>
        </DialogActions>
      </Dialog>
      {dialogOpen && (
        <SpecificationDetailsDialog
          editing={editing}
          families={families}
          familiesReady={Boolean(library.data)}
          familiesError={library.error}
          onRetryFamilies={library.refresh}
          onRefresh={onRefresh}
          onClose={() => setDialogOpen(false)}
          onSaved={(documentId, receipt) => {
            setDialogOpen(false);
            library.refresh();
            detail.refresh();
            if (editing) setNotice("Specification details saved.");
            else
              navigate(reviewUrl(documentId), {
                state: { uploadReceipt: receipt },
              });
          }}
        />
      )}
    </Box>
  );
}
