# Evaluation harness (Model & Evaluation workstream)

Measures whether the gap report can be trusted, against answers written by hand
from the specification PDFs. Separate from `src/scione/evaluation/`, which is the
developers' own regression suite: that one checks the system against its own
generated references, this one checks it against a human answer key.

## What it measures

| Step | What it answers | Command |
|---|---|---|
| Extraction | Did it find every requirement and every fact, with the right value, unit, operator and page? | `scione-eval extract` |
| Comparison | Is the Covered / Gap / Needs-information verdict the one a human would give? | `scione-eval compare` |
| Coverage | Can the product's parameter registry express what the document asks for at all? | `scione-eval coverage` |

Every rule is deterministic. No model is called anywhere in the scoring, so the
same inputs always give the same numbers. A fact the rules cannot settle is
reported as unsettled, never guessed.

## Running it

    pip install -e .            # the product, from the repo root
    pip install -e eval
    scione-eval coverage --key <answer_key.json> --out results/
    scione-eval compare  --key <answer_key.json> --out results/
    scione-eval extract  --key <answer_key.json> --pred <folder of extraction JSON> --out results/

`--pred` takes one `CustomerExtraction` JSON per spec, with the spec id in the
filename (`CSP-EN-301.json`).

Each command writes a summary JSON plus per-row CSVs, so a number in the report
can always be traced back to the row that produced it.

## Reported measures

- **Extraction**: requirements found / missed / added; per found fact, whether the
  value, unit, operator and cited page are right. Precision and recall, with
  Wilson intervals, split by condition, criterion, preparation and reporting.
- **Comparison**: verdict agreement, and the two error directions kept apart —
  a false *covered* (said yes, really a gap) is the dangerous one; a false *gap*
  is noise. Abstentions are counted separately, never as either.
- **Review burden**: the share of checks a human is asked to look at, and the
  share asserted without review. Needs no answer key, so it runs on every spec.

## Known limits

- A requirement is scored only where the answer key has been reviewed. Unreviewed
  rows are counted and reported as unreviewed, never scored as agreement.
- Results apply to the synthetic CSP-EN-301..310 set and the frozen lab record
  they were run against. Both are stamped into every summary.
- `key_vocabulary.py` maps the answer key's parameter names onto the product's
  parameter registry. Those lines are drafts until the data team reviews them.

## Source quotes

The product refuses to compare a fact it cannot find in the requirement's own
evidence, so each fact in the answer key carries the sentence that states it.
`find_quotes.py` locates those sentences and `pages/` holds the page text they
were taken from (`pdftotext -layout`, whitespace collapsed).

A quote is only accepted when it is a verbatim sentence from the cited page that
contains the fact's value and, where the fact has one, its unit. The fact's kind
decides between two sentences carrying the same number: a limit fact takes the
sentence stating a limit, a condition fact the one stating the condition. Where
nothing qualifies the fact is reported unquoted; no quote is ever invented.

153 of 161 facts carry a quote. None has been reviewed by a second person, and
102 have a value that appears more than once on its page, so those are the rows
to check first (`to_review.json`).
