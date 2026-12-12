"""Can the product even express what the document asks for?

Before asking whether a verdict is right, there is a prior question: does the
product's parameter registry have a parameter for the quantity the customer
wrote down? If it does not, the requirement cannot be compared at all and must
land in "needs information" no matter how good the extraction is. That is a
coverage limit, not an extraction mistake, and the two must not be reported as
one number.

Outcomes per fact in the answer key:

  named          the key's own parameter name resolves in the registry directly
  expressible    the name does not resolve, but the registry has a parameter of
                 the same quantity (by unit dimension and role) that could
                 carry it -- a naming difference, fixable by mapping
  absent         the unit resolves to a known dimension, but the registry has
                 no parameter of that quantity in that role -- a real coverage
                 gap in the product
  unknown_unit   the unit string does not resolve at all. Either the quantity is
                 new to the product (kV/mm, kJ/m², mg/kg) or the key wrote the
                 unit with trailing context ("min unloaded"). Each needs a look;
                 they are NOT counted as coverage gaps.
  qualitative    the fact has no unit (a wording or category requirement). The
                 registry does carry category, set and boolean parameters, but
                 matching those needs meaning rather than a dimension, so these
                 are left out of the quantity counts rather than guessed at.
"""
from __future__ import annotations

import json
from collections import Counter, OrderedDict
from pathlib import Path

from scione.parameters import definitions, resolve_definition
from scione.parameters.units import resolve_unit

from .extraction import load_key

OUTCOMES = ("named", "expressible", "absent", "unknown_unit", "qualitative")

ROLE = {"cond": "condition", "crit": "reporting", "prep": "condition", "rec": "reporting"}


def _dimension(unit: str | None) -> str | None:
    """Resolve a unit to its dimension, retrying on the leading token.

    The answer key writes units with context ("min unloaded", "h cumulative",
    "% of own original value") because a human reads it. The leading token is
    the unit; the rest is the condition it applies to.
    """
    if not unit:
        return None
    for candidate in (unit, unit.split()[0], unit.split()[0].rstrip(".,")):
        resolved = resolve_unit(candidate)
        dim = getattr(resolved, "dimension", None) if resolved else None
        if dim:
            return dim
    return None


def classify(path: str | Path) -> tuple[dict, list[dict]]:
    key = load_key(path)
    defs = list(definitions())
    # What quantities the registry can carry, per role.
    by_role_dimension: dict[tuple[str, str], list[str]] = {}
    for d in defs:
        dim = d.dimension
        if not dim:
            continue
        for role in d.allowed_roles:
            by_role_dimension.setdefault((role, dim), []).append(d.id)

    rows: list[dict] = []
    for spec_id, reqs in key.items():
        for req in reqs:
            for f in req.facts:
                role = ROLE.get(f.kind or "cond", "condition")
                named = resolve_definition(f.parameter) or resolve_definition(
                    f.parameter.replace("_", " "))
                dim = _dimension(f.unit)
                candidates = by_role_dimension.get((role, dim), []) if dim else []
                if named is not None:
                    outcome, note = "named", named.id
                elif candidates:
                    outcome, note = "expressible", ", ".join(candidates[:3])
                elif dim:
                    outcome, note = "absent", (f"registry has no {role} parameter of "
                                               f"dimension {dim}")
                elif f.unit:
                    outcome, note = "unknown_unit", f"unit {f.unit!r} not in the product's units"
                else:
                    outcome, note = "qualitative", "no unit; wording or category requirement"
                rows.append({"spec": spec_id, "req_id": req.ident, "item": req.item,
                             "fact": f.ident, "parameter": f.parameter, "kind": f.kind,
                             "role": role, "unit": f.unit, "dimension": dim,
                             "outcome": outcome, "registry_note": note})

    counts = Counter(r["outcome"] for r in rows)
    total = len(rows)
    per_spec: dict[str, dict] = OrderedDict()
    for spec_id in key:
        srows = [r for r in rows if r["spec"] == spec_id]
        c = Counter(r["outcome"] for r in srows)
        per_spec[spec_id] = {"facts": len(srows),
                             **{k: c.get(k, 0) for k in OUTCOMES},
                             "not_comparable_rate": (
                                 (c.get("absent", 0) + c.get("unknown_unit", 0)) / len(srows)
                                 if srows else None)}
    summary = {
        "facts": total,
        "outcomes": dict(counts),
        "rates": {k: (counts.get(k, 0) / total if total else None) for k in OUTCOMES},
        "per_spec": per_spec,
        "registry": {"parameters": len(defs)},
        "reading": ("'absent' and 'unknown_unit' facts cannot be compared by the product "
                    "today, whatever the extraction does. 'expressible' is a naming "
                    "difference between the answer key and the registry, not a product "
                    "error. 'qualitative' facts are not judged here."),
    }
    return summary, rows
