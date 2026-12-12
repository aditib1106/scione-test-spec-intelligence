"""Find, for each answer-key fact, the sentence on its cited page that states it.

Rules this follows, because a wrong quote is worse than a missing one:

  * The quote must be a verbatim substring of the cited page's text. Nothing is
    paraphrased, trimmed to look neater, or assembled from two places.
  * The quote must contain the fact's value as the document writes it, and its
    unit when the fact has one. A sentence that merely discusses the parameter
    is not evidence for the number.
  * Where several sentences on the page qualify, the one sharing the most words
    with the parameter's name wins, and the choice is recorded so a human can
    check it.
  * Where nothing qualifies, the fact is reported as unmatched. It is never
    given a guessed quote.

Writes quotes.json (fact_id -> quote, page, how it was chosen) and prints a
report of what matched and what did not.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from pathlib import Path

EVAL_DIR = Path(__file__).resolve().parent

# Words that carry no meaning when matching a parameter name to a sentence.
FILLER = {
    "the", "a", "an", "of", "for", "to", "and", "at", "in", "on", "per", "each",
    "any", "all", "is", "are", "be", "with", "from", "by", "or", "no", "not",
    "value", "values", "test", "testing", "report", "reported", "reporting",
}


def collapse(text: str) -> str:
    """One space between words, so a quote from a laid-out PDF is comparable.

    pdftotext -layout pads columns with runs of spaces and hard-wraps lines.
    Collapsing is the only change made to the document's own characters.
    """
    text = unicodedata.normalize("NFC", text)
    return re.sub(r"\s+", " ", text).strip()


def page_texts(spec_id: str, pages_dir: Path) -> dict[int, tuple[str, str]]:
    """page number -> (laid-out text, collapsed text)."""
    raw = (pages_dir / f"page_{spec_id[-3:]}.txt").read_text(encoding="utf-8")
    out = {}
    for number, chunk in enumerate(raw.split("\f"), 1):
        if chunk.strip():
            out[number] = (chunk, collapse(chunk))
    return out


def sentences(raw_page: str) -> list[str]:
    """Candidate quotes from one page, each collapsed to single spaces.

    Built from the laid-out text, not the collapsed text, so that a row of the
    acceptance table stays its own candidate instead of merging into one
    enormous line with its neighbours. Each candidate is collapsed before it is
    returned, which makes it a substring of the collapsed page text that the
    quote is checked against.
    """
    out: list[str] = []
    prose: list[str] = []

    def flush() -> None:
        """Turn the buffered prose lines into sentences."""
        if not prose:
            return
        text = collapse(" ".join(prose))
        prose.clear()
        for part in re.split(r"(?<=[.;])\s+(?=[A-Z(])", text):
            part = part.strip()
            if not part:
                continue
            if out and (len(part) < 20 or not re.search(r"[a-z]", part)):
                out[-1] = f"{out[-1]} {part}"
            else:
                out.append(part)

    for line in raw_page.split("\n"):
        stripped = line.strip()
        if not stripped:
            flush()
            continue
        # A run of three or more spaces inside the line means laid-out columns:
        # a table row, whose cells are separate statements. A line without one
        # is prose, hard-wrapped by the layout, so it continues the sentence
        # above it.
        cells = [c for c in re.split(r"\s{3,}", stripped) if c.strip()]
        if len(cells) > 1:
            flush()
            for cell in cells:
                cell = collapse(cell)
                if cell:
                    out.append(cell)
            # The whole row too: a threshold and its label often sit in
            # different cells, and together they are the statement.
            out.append(collapse(stripped))
        else:
            prose.append(stripped)
    flush()
    return out


# The specifications spell small counts and durations out in words, so the
# key's `2 h` is the document's "two hours". Matching digits alone both misses
# those and, worse, finds the digit inside an unrelated number.
WORDS = {
    0: ["zero"], 1: ["one"], 2: ["two"], 3: ["three"], 4: ["four"], 5: ["five"],
    6: ["six"], 7: ["seven"], 8: ["eight"], 9: ["nine"], 10: ["ten"],
    11: ["eleven"], 12: ["twelve"], 13: ["thirteen"], 14: ["fourteen"],
    15: ["fifteen"], 16: ["sixteen"], 17: ["seventeen"], 18: ["eighteen"],
    19: ["nineteen"], 20: ["twenty"], 24: ["twenty-four"], 30: ["thirty"],
    48: ["forty-eight"], 50: ["fifty"], 60: ["sixty"], 90: ["ninety"],
    100: ["one hundred", "a hundred"], 500: ["five hundred"],
    1000: ["one thousand", "a thousand"], 2000: ["two thousand"],
}
#: Ordinals, for "after the fifth wash".
ORDINALS = {1: "first", 2: "second", 3: "third", 4: "fourth", 5: "fifth",
            6: "sixth", 7: "seventh", 8: "eighth", 9: "ninth", 10: "tenth"}


def value_forms(value) -> list[str]:
    """How the document might write this value, each as a regex.

    Every form is anchored so a number is matched whole: `2` must not match the
    2 inside `60570:2025`, and `5` must not match `45`.
    """
    if isinstance(value, list):
        return [f for v in value for f in value_forms(v)]
    if isinstance(value, bool):
        return []

    def number(text: str) -> str:
        # Not preceded or followed by a digit, a decimal point or a colon, so a
        # bare number never matches part of a longer number, a date or a code.
        return r"(?<![\d.:,])" + re.escape(text) + r"(?![\d.:,])"

    def grouped(n: int) -> list[str]:
        """Also match a thousands separator, as in the document's `2,000`."""
        plain = str(abs(n))
        if len(plain) < 4:
            return []
        with_commas = f"{abs(n):,}"
        return [number(with_commas)] if with_commas != plain else []

    if isinstance(value, int):
        forms = [number(str(value)), *grouped(value)]
        if value < 0:
            for dash in ("−", "–", "-"):
                forms.append(number(f"{dash}{abs(value)}"))
                forms.append(r"minus\s+" + number(str(abs(value))))
        for word in WORDS.get(abs(value), []):
            forms.append(r"\b" + re.escape(word) + r"\b")
        if abs(value) in ORDINALS:
            forms.append(r"\b" + ORDINALS[abs(value)] + r"\b")
        return forms

    if isinstance(value, float):
        plain = f"{value}".rstrip("0").rstrip(".")
        forms = [number(f"{value}"), number(plain)]
        if value == int(value):
            forms.append(number(str(int(value))))
            for word in WORDS.get(abs(int(value)), []):
                forms.append(r"\b" + re.escape(word) + r"\b")
        return list(dict.fromkeys(forms))

    # A wording requirement. Match its distinctive words rather than the whole
    # phrase, which the key's author wrote in their own words. Short codes such
    # as `D65` count; ordinary short words do not.
    tokens = [w for w in re.split(r"[^\w*]+", str(value)) if w]
    words = [w for w in tokens
             if w.lower() not in FILLER
             and (len(w) > 3 or any(c.isdigit() for c in w))]
    return [r"\b" + re.escape(w) + r"\b" for w in words[:4]] if words else []


