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
