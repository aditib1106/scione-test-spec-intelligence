import { useMemo, useState } from "react";
import { Button } from "@mui/material";
import ScienceOutlinedIcon from "@mui/icons-material/ScienceOutlined";
import { Link } from "react-router-dom";
import { request } from "../api";
import {
  capabilityDraft,
  type ReportCapabilityDraft,
} from "../capabilityDraft";
import type { ComparisonRequirement } from "../comparisonTypes";
import type { PageProps } from "../types";
import CapabilityEditor from "../pages/CapabilityEditor";

interface Props extends PageProps {
  requirement: ComparisonRequirement;
  reportLabVersion: number;
  onSaved: () => void;
}

export default function ReportCapabilityAction({
  workspace,
  requirement,
  reportLabVersion,
  onRefresh,
  onSaved,
}: Props) {
  const [draft, setDraft] = useState<ReportCapabilityDraft | null>(null);
  const [saved, setSaved] = useState(false);
  const proposal = useMemo(
    () => capabilityDraft(requirement, workspace.catalog),
    [requirement, workspace.catalog],
  );
  const existing =
    proposal.testId && proposal.methodIds.length === 1
      ? workspace.lab.capabilities.filter(
          (entry) =>
            entry.canonical_test_id === proposal.testId &&
            entry.method_ids.includes(proposal.methodIds[0]),
        )
      : [];
  if (!draft && existing.length === 1) {
    return (
      <Button
        size="small"
        component={Link}
        to={`/my-lab?${new URLSearchParams({ capability: existing[0].id })}`}
        startIcon={<ScienceOutlinedIcon />}
      >
        Review existing capability
      </Button>
    );
  }
  if (
    !draft &&
    (saved || existing.length > 1 || workspace.lab.version !== reportLabVersion)
  )
    return (
      <Button
        size="small"
        component={Link}
        to="/my-lab"
        startIcon={<ScienceOutlinedIcon />}
      >
        View lab capabilities
      </Button>
    );

  return (
    <>
      <Button
        size="small"
        aria-haspopup="dialog"
        startIcon={<ScienceOutlinedIcon />}
        onClick={() => setDraft(proposal)}
      >
        Add a lab capability
      </Button>
      {draft && (
        <CapabilityEditor
          open
          catalog={workspace.catalog}
          reportDraft={draft}
          onClose={() => setDraft(null)}
          onReload={() => {
            setDraft(null);
            onRefresh();
          }}
          onSave={async (submission) => {
            await request("/api/lab/capabilities", {
              method: "POST",
              body: JSON.stringify({
                version: reportLabVersion,
                ...submission,
              }),
            });
            setDraft(null);
            setSaved(true);
            onRefresh();
            onSaved();
          }}
        />
      )}
    </>
  );
}