#: A unit as the key writes it, and every way the document may print it.
UNIT_FORMS = {
    "h": ["h", "hr", "hrs", "hour", "hours"],
    "min": ["min", "mins", "minute", "minutes"],
    "s": ["s", "sec", "secs", "second", "seconds"],
    "days": ["day", "days"], "day": ["day", "days"],
    "°C": ["°C", "° C", "degrees C", "degree C"],
    "µm": ["µm", "μm", "micron", "microns", "micrometre", "micrometres"],
    "mm": ["mm", "millimetre", "millimetres", "millimeter", "millimeters"],
    "cm": ["cm"], "%": ["%", "percent", "per cent"],
    "% RH": ["% RH", "%RH", "percent RH"],
    "cycles": ["cycle", "cycles"], "class": ["class", "rating", "grade"],
    "µg/L": ["µg/L", "μg/L"], "mg/kg": ["mg/kg"],
    "J": ["J", "joule", "joules"], "HV": ["HV"], "GU": ["GU", "gloss unit",
                                                        "gloss units"],
    "kV/mm": ["kV/mm"], "kJ/m²": ["kJ/m²", "kJ/m2"],
    "N": ["N", "newton", "newtons"], "°": ["°", "degree", "degrees"],
    "ΔE*ab": ["ΔE*ab", "ΔE", "dE"],
    "MΩ": ["MΩ", "megohm", "megohms", "Mohm"],
    "NTU": ["NTU"], "pH": ["pH"], "pH units": ["pH"],
    "V DC": ["V DC", "V d.c.", "volts DC"], "kPa": ["kPa"], "bar": ["bar"],
    "mg": ["mg"], "g": ["g", "gram", "grams"],
}
#: Units that are really a counting noun; the noun itself is the evidence.
COUNT_UNITS = {
    "locations", "stations", "points", "bars", "impact bars", "brackets",
    "indents", "washes", "sites", "rubbing cycles", "independent observers",
    "back-and-forth", "as-received housings", "specimens", "panels", "readings",
    "lots", "pieces", "observers",
}


