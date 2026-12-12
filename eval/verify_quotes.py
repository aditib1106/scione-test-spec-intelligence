"""Check the quotes the other way round, to catch the finder's own mistakes.

find_quotes.py searched the page for each fact. That direction can pick a
sentence that merely contains the number. This reads each quote on its own and
asks what it actually states:

  * pull every quantity out of the quote's text;
  * is the fact's value among them, carrying the fact's unit?
  * does the quote contain another quantity in the SAME unit with a different
    value?  Then the quote is ambiguous evidence for this fact and a human has
    to say which one is meant.
  * for a limit fact, does a limit word sit near the value?  For a condition
    fact, is the value free of limit words?

Nothing here reads the page, so it cannot repeat the search's errors. It
reports; it changes nothing.
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

EVAL_DIR = Path(__file__).resolve().parent

_UNIT = (r"%\s*RH|%|°\s*C|°|µm|μm|mm|cm|kV/mm|kJ/m²|"
         r"mg/kg|µg/L|μg/L|MPa|NTU|MΩ|HV|GU|J\b|N\b|h\b|hours?|hrs?|"
         r"min\b|minutes?|s\b|seconds?|days?|cycles?|ΔE\*ab")

#: A number and the unit it carries, as specifications actually write it:
#: a tolerance may sit between them ("140 ± 3 °C"), so may a describing word
#: ("720 cumulative hours"), and the unit may be hyphenated onto the number
#: ("30-minute recovery").
QUANTITY = re.compile(
    r"(?P<num>[-−–]?\d+(?:[.,]\d+)?)"
    r"(?:\s*[±+]/?-?\s*\d+(?:[.,]\d+)?)?"          # ± tolerance
    r"[\s-]*"
    rf"(?:(?:(?!(?:{_UNIT}))[a-z-]+[\s-]+){{0,2}})?"       # words, but never the unit
    rf"(?P<unit>{_UNIT})?",
    re.IGNORECASE,
)

#: The reverse order, as acceptance tables write it: "ΔE*ab <=1.0", "pH 6.5".
UNIT_FIRST = re.compile(
    rf"(?P<unit>{_UNIT})\s*(?:<=|>=|≤|≥|<|>|of|at)?\s*"
    r"(?P<num>[-−–]?\d+(?:[.,]\d+)?)",
    re.IGNORECASE,
)
WORD_NUMBERS = {
    "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6,
    "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12,
    "fifteen": 15, "twenty": 20, "thirty": 30, "forty-eight": 48, "fifty": 50,
    "sixty": 60, "ninety": 90, "first": 1, "second": 2, "third": 3,
    "fourth": 4, "fifth": 5, "sixth": 6, "seventh": 7, "eighth": 8,
    "ninth": 9, "tenth": 10,
}
LIMIT_NEAR = re.compile(
    r"(<=|>=|≤|≥|must not exceed|not exceed|no more than|at least|"
    r"at most|maximum|minimum|acceptable|acceptance|limit|threshold|"
    r"retain at least|only class)", re.IGNORECASE)

#: Units that mean the same quantity, so a match across them is still a match.
SAME = [
    {"h", "hour", "hours", "hr", "hrs"},
    {"min", "minute", "minutes"},
    {"s", "sec", "second", "seconds"},
    {"day", "days"},
    {"°c", "° c"},
    {"µm", "μm"},
    {"cycle", "cycles"},
    {"µg/l", "μg/l"},
]
#: Conversions used only to recognise the same physical amount written in a
#: different unit ("2 h" in the key, "120 min" in the document).
TO_SECONDS = {"s": 1, "sec": 1, "second": 1, "seconds": 1, "min": 60,
              "minute": 60, "minutes": 60, "h": 3600, "hour": 3600,
              "hours": 3600, "hr": 3600, "hrs": 3600, "day": 86400,
              "days": 86400}


def unit_key(unit: str | None) -> str | None:
    if not unit:
        return None
    key = re.sub(r"\s+", "", unit.strip().lower())
    for group in SAME:
        if key in {re.sub(r"\s+", "", g) for g in group}:
            return sorted(group)[0]
    return key


def _number(raw: str) -> float | None:
    raw = raw.replace("\u2212", "-").replace("\u2013", "-")
    raw = raw.replace(",", "") if raw.count(",") and "." not in raw else raw
    try:
        return float(raw.replace(",", "."))
    except ValueError:
        return None


def quantities(text: str) -> list[tuple[float, str | None]]:
    out: list[tuple[float, str | None]] = []
    for match in UNIT_FIRST.finditer(text):
        value = _number(match.group("num"))
        if value is not None:
            out.append((value, unit_key(match.group("unit"))))
    for match in QUANTITY.finditer(text):
        raw = match.group("num").replace("−", "-").replace("–", "-")
        raw = raw.replace(",", "") if raw.count(",") and "." not in raw else raw
        try:
            value = float(raw.replace(",", "."))
        except ValueError:
            continue
        out.append((value, unit_key(match.group("unit"))))
    for word, value in WORD_NUMBERS.items():
        if re.search(r"\b" + word + r"\b", text, re.IGNORECASE):
            # A spelled-out number carries the unit of the words after it.
            # The unit may be a word or two after the spelled-out number
            # ("three notch-bearing impact bars", "five marked locations").
            after = re.search(r"\b" + word + r"\b((?:[\s-]+[\w/\u00b5\u03bc\u00b0%]+){0,3})",
                              text, re.IGNORECASE)
            if after:
                for token in re.split(r"[\s-]+", after.group(1).strip()):
                    out.append((float(value), unit_key(token)))
            out.append((float(value), None))
    return out


def head_unit(unit: str | None) -> str | None:
    if not unit:
        return None
    return unit_key(re.split(r"\s*\(", unit, maxsplit=1)[0].strip().split()[0])


def same_amount(a: float, au: str | None, b: float, bu: str | None) -> bool:
    if au == bu:
        return abs(a - b) < 1e-6
    if au in TO_SECONDS and bu in TO_SECONDS:
        return abs(a * TO_SECONDS[au] - b * TO_SECONDS[bu]) < 1e-6
    return False


def main() -> int:
    parser = argparse.ArgumentParser(description="Check numeric claims in a source quotation file.")
    parser.add_argument("--quotes", type=Path, required=True, help="JSON generated by find_quotes.py")
    parser.add_argument("--key", type=Path, default=EVAL_DIR / "answer_key_extraction_v3.json")
    parser.add_argument("--out", type=Path, required=True, help="Destination JSON file")
    args = parser.parse_args()
    data = json.loads(args.quotes.read_text(encoding="utf-8"))
    key = json.loads(args.key.read_text(encoding="utf-8"))
    facts = {f["fact_id"]: f for s in key["specs"] for r in s["requirements"]
             for f in r["facts"]}

    confirmed, not_found, ambiguous, kind_wrong, skipped = [], [], [], [], []

    for fact_id, row in data["quotes"].items():
        fact = facts[fact_id]
        quote, value, unit = row["quote"], fact["value"], head_unit(fact.get("unit"))
        if not isinstance(value, (int, float)) or isinstance(value, bool):
            skipped.append(fact_id)          # wording or multi-value fact
            continue

        found = quantities(quote)
        hit = [q for q in found if same_amount(float(value), unit, q[0], q[1])]
        if not hit and unit is None:
            hit = [q for q in found if abs(q[0] - float(value)) < 1e-6]
        if not hit:
            not_found.append((fact_id, fact, quote, found))
            continue

        rivals = [q for q in found
                  if q[1] == unit and abs(q[0] - float(value)) > 1e-6
                  and unit is not None]
        if rivals:
            ambiguous.append((fact_id, fact, quote, rivals))
            continue

        # Is the number sitting next to limit wording, and should it be?
        window = ""
        for match in re.finditer(re.escape(str(abs(int(value))
                                              if float(value) == int(value)
                                              else value)), quote):
            window = quote[max(0, match.start() - 45):match.end() + 25]
            break
        near_limit = bool(LIMIT_NEAR.search(window or quote))
        wants_limit = fact["kind"] == "crit" or fact["operator"] in {
            "<=", ">=", "<", ">", "between"}
        if near_limit != wants_limit:
            kind_wrong.append((fact_id, fact, quote, near_limit, wants_limit))
            continue
        confirmed.append(fact_id)

    print(f"numeric quotes checked: "
          f"{len(confirmed) + len(not_found) + len(ambiguous) + len(kind_wrong)}")
    print(f"  confirmed independently          {len(confirmed)}")
    print(f"  value not stated in the quote    {len(not_found)}")
    print(f"  quote holds a rival same-unit value {len(ambiguous)}")
    print(f"  limit wording disagrees with kind   {len(kind_wrong)}")
    print(f"  wording / multi-value, not checked  {len(skipped)}")

    for title, rows in (("VALUE NOT IN THE QUOTE", not_found),
                        ("AMBIGUOUS - another value in the same unit", ambiguous),
                        ("LIMIT WORDING DISAGREES WITH THE FACT KIND", kind_wrong)):
        if not rows:
            continue
        print(f"\n--- {title} ({len(rows)}) ---")
        for row in rows:
            fact_id, fact = row[0], row[1]
            print(f"  {fact_id} {fact['parameter']} = {fact['value']} "
                  f"{fact.get('unit') or ''} ({fact['kind']})")
            print(f"      {row[2][:150]}")
            if title.startswith("AMBIGUOUS"):
                print(f"      rival values in the quote: {row[3]}")

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps({
        "confirmed": confirmed,
        "value_not_in_quote": [r[0] for r in not_found],
        "ambiguous": [r[0] for r in ambiguous],
        "kind_disagrees": [r[0] for r in kind_wrong],
        "not_checked": skipped,
    }, indent=1), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
