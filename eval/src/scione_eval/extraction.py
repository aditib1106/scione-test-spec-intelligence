"""Score the extraction step against the hand-written answer key.

Inputs
  key         answer_key_extraction_v2.json (list of specs -> requirements -> facts)
  predictions one system extraction per spec (CustomerExtraction JSON, see
              adapt_system_extraction) or an already-flat record list.

Everything here is deterministic. No model is called. A fact the rules cannot
settle is reported as such, not guessed (that is what the later judge is for).

Per requirement:  found / missing / added; method right or wrong.
Per fact:         found / missing / added; value, unit, operator, page right or wrong.
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

from .alignment import align
from .comparators import content_tokens, normalize_text
from .metrics import SetMetrics, wilson_interval
from .units import canonical_unit, to_base

# ---------------------------------------------------------------- records


@dataclass
class Fact:
    parameter: str
    kind: str | None
    operator: str
    value: Any  # number, list of numbers (range / one_of) or text
    unit: str | None
    page: int | None
    ident: str = ""
    #: How the SYSTEM identified this fact, when the fact came from a real
    #: extraction: the registry parameter it chose, the stage it put it in,
    #: and whether it managed to resolve it at all. None on answer-key facts,
    #: whose parameter names are the key's own wording and have to be mapped.
    #: Re-deriving these for a system fact would throw away the system's work
    #: and mark every claim unresolved.
    registry_parameter: str | None = None
    stage: str | None = None
    state: str | None = None
    #: The sentence on the cited page that states this fact, where the key
    #: carries one. The product refuses to compare a claim it cannot find in
    #: the page text, so a fact without a quote cannot be matched at all.
    quote: str | None = None


@dataclass
class Req:
    ident: str
    item: str
    methods: list[str]  # accepted method codes (key) or stated codes (system)
    facts: list[Fact] = field(default_factory=list)
    pages: list[int] = field(default_factory=list)
    #: The requirement's own evidence quotes, as the system reported them
    #: (`{"page": int, "quote": str}`). Empty for answer-key requirements,
    #: whose evidence is rebuilt from each fact's reviewed quote instead. The
    #: product grounds every claim against this text, so an end-to-end run has
    #: to carry the system's evidence rather than the key's.
    evidence: list[dict] = field(default_factory=list)


# ---------------------------------------------------------------- loading


def _split_unit(raw: str | None) -> str | None:
    """'°C (±2)' -> '°C'.  Tolerances and trailing context are not the unit."""
    if not raw:
        return None
    head = re.split(r"\s*\(|\s+at\s+", raw, maxsplit=1)[0].strip()
    return head or None


def _methods(text: str | None) -> list[str]:
    if not text:
        return []
    return [m.strip() for m in re.split(r"\s+OR\s+|;", text) if m.strip()]


def load_key(path: str | Path) -> dict[str, list[Req]]:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    out: dict[str, list[Req]] = {}
    for spec in data["specs"]:
        reqs = []
        for r in spec["requirements"]:
            facts = [
                Fact(
                    parameter=f["parameter"],
                    kind=f.get("kind"),
                    operator=f["operator"],
                    value=f["value"],
                    unit=_split_unit(f.get("unit")),
                    page=f.get("page"),
                    ident=f["fact_id"],
                    quote=f.get("quote"),
                )
                for f in r["facts"]
            ]
            reqs.append(Req(r["req_id"], r["test_item"], _methods(r.get("requested_method")),
                            facts, r.get("pages", [])))
        out[spec["spec_id"]] = reqs
    return out


_KIND = {"condition": "cond", "criterion": "crit", "reporting": "rec",
         "scope": "cond", "instruction": "cond"}


def _num(x: Any) -> Any:
    try:
        d = Decimal(str(x))
        return float(d)
    except (InvalidOperation, ValueError):
        return x


def adapt_system_extraction(doc: dict) -> list[Req]:
    """CustomerExtraction (scione.specifications.models) -> flat Req list."""
    reqs = []
    for r in doc["requirements"]:
        methods = []
        for m in r.get("requested_methods", []):
            code = m["code"]
            rev = m.get("revision")
            methods.append(f"{code} {rev}".strip() if rev else code)
        facts = []
        for c in r.get("atomic_claims", []):
            op = c["operator"]
            if op == "range":
                lo, hi = c.get("minimum"), c.get("maximum")
                if lo is not None and hi is not None:
                    op, val = "between", [_num(lo), _num(hi)]
                elif lo is not None:
                    op, val = ">=", _num(lo)
                else:
                    op, val = "<=", _num(hi)
            elif op == "one_of":
                val = [_num(v) for v in c.get("values", [])]
            elif op in {"text", "required"}:
                op, val = "text", c.get("text_value") or c.get("raw_text")
            else:
                val = _num(c.get("value"))
            pages = c.get("source_pages") or []
            facts.append(Fact(
                parameter=c.get("parameter_id") or c.get("label") or "",
                kind=_KIND.get(c.get("kind", ""), None),
                operator=op, value=val, unit=_split_unit(c.get("unit")),
                page=pages[0] if pages else None, ident=c["id"],
                # The sentence the system says it read this claim from. The
                # product's grounding gate looks for exactly this text inside
                # the requirement's evidence, so an end-to-end run needs it.
                quote=c.get("raw_text"),
                registry_parameter=c.get("parameter_id"),
                stage=c.get("stage"),
                state=c.get("normalization_state") or "unresolved",
            ))
        evidence = [{"page": e["page"], "quote": e.get("quote", "")}
                    for e in r.get("evidence", []) if e.get("quote")]
        pages = sorted({e["page"] for e in r.get("evidence", [])})
        reqs.append(Req(r["id"], r["original_test_name"], methods, facts, pages,
                        evidence=evidence))
    return reqs


def load_predictions(path: str | Path) -> dict[str, list[Req]]:
    """Directory or file. Each spec file is named/identified by its spec id
    (CSP-EN-30x) either in its filename or in document.identifier.

    run_extraction.py writes sidecar files next to each prediction: a
    `<SPEC>.run.json` recording the provider and model, and a
    `<SPEC>.failure.json` when a document could not be extracted. Neither holds
    requirements, so both are skipped rather than read as predictions.
    """
    p = Path(path)
    if p.is_dir():
        files = sorted(f for f in p.glob("*.json")
                       if not any(f.name.endswith(f".{kind}.json")
                                  for kind in SIDECARS))
    else:
        files = [p]
    if p.is_dir() and not files:
        raise ValueError(
            f"No extraction files in {p}. Every document failed to extract, so "
            "there is nothing to score; the reason for each is in its "
            "<SPEC>.failure.json."
        )
    out: dict[str, list[Req]] = {}
    for f in files:
        doc = json.loads(f.read_text(encoding="utf-8"))
        if not isinstance(doc, dict) or not isinstance(doc.get("requirements"), list):
            raise ValueError(
                f"{f.name} is not an extraction: it has no list of requirements. "
                "Expected one CustomerExtraction JSON per spec."
            )
        m = re.search(r"CSP-EN-\d{3}", f.name) or re.search(
            r"CSP-EN-\d{3}", str((doc.get("document") or {}).get("identifier") or ""))
        if not m:
            raise ValueError(f"Cannot tell which spec {f.name} is. Put the spec id in the filename.")
        out[m.group(0)] = adapt_system_extraction(doc)
    return out


# ---------------------------------------------------------------- comparison


def _code(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", s.casefold())


def method_ok(pred: list[str], accepted: list[str]) -> bool:
    """Right if any stated method equals any accepted one. The year/revision is
    compared only when both sides give one."""
    def split(m: str) -> tuple[str, str]:
        mm = re.match(r"(.*?)[\s:,-]*((?:19|20)\d\d)$", m.strip())
        return (_code(mm.group(1)), mm.group(2)) if mm else (_code(m), "")
    keys = [split(a) for a in accepted]
    for p in pred:
        pc, py = split(p)
        for ac, ay in keys:
            if pc == ac and (not py or not ay or py == ay):
                return True
    return False


def _unit_ok(pu: str | None, eu: str | None) -> bool:
    if not eu and not pu:
        return True
    if bool(eu) != bool(pu):
        return False
    a, b = canonical_unit(pu), canonical_unit(eu)
    if a and b:
        return a.dimension == b.dimension  # 2 h vs 120 min: value check converts
    return normalize_text(pu) == normalize_text(eu)


def _values(op: str, v: Any, unit: str | None) -> list[float] | str:
    u = canonical_unit(unit)
    def conv(x: Any) -> Any:
        try:
            d = Decimal(str(x))
        except InvalidOperation:
            return x
        return float(to_base(d, u)) if u else float(d)
    if isinstance(v, list):
        return sorted(conv(x) for x in v)
    if isinstance(v, (int, float)) or re.fullmatch(r"-?\d+(\.\d+)?", str(v)):
        return [conv(v)]
    return normalize_text(str(v))


def _value_ok(p: Fact, e: Fact) -> bool:
    pv, ev = _values(p.operator, p.value, p.unit), _values(e.operator, e.value, e.unit)
    if isinstance(ev, str) or isinstance(pv, str):
        a, b = content_tokens(str(pv)), content_tokens(str(ev))
        return bool(a and b) and len(a & b) / len(a | b) >= 0.6
    if len(pv) != len(ev):
        return False
    return all(abs(x - y) <= 1e-3 * max(1.0, abs(y)) for x, y in zip(pv, ev))


def _fact_similarity(p: Fact, e: Fact) -> float:
    """Used only to PAIR facts. Right/wrong is decided afterwards, field by field,
    so a pair with a wrong value is still counted as found-but-wrong."""
    name = len(content_tokens(p.parameter.replace("_", " ")) & content_tokens(e.parameter.replace("_", " ")))
    union = len(content_tokens(p.parameter.replace("_", " ")) | content_tokens(e.parameter.replace("_", " "))) or 1
    s = 0.45 * (name / union)
    if _value_ok(p, e):
        s += 0.4
    if _unit_ok(p.unit, e.unit):
        s += 0.1
    if p.kind == e.kind:
        s += 0.05
    return s


def _req_similarity(p: Req, e: Req) -> float:
    a, b = content_tokens(p.item), content_tokens(e.item)
    name = len(a & b) / len(a | b) if a | b else 0.0
    return max(name, 0.6 if method_ok(p.methods, e.methods) and (a & b) else 0.0) if name else 0.0


# ---------------------------------------------------------------- scoring


FIELDS = ("value", "unit", "operator", "page")

#: Sidecar files `run_extraction.py` writes beside a prediction. They describe
#: the run, not the requirements, and are never read as predictions.
SIDECARS = ("run", "failure")


@dataclass
class SpecResult:
    spec_id: str
    req_rows: list[dict]
    fact_rows: list[dict]


def _cited_page(req: Req) -> int | None:
    """The page this requirement points at: the one most of its facts cite.

    The judge's page check opens this page and looks for the requirement, so a
    requirement whose facts cite no page at all is not checkable and returns
    None rather than a guess.
    """
    pages = [f.page for f in req.facts if f.page is not None]
    if not pages:
        return None
    return max(sorted(set(pages)), key=pages.count)


def score_spec(spec_id: str, pred: list[Req], key: list[Req]) -> SpecResult:
    req_rows, fact_rows = [], []
    ra = align(pred, key, _req_similarity, minimum=0.4)
    for p, e, sim in ra.pairs:
        req_rows.append({"spec": spec_id, "req": e.ident, "status": "found", "item": e.item,
                         "method_ok": method_ok(p.methods, e.methods), "pred_id": p.ident,
                         "pred_methods": "; ".join(p.methods), "key_methods": "; ".join(e.methods),
                         "pred_page": _cited_page(p)})
        fa = align(p.facts, e.facts, _fact_similarity, minimum=0.45)
        for pf, ef, _ in fa.pairs:
            row = {"spec": spec_id, "req": e.ident, "fact": ef.ident, "kind": ef.kind,
                   "parameter": ef.parameter, "status": "found",
                   "value_ok": _value_ok(pf, ef), "unit_ok": _unit_ok(pf.unit, ef.unit),
                   "operator_ok": pf.operator == ef.operator,
                   "page_ok": (pf.page == ef.page) if ef.page is not None else None,
                   "pred_value": json.dumps(pf.value), "key_value": json.dumps(ef.value),
                   "pred_unit": pf.unit, "key_unit": ef.unit,
                   "pred_parameter": pf.parameter}
            fact_rows.append(row)
        for ef in fa.unmatched_expected:
            fact_rows.append({"spec": spec_id, "req": e.ident, "fact": ef.ident, "kind": ef.kind,
                              "parameter": ef.parameter, "status": "missing",
                              "key_value": json.dumps(ef.value), "key_unit": ef.unit})
        for pf in fa.unmatched_predicted:
            # `parameter` is always the key's name and `pred_parameter` always the
            # system's, whatever the status, so either column can be grouped on
            # across a whole file. An added fact has no key name, and a missing
            # one no predicted name.
            fact_rows.append({"spec": spec_id, "req": e.ident, "fact": pf.ident, "kind": pf.kind,
                              "parameter": "", "status": "added",
                              "pred_value": json.dumps(pf.value), "pred_unit": pf.unit,
                              "pred_parameter": pf.parameter})
    for e in ra.unmatched_expected:
        req_rows.append({"spec": spec_id, "req": e.ident, "status": "missing", "item": e.item,
                         "key_methods": "; ".join(e.methods)})
        for ef in e.facts:
            fact_rows.append({"spec": spec_id, "req": e.ident, "fact": ef.ident, "kind": ef.kind,
                              "parameter": ef.parameter, "status": "missing",
                              "key_value": json.dumps(ef.value), "key_unit": ef.unit,
                              "note": "requirement not found"})
    for p in ra.unmatched_predicted:
        req_rows.append({"spec": spec_id, "req": p.ident, "status": "added", "item": p.item,
                         "pred_methods": "; ".join(p.methods),
                         "pred_page": _cited_page(p)})
        for pf in p.facts:
            fact_rows.append({"spec": spec_id, "req": p.ident, "fact": pf.ident, "kind": pf.kind,
                              "parameter": "", "status": "added",
                              "pred_value": json.dumps(pf.value), "pred_unit": pf.unit,
                              "pred_parameter": pf.parameter,
                              "note": "requirement added"})
    return SpecResult(spec_id, req_rows, fact_rows)


def _rate(ok: int, n: int) -> dict:
    ci = wilson_interval(ok, n)
    return {"right": ok, "of": n, "rate": (ok / n) if n else None,
            "ci95": list(ci) if ci else None}


def summarise(results: list[SpecResult]) -> dict:
    reqs = [r for res in results for r in res.req_rows]
    facts = [f for res in results for f in res.fact_rows]
    rq = SetMetrics(sum(r["status"] == "found" for r in reqs),
                    sum(r["status"] == "added" for r in reqs),
                    sum(r["status"] == "missing" for r in reqs))
    ft = SetMetrics(sum(f["status"] == "found" for f in facts),
                    sum(f["status"] == "added" for f in facts),
                    sum(f["status"] == "missing" for f in facts))
    found_req = [r for r in reqs if r["status"] == "found"]
    found = [f for f in facts if f["status"] == "found"]
    key_facts = [f for f in facts if f["status"] in {"found", "missing"}]

    def by(kind: str | None) -> dict:
        ks = [f for f in key_facts if kind is None or f["kind"] == kind]
        fnd = [f for f in ks if f["status"] == "found"]
        right = [f for f in fnd if f["value_ok"] and f["unit_ok"] and f["operator_ok"]]
        return {"in_key": len(ks), "found": _rate(len(fnd), len(ks)),
                "found_and_right": _rate(len(right), len(ks))}

    return {
        "requirements": {**rq.as_dict(),
                         "method_right_of_found": _rate(sum(bool(r["method_ok"]) for r in found_req), len(found_req))},
        "facts": {**ft.as_dict(),
                  "value_right_of_found": _rate(sum(f["value_ok"] for f in found), len(found)),
                  "unit_right_of_found": _rate(sum(f["unit_ok"] for f in found), len(found)),
                  "operator_right_of_found": _rate(sum(f["operator_ok"] for f in found), len(found)),
                  "page_right_of_found": _rate(
                      sum(bool(f["page_ok"]) for f in found if f["page_ok"] is not None),
                      sum(f["page_ok"] is not None for f in found))},
        "by_kind": {k: by(k) for k in ("cond", "crit", "prep", "rec")},
        "overall_fact_correct": by(None),
        "specs_scored": [r.spec_id for r in results],
    }


def score_all(key: dict[str, list[Req]], preds: dict[str, list[Req]]) -> tuple[dict, list[SpecResult]]:
    results = []
    for spec_id, kreqs in key.items():
        if spec_id not in preds:
            continue  # unscored specs are listed, not silently counted as zero
        results.append(score_spec(spec_id, preds[spec_id], kreqs))
    summary = summarise(results)
    summary["specs_without_prediction"] = [s for s in key if s not in preds]
    return summary, results