def unit_tokens(unit: str | None) -> list[str]:
    """Regexes for the unit, or [] when the fact carries none.

    Each is word-anchored, so the `h` of hours never matches the h in `finish`.
    A counting noun ("5 locations") is matched on its own stem, since the
    document writes the noun rather than a symbol.
    """
    if not unit:
        return []
    head = re.split(r"\s*\(", unit, maxsplit=1)[0].strip()
    if not head:
        return []

    def anchored(token: str) -> str:
        # \b does not fire next to %, ° or µ, so only pad the alphanumeric ends.
        left = r"\b" if token[:1].isalnum() else r""
        right = r"\b" if token[-1:].isalnum() else r""
        return left + re.escape(token) + right

    if head in COUNT_UNITS or head.split()[-1] in COUNT_UNITS:
        # The document may write the noun singular or plural, so match the stem
        # with an optional ending rather than the key's exact spelling.
        noun = re.escape(head.split()[-1].rstrip("s"))
        return [r"\b" + noun + r"(?:s|es)?\b"]

    forms = UNIT_FORMS.get(head) or UNIT_FORMS.get(head.split()[0]) or [head]
    return [anchored(f) for f in sorted(set(forms), key=len, reverse=True)]


#: Wording that marks a sentence as stating a limit rather than a condition.
LIMIT_CUES = re.compile(
    r"(<=|>=|\u2264|\u2265|must not exceed|may not exceed|not exceed|no more than|"
    r"at least|at most|maximum|minimum|max\b|min\b|acceptable|acceptance|"
    r"threshold|limit|shall not|is rejected|fail|retain at least)", re.IGNORECASE)


def states_a_limit(sentence: str) -> bool:
    return bool(LIMIT_CUES.search(sentence))


def name_words(text: str) -> set[str]:
    """Meaningful words, split on anything that is not a letter or digit.

    Splitting on punctuation too means the document's "specular-gloss" shares
    the word "gloss" with the key's "gloss_angle".
    """
    # [\W_] and not [^\w]: \w includes the underscore, so splitting on \W alone
    # would leave `compression_set_lot_mean` as a single unmatchable token.
    words = re.split(r"[\W_]+", text.lower())
    return {w for w in words if w and w not in FILLER and len(w) > 2}


