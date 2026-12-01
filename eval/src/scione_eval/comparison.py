"""Score the comparison step: does the system's verdict match the human verdict?

The product's operating comparison (scione.reports.capability.assess_capability)
is offline and model-free, so this runs it directly against a frozen lab record
and reports, per requirement:

  verdict          supported / gap / unknown          (the system's answer)
  expected         the human's answer, from the verdict key
  agreement        verdict == expected
  error direction  false_supported  (said yes, really a gap)  -- the dangerous one
                   false_gap        (said gap, really supported) -- noise
                   abstained        (said unknown, a human must look)

Key-free measures, which need no verdict key and so run on every spec:
  review_burden    share of checks a human is asked to look at (unknown or gap)
  silent_rate      share of checks asserted supported (nobody is asked to look)
A flagged item is only useful if the flag is right, so flag precision is
reported once the verdict key says which flags were deserved.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from decimal import Decimal
from pathlib import Path
from typing import Any

VERDICTS = ("covered", "gap", "needs_information", "excluded")


@dataclass
class FrozenLab:
    """A lab record pinned by hash, so a result can be tied to the input."""

    policy_id: str
    sha256: str
    capabilities: dict[str, Any]              # capability id -> raw record
    by_method: dict[str, str]                 # bank method id -> capability id

    @classmethod
    def load(cls, path: str | Path) -> "FrozenLab":
        raw = Path(path).read_bytes()
        data = json.loads(raw)
        caps = {c["id"]: c for c in data["lab"]["capabilities"]}
        by_method = {m: c["id"] for c in caps.values() for m in c["method_ids"]}
        return cls(data.get("policy_id", "?"), hashlib.sha256(raw).hexdigest(), caps, by_method)

    def for_method(self, bank_record_id: str) -> dict | None:
        cid = self.by_method.get("bank_" + bank_record_id.lower().replace("-", "_"))
        return self.capabilities.get(cid) if cid else None


# ------------------------------------------------------------------ verdict key


@dataclass
class VerdictKey:
    """The human decision per requirement, with the reason that decided it."""

    rows: dict[str, dict] = field(default_factory=dict)

    @classmethod
    def load(cls, path: str | Path | None) -> "VerdictKey":
        if path is None:
            return cls({})
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        return cls({r["req_id"]: r for r in data["verdicts"]})

    def expected(self, req_id: str) -> str | None:
        row = self.rows.get(req_id)
        if not row or not row.get("reviewed"):
            return None          # unreviewed rows are never scored as agreement
        return row.get("verdict")


# ------------------------------------------------------------------ scoring


def direction(system: str, expected: str | None) -> str | None:
    if expected is None:
        return None
    if system == expected:
        return "agree"
    if system == "needs_information":
        return "abstained"
    if system == "covered" and expected == "gap":
        return "false_supported"
    if system == "gap" and expected == "covered":
        return "false_gap"
    return "disagree_other"


def _key_id(row: dict) -> str:
    """The answer key's id for this row.

    Driven from the key the two are the same. End-to-end the row is a
    requirement the system reported, carrying its own generated id, and the
    verdict key knows nothing about that id: the key requirement it aligned to
    is in `key_req_id`. Looking up the wrong one silently scores nothing, which
    is what it did -- 1 of 28 rows, and that one only because it was a
    requirement the system never reported.
    """
    return row.get("key_req_id") or row["req_id"]


def score_rows(rows: list[dict], key: VerdictKey) -> dict:
    """rows: one per requirement, each with req_id, verdict, checks."""
    scored = [r for r in rows if key.expected(_key_id(r)) is not None]
    agree = sum(r["direction"] == "agree" for r in scored)
    counts = {d: sum(r["direction"] == d for r in scored)
              for d in ("agree", "abstained", "false_supported", "false_gap", "disagree_other")}

    checks = [c for r in rows for c in r["checks"]]
    flagged = [c for c in checks if c["status"] in {"gap", "unknown"}]
    asserted = [c for c in checks if c["status"] == "supported"]
    # A flag is only useful if it was deserved. That needs the verdict key, so
    # it is reported for reviewed rows only.
    reviewed_ids = {_key_id(r) for r in scored}
    reviewed_checks = [c for r in rows if _key_id(r) in reviewed_ids for c in r["checks"]]

    return {
        "requirements_seen": len(rows),
        "requirements_scored": len(scored),
        "requirements_unreviewed": len(rows) - len(scored),
        "agreement": {"right": agree, "of": len(scored),
                      "rate": (agree / len(scored)) if scored else None},
        "error_directions": counts,
        # not_reported is only produced end-to-end, but it belongs in the mix:
        # without it the verdicts do not add up to the requirements seen, and a
        # requirement the system never reported would vanish from the report
        # about the system.
        "verdict_mix": {v: sum(r["verdict"] == v for r in rows)
                        for v in (*VERDICTS, "not_reported")},
        "review_burden": {
            "checks": len(checks),
            "flagged_for_a_human": len(flagged),
            "rate": (len(flagged) / len(checks)) if checks else None,
            "asserted_without_review": len(asserted),
        },
        "flag_accuracy": {
            "checks_on_reviewed_rows": len(reviewed_checks),
            "flagged": sum(c["status"] in {"gap", "unknown"} for c in reviewed_checks),
            "note": ("Whether each flag was deserved needs a per-check human decision, "
                     "which the verdict key does not yet carry."),
        },
        "note": ("Agreement covers reviewed rows only. Review burden and the verdict mix "
                 "need no key and cover every row."),
    }
