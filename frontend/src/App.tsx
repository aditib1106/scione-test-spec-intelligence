import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Link,
  NavLink,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Divider,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Stack,
  Tab,
  Tabs,
  Typography,
  Tooltip,
} from "@mui/material";
import ScienceOutlined from "@mui/icons-material/ScienceOutlined";
import GridViewOutlined from "@mui/icons-material/GridViewOutlined";
import DescriptionOutlined from "@mui/icons-material/DescriptionOutlined";
import AssessmentOutlined from "@mui/icons-material/AssessmentOutlined";
import CodeRounded from "@mui/icons-material/CodeRounded";
import MonitorHeartOutlined from "@mui/icons-material/MonitorHeartOutlined";
import MenuRounded from "@mui/icons-material/MenuRounded";
import MenuOpenRounded from "@mui/icons-material/MenuOpenRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import ArrowForwardRounded from "@mui/icons-material/ArrowForwardRounded";
import { useResource } from "./api";
import { useAuth } from "./auth";
import Login from "./pages/Login";
import SessionControls from "./components/SessionControls";
import {
  InferenceActivityBanner,
  InferenceActivityProvider,
} from "./components/InferenceActivity";
import type { Workspace } from "./types";
const MyLab = lazy(() => import("./pages/MyLab"));
const TestCatalog = lazy(() => import("./pages/TestCatalog"));
const Specifications = lazy(() => import("./pages/Specifications"));
const SpecificationLibrary = lazy(() => import("./pages/SpecificationLibrary"));
const Reports = lazy(() => import("./pages/Reports"));
const Comparison = lazy(() => import("./pages/Comparison"));
const Developer = lazy(() => import("./pages/Developer"));
const Monitoring = lazy(() => import("./pages/Monitoring"));

const navigation = [
  {
    path: "/specifications/library",
    label: "Specifications",
    icon: DescriptionOutlined,
  },
  { path: "/reports", label: "Gap report", icon: AssessmentOutlined },
  { path: "/my-lab", label: "Lab capability", icon: ScienceOutlined },
  { path: "/catalog", label: "Test catalog", icon: GridViewOutlined },
];

const SIDEBAR_PREFERENCE = "scione.sidebar.collapsed";

function savedSidebarPreference() {
  try {
    return window.localStorage.getItem(SIDEBAR_PREFERENCE) === "true";
  } catch {
    return false;
  }
}

export default function App() {
  const auth = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(() => {
    if (auth.loading || auth.error) return;
    if (!auth.session?.authenticated && location.pathname !== "/login")
      navigate("/login", { replace: true });
    if (auth.session?.authenticated && location.pathname === "/login")
      navigate("/specifications/library", { replace: true });
  }, [
    auth.loading,
    auth.error,
    auth.session?.authenticated,
    location.pathname,
    navigate,
  ]);
  if (auth.loading)
    return (
      <Stack
        alignItems="center"
        justifyContent="center"
        sx={{ minHeight: "100dvh", bgcolor: "#f5f7fb" }}
      >
        <CircularProgress size={28} />
        <Typography color="text.secondary" sx={{ mt: 2 }}>
          Opening your workspace…
        </Typography>
      </Stack>
    );
  if (auth.error)
    return (
      <Stack
        alignItems="center"
        justifyContent="center"
        gap={2}
        sx={{ minHeight: "100dvh", p: 3 }}
      >
        <Alert severity="error">{auth.error}</Alert>
        <Button variant="outlined" onClick={() => void auth.refresh()}>
          Try again
        </Button>
      </Stack>
    );
  if (!auth.session?.authenticated || !auth.session.user) return <Login />;
  return (
    <InferenceActivityProvider
      key={`${auth.session.user.id}:${auth.session.user.lab_id ?? "local"}`}
    >
      <WorkspaceApp />
    </InferenceActivityProvider>
  );
}