def pick(fact: dict, laid_out: str, page_text: str) -> tuple[str | None, str]:
    """Return (quote, how) for one fact, or (None, reason)."""
    values = value_forms(fact["value"])
    units = unit_tokens(fact.get("unit"))
    if not values:
        return None, "no value to look for"

    def search(pattern: str, text: str):
        return re.search(pattern, text, re.IGNORECASE)

    # A numeric fact is evidenced by one number. A wording fact has no single
    # token to anchor on, so it needs most of its words present: one shared
    # word ("after") would otherwise match any sentence on the page.
    wording = not isinstance(fact["value"], (int, float, list))
    needed = max(2, (len(values) + 1) // 2) if wording and len(values) > 1 else 1

    # The same number can appear twice on a page with two different meanings:
    # CSP-EN-303 applies a 25% compression AND allows an aged compression set
    # of 25%. The fact's kind and operator say which sentence is its evidence,
    # so a limit fact prefers a sentence that states a limit, and a condition
    # fact prefers one that does not.
    expects_limit = (fact.get("kind") == "crit"
                     or fact.get("operator") in {"<=", ">=", "<", ">", "between"})

    candidates = []
    for sentence in sentences(laid_out):
        hits = [v for v in values if search(v, sentence)]
        if len(hits) < needed:
            continue
        if units and not any(search(u, sentence) for u in units):
            continue
        overlap = len(name_words(fact["parameter"]) & name_words(sentence))
        if wording and not overlap and len(hits) < len(values):
            # Nothing ties this sentence to the requirement but common words.
            continue
        fits_kind = states_a_limit(sentence) == expects_limit
        candidates.append((fits_kind, len(hits), overlap, -len(sentence),
                           sentence, hits))

    if not candidates:
        # Say which half failed, so a human knows where to look.
        if not any(search(v, page_text) for v in values):
            return None, f"value {fact['value']!r} not found on page {fact['page']}"
        if units:
            return None, (f"value {fact['value']!r} is on the page, but never in a "
                          f"sentence that also states its unit {fact['unit']!r}")
        return None, "no sentence carries the value"

    candidates.sort(reverse=True)
    fits_kind, hit_count, overlap, _, sentence, hits = candidates[0]
    how = ("matched the value" + (" and its unit" if units else "")
           + ("" if fits_kind else
              "; CHECK - the sentence states a limit but the fact is a condition"
              if not expects_limit else
              "; CHECK - the fact is a limit but the sentence states no limit")
           + (f", on {hit_count} of its {len(values)} words" if wording else "")
           + (f"; {overlap} word(s) shared with the parameter name" if overlap
              else "; no word shared with the parameter name"))
    if len(candidates) > 1:
        how += f"; CHECK - {len(candidates)} sentences on the page qualified"
    return sentence, how


def main() -> int:
    parser = argparse.ArgumentParser(description="Locate source quotations for an evaluation answer key.")
    parser.add_argument("--key", type=Path, default=EVAL_DIR / "answer_key_extraction_v3.json")
    parser.add_argument("--pages", type=Path, default=EVAL_DIR / "pages")
    parser.add_argument("--out", type=Path, required=True, help="Destination JSON file")
    args = parser.parse_args()
    key = json.loads(args.key.read_text(encoding="utf-8"))
    quotes: dict[str, dict] = {}
    misses: list[dict] = []
    weak: list[dict] = []

    for spec in key["specs"]:
        pages = page_texts(spec["spec_id"], args.pages)
        for req in spec["requirements"]:
            for fact in req["facts"]:
                page = fact.get("page")
                both = pages.get(page)
                if both is None:
                    misses.append({**fact, "spec": spec["spec_id"],
                                   "req": req["req_id"],
                                   "reason": f"no text for page {page}"})
                    continue
                laid_out, text = both
                quote, how = pick(fact, laid_out, text)
                row = {"spec": spec["spec_id"], "req": req["req_id"],
                       "fact": fact["fact_id"], "parameter": fact["parameter"],
                       "value": fact["value"], "unit": fact.get("unit"),
                       "page": page}
                if quote is None:
                    misses.append({**row, "reason": how})
                    continue
                # Verification, not decoration: the quote must really be there.
                assert quote in text, f"{fact['fact_id']}: quote not in page text"
                quotes[fact["fact_id"]] = {**row, "quote": quote, "how": how}
                if "CHECK" in how:
                    weak.append({**row, "quote": quote, "how": how})

    total = sum(len(r["facts"]) for s in key["specs"] for r in s["requirements"])
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(
        json.dumps({"source": "pdftotext -layout, whitespace collapsed",
                    "facts_total": total, "quoted": len(quotes),
                    "quotes": quotes, "unmatched": misses},
                   indent=1, ensure_ascii=False), encoding="utf-8")

    print(f"facts {total} | quoted {len(quotes)} | unmatched {len(misses)} "
          f"| quoted but needing a human look {len(weak)}")
    print("\n--- unmatched ---")
    for m in misses:
        print(f"  {m.get('fact', '?')} {m['parameter']} = {m['value']} "
              f"{m.get('unit') or ''} (p{m['page']}): {m['reason']}")
    print("\n--- quoted, no word shared with the parameter name ---")
    for w in weak:
        print(f"  {w['fact']} {w['parameter']} = {w['value']} {w.get('unit') or ''}")
        print(f"      {w['quote'][:160]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