function WorkspaceApp() {
  const auth = useAuth();
  const location = useLocation();
  const isMonitoring = location.pathname === "/monitoring";
  const needsLabSelection =
    auth.canDevelop &&
    auth.session?.enabled !== false &&
    !auth.session?.user?.lab_id;
  const {
    data: workspace,
    error,
    refresh,
  } = useResource<Workspace>(
    needsLabSelection || isMonitoring ? null : "/api/workspace",
  );
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    savedSidebarPreference,
  );
  const pendingScroll = useRef<{ x: number; y: number } | null>(null);
  const sidebarWidth = sidebarCollapsed ? 56 : 164;

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_PREFERENCE, String(sidebarCollapsed));
    } catch {
      // Navigation remains usable when browser storage is unavailable.
    }
  }, [sidebarCollapsed]);

  useLayoutEffect(() => {
    if (pendingScroll.current) {
      const position = pendingScroll.current;
      pendingScroll.current = null;
      window.scrollTo(position.x, position.y);
    }
  }, [sidebarCollapsed]);

  const toggleSidebar = () => {
    pendingScroll.current = { x: window.scrollX, y: window.scrollY };
    setSidebarCollapsed((value) => !value);
  };
  const isSpecificationWorkspace =
    location.pathname.startsWith("/specifications");
  const active =
    navigation.find((item) =>
      item.path === "/specifications/library"
        ? isSpecificationWorkspace
        : item.path === "/reports"
          ? location.pathname.startsWith("/reports")
          : location.pathname === item.path,
    )?.label ??
    (isMonitoring
      ? "Monitoring"
      : location.pathname === "/developer"
        ? "Developer Tools"
        : "Lab capability");
  const sidebar = (compact = false, mobile = false) => (
    <Stack sx={{ minHeight: "100%", px: mobile ? 2 : 1, py: 2 }}>
      <Stack
        direction="row"
        gap={1}
        alignItems="center"
        sx={{
          px: compact ? 0 : 1,
          mb: 2.5,
          justifyContent: compact ? "center" : undefined,
        }}
      >
        <Tooltip
          title={compact ? "SciOne lab workspace" : ""}
          placement="right"
        >
          <Box
            sx={{
              bgcolor: "primary.main",
              color: "#fff",
              width: 35,
              height: 39,
              flexShrink: 0,
              borderRadius: "10px 10px 10px 3px",
              display: "grid",
              placeItems: "center",
            }}
          >
            <ScienceOutlined fontSize="small" />
          </Box>
        </Tooltip>
        {!compact && (
          <Box sx={{ flex: 1 }}>
            <Typography
              sx={{
                fontSize: 21,
                fontWeight: 700,
                letterSpacing: "-.055em",
                lineHeight: 1.15,
              }}
            >
              SciOne
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Lab intelligence
            </Typography>
          </Box>
        )}
        {mobile && (
          <IconButton
            aria-label="Close navigation"
            onClick={() => setMobileOpen(false)}
            size="small"
          >
            <CloseRounded fontSize="small" />
          </IconButton>
        )}
      </Stack>
      {!compact && (
        <Typography
          variant="overline"
          color="text.secondary"
          sx={{ px: 1, mb: 0.5 }}
        >
          Workspace
        </Typography>
      )}
      <List disablePadding aria-label="Workspace navigation">
        {navigation.map(({ path, label, icon: Icon }) => (
          <Tooltip
            key={path}
            title={compact ? label : ""}
            placement="right"
            disableInteractive
          >
            <ListItemButton
              component={NavLink}
              to={path}
              aria-label={label}
              onClick={() => setMobileOpen(false)}
              sx={{
                borderRadius: 1,
                mb: 0.5,
                px: compact ? 0 : 1,
                justifyContent: compact ? "center" : undefined,
                minHeight: 44,
                whiteSpace: "nowrap",
                transition: "padding 220ms ease, background-color 160ms ease",
                "@media (prefers-reduced-motion: reduce)": {
                  transition: "none",
                },
                color: "text.secondary",
                ...((path === "/specifications/library" &&
                  isSpecificationWorkspace) ||
                (path === "/reports" &&
                  location.pathname.startsWith("/reports"))
                  ? {
                      bgcolor: "#edf3ff",
                      color: "primary.main",
                      "& .MuiListItemIcon-root": { color: "primary.main" },
                    }
                  : {}),
                "&.active": {
                  bgcolor: "#edf3ff",
                  color: "primary.main",
                  "& .MuiListItemIcon-root": { color: "primary.main" },
                },
              }}
            >
              <ListItemIcon
                sx={{
                  minWidth: compact ? 0 : 29,
                  color: "#7d899a",
                  transition: "min-width 220ms ease",
                  "@media (prefers-reduced-motion: reduce)": {
                    transition: "none",
                  },
                }}
              >
                <Icon sx={{ fontSize: 20 }} />
              </ListItemIcon>
              {!compact && (
                <ListItemText
                  primary={label}
                  primaryTypographyProps={{
                    fontSize: 13,
                    fontWeight: 600,
                    noWrap: true,
                  }}
                />
              )}
            </ListItemButton>
          </Tooltip>
        ))}
      </List>
      <Box sx={{ flex: 1 }} />
      {auth.canDevelop && (
        <List disablePadding aria-label="Administration">
          {[
            {
              path: "/monitoring",
              label: "Monitoring",
              icon: MonitorHeartOutlined,
            },
            { path: "/developer", label: "Developer Tools", icon: CodeRounded },
          ].map(({ path, label, icon: Icon }) => (
            <Tooltip
              key={path}
              title={compact ? label : ""}
              placement="right"
              disableInteractive
            >
              <ListItemButton
                component={NavLink}
                to={path}
                aria-label={label}
                onClick={() => setMobileOpen(false)}
                sx={{
                  borderRadius: 1,
                  minHeight: 42,
                  px: compact ? 0 : 1,
                  justifyContent: compact ? "center" : undefined,
                  color: "text.secondary",
                  "&.active": { bgcolor: "#edf3ff", color: "primary.main" },
                }}
              >
                <ListItemIcon
                  sx={{ minWidth: compact ? 0 : 29, color: "inherit" }}
                >
                  <Icon fontSize="small" />
                </ListItemIcon>
                {!compact && (
                  <ListItemText
                    primary={label}
                    primaryTypographyProps={{ fontSize: 12 }}
                  />
                )}
              </ListItemButton>
            </Tooltip>
          ))}
        </List>
      )}
      <Divider sx={{ my: 2 }} />
      <Tooltip
        title={
          compact
            ? auth.canDevelop
              ? "Platform administrator"
              : auth.session?.user?.lab_name || "Lab workspace"
            : ""
        }
        placement="right"
      >
        <Box sx={{ px: compact ? 0 : 1, overflowWrap: "anywhere" }}>
          <Stack
            direction="row"
            gap={0.75}
            alignItems="center"
            justifyContent={compact ? "center" : undefined}
          >
            <Box
              sx={{
                width: 6,
                height: 6,
                flexShrink: 0,
                bgcolor: "#3f8b6a",
                borderRadius: "50%",
              }}
            />
            {!compact && (
              <Typography variant="caption" fontWeight={600}>
                {auth.canDevelop
                  ? "Platform administrator"
                  : auth.session?.user?.lab_name || "Lab workspace"}
              </Typography>
            )}
          </Stack>
          {!compact &&
            (auth.canDevelop ||
              auth.session?.user?.display_name !==
                auth.session?.user?.lab_name) && (
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: "block", mt: 0.5 }}
              >
                {auth.canDevelop
                  ? `Viewing lab: ${auth.session?.user?.lab_name || "not selected"}`
                  : auth.session?.user?.display_name ||
                    auth.session?.user?.username}
              </Typography>
            )}
        </Box>
      </Tooltip>
    </Stack>
  );

  return (
    <Box
      sx={{
        display: "flex",
        minHeight: "100dvh",
        "--workspace-header-height": {
          xs: isSpecificationWorkspace ? "84px" : "44px",
          sm: "44px",
        },
      }}
    >
      <Box
        component="a"
        href="#main"
        sx={{
          position: "fixed",
          top: -80,
          left: 16,
          p: 1.5,
          bgcolor: "white",
          zIndex: 1600,
          "&:focus": { top: 8 },
        }}
      >
        Skip to content
      </Box>
      <Drawer
        variant="permanent"
        slotProps={{
          paper: { id: "desktop-navigation", "aria-label": "Main navigation" },
        }}
        sx={{
          width: sidebarWidth,
          transition: "width 220ms cubic-bezier(.2,.8,.2,1)",
          "@media (prefers-reduced-motion: reduce)": { transition: "none" },
          flexShrink: 0,
          display: { xs: "none", lg: "block" },
          "& .MuiDrawer-paper": {
            width: sidebarWidth,
            transition: "width 220ms cubic-bezier(.2,.8,.2,1)",
            "@media (prefers-reduced-motion: reduce)": { transition: "none" },
            boxSizing: "border-box",
            overflowX: "hidden",
            borderRightColor: "divider",
          },
        }}
      >
        {sidebar(sidebarCollapsed)}
      </Drawer>
      <Drawer
        variant="temporary"
        open={mobileOpen}
        onClose={() => setMobileOpen(false)}
        sx={{ display: { lg: "none" }, "& .MuiDrawer-paper": { width: 260 } }}
      >
        {sidebar(false, true)}
      </Drawer>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Box
          component="header"
          sx={{
            display: "grid",
            alignItems: "center",
            gridTemplateColumns: {
              xs: "auto minmax(0, 1fr)",
              sm: isSpecificationWorkspace ? "auto 1fr auto" : "1fr auto",
            },
            gridTemplateRows: {
              xs: isSpecificationWorkspace ? "43px 40px" : "1fr",
              sm: "1fr",
            },
            columnGap: { xs: 0.5, md: 2 },
            height: "var(--workspace-header-height)",
            px: { xs: 1, md: 2 },
            borderBottom: "1px solid",
            borderColor: "divider",
            bgcolor: "background.paper",
            position: "sticky",
            top: 0,
            zIndex: 1100,
          }}
        >
          <Stack direction="row" alignItems="center" gap={0.75} minWidth={0}>
            <IconButton
              aria-label="Open navigation"
              onClick={() => setMobileOpen(true)}
              sx={{ display: { lg: "none" } }}
            >
              <MenuRounded />
            </IconButton>
            <Tooltip
              title={
                sidebarCollapsed ? "Expand navigation" : "Collapse navigation"
              }
            >
              <IconButton
                aria-label={
                  sidebarCollapsed ? "Expand navigation" : "Collapse navigation"
                }
                aria-expanded={!sidebarCollapsed}
                aria-controls="desktop-navigation"
                onClick={toggleSidebar}
                sx={{ display: { xs: "none", lg: "inline-flex" } }}
              >
                {sidebarCollapsed ? <MenuRounded /> : <MenuOpenRounded />}
              </IconButton>
            </Tooltip>
            <Typography variant="body2" fontWeight={600} noWrap>
              {active}
            </Typography>
          </Stack>
          {isSpecificationWorkspace && (
            <Tabs
              value={
                location.pathname === "/specifications/library"
                  ? "library"
                  : "review"
              }
              aria-label="Specification workspace"
              sx={{
                gridColumn: { xs: "1 / -1", sm: 2 },
                gridRow: { xs: 2, sm: 1 },
                justifySelf: "start",
                minHeight: 0,
                alignSelf: "stretch",
                "& .MuiTab-root": {
                  minHeight: 40,
                  minWidth: 0,
                  px: 1.5,
                  py: 0.5,
                  fontSize: 13,
                },
                "& .MuiTabs-list": { height: "100%" },
              }}
            >
              <Tab
                label="Library"
                value="library"
                component={Link}
                to={`/specifications/library${location.search}`}
              />
              <Tab
                label="PDF & review"
                value="review"
                component={Link}
                to={`/specifications${location.search}`}
              />
            </Tabs>
          )}
          <Box
            sx={{
              gridRow: 1,
              gridColumn: -2,
              justifySelf: "end",
              minWidth: 0,
              maxWidth: "100%",
            }}
          >
            <SessionControls />
          </Box>
        </Box>
        <Box component="main" id="main" tabIndex={-1} sx={{ outline: "none" }}>
          <InferenceActivityBanner />
          {error && !isMonitoring && (
            <Alert
              severity="error"
              action={
                <Button onClick={refresh} color="inherit">
                  Retry
                </Button>
              }
              sx={{ m: 3 }}
            >
              {error}
            </Alert>
          )}
          {isMonitoring ? (
            <Suspense
              fallback={
                <Box sx={{ p: 4 }}>
                  <CircularProgress size={24} />
                </Box>
              }
            >
              {auth.canDevelop ? (
                <Monitoring />
              ) : (
                <Navigate to="/specifications/library" replace />
              )}
            </Suspense>
          ) : needsLabSelection ? (
            <Stack
              alignItems="center"
              justifyContent="center"
              spacing={1.5}
              sx={{ minHeight: "65vh", p: 4, textAlign: "center" }}
            >
              <ScienceOutlined sx={{ color: "primary.main", fontSize: 42 }} />
              <Typography variant="h5" fontWeight={700}>
                Choose a lab workspace
              </Typography>
              <Typography color="text.secondary" maxWidth={420}>
                Select a lab from the workspace menu above to review its
                specifications and capabilities.
              </Typography>
            </Stack>
          ) : !workspace && !error ? (
            <Stack
              alignItems="center"
              justifyContent="center"
              sx={{ minHeight: "60vh" }}
            >
              <CircularProgress size={28} />
              <Typography color="text.secondary" sx={{ mt: 2 }}>
                Opening your workspace…
              </Typography>
            </Stack>
          ) : (
            workspace && (
              <Suspense
                fallback={
                  <Box sx={{ p: 4 }}>
                    <CircularProgress size={24} />
                  </Box>
                }
              >
                <Routes>
                  <Route
                    path="/"
                    element={<Navigate to="/specifications/library" replace />}
                  />
                  <Route
                    path="/my-lab"
                    element={
                      <MyLab workspace={workspace} onRefresh={refresh} />
                    }
                  />
                  <Route
                    path="/catalog"
                    element={
                      <TestCatalog workspace={workspace} onRefresh={refresh} />
                    }
                  />
                  <Route
                    path="/specifications/library"
                    element={
                      <SpecificationLibrary
                        workspace={workspace}
                        onRefresh={refresh}
                      />
                    }
                  />
                  <Route
                    path="/specifications"
                    element={
                      <Specifications
                        workspace={workspace}
                        onRefresh={refresh}
                      />
                    }
                  />
                  <Route
                    path="/reports"
                    element={
                      <Comparison workspace={workspace} onRefresh={refresh} />
                    }
                  />
                  <Route
                    path="/reports/advanced"
                    element={
                      auth.canDevelop ? (
                        <Reports workspace={workspace} onRefresh={refresh} />
                      ) : (
                        <Navigate to="/reports" replace />
                      )
                    }
                  />
                  <Route
                    path="/developer"
                    element={
                      auth.canDevelop ? (
                        <Developer workspace={workspace} onRefresh={refresh} />
                      ) : (
                        <Navigate to="/specifications/library" replace />
                      )
                    }
                  />
                  <Route
                    path="*"
                    element={
                      <Stack alignItems="center" spacing={2} sx={{ py: 10 }}>
                        <Typography variant="h4">Page not found</Typography>
                        <Button
                          component={Link}
                          to="/my-lab"
                          endIcon={<ArrowForwardRounded />}
                        >
                          Return to lab capability
                        </Button>
                      </Stack>
                    }
                  />
                </Routes>
              </Suspense>
            )
          )}
        </Box>
      </Box>
    </Box>
  );
}
