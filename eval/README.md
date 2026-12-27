# Offline evaluation of extraction and lab comparison

This harness grades output for the ten synthetic customer specifications CSP-EN-301 through CSP-EN-310. It uses a hand-authored answer key, a reviewed verdict key, text from the source PDFs and a fixed synthetic lab. The pilot website runs independently of this package.

## Reproduce the benchmark

Start in the repository root with a Python 3.11+ virtual environment active. Install the product and the evaluation package in that environment, then run the tests.

```sh
python -m pip install -e .
python -m pip install -e './eval[dev]'
python -m pytest -q eval/tests
```

The following three commands work with the files in a fresh checkout. They write new results under the Git-ignored `local_data/` directory. They require neither a running website nor credentials for a model or database.

```sh
scione-eval extract --key eval/answer_key_extraction_v3.json --pred eval/predictions-sail2 --out local_data/evaluation/extraction
scione-eval compare --key eval/answer_key_extraction_v3.json --verdict-key eval/verdict_key_v1.json --pages eval/pages --pred eval/predictions-sail2 --out local_data/evaluation/comparison
scione-eval coverage --key eval/answer_key_extraction_v3.json --out local_data/evaluation/coverage
```

| Command | Inputs and question |
|---|---|
| `extract` | Align saved extraction JSON to the answer key. Which tests and facts were found, and were their values, units, operators and page references correct? |
| `compare` | Use saved requirements and the product's rules-based report builder with the development lab and catalog. How often do the results agree with reviewed human verdicts? Omit `--pred` to isolate matching on hand-authored requirements. |
| `coverage` | Check the answer-key facts against the product's parameter registry. Which kinds of requirements can the registry represent? |

`eval/predictions-sail2/` is a historical capture. To evaluate another run, supply one `CustomerExtraction` JSON per specification, for example `CSP-EN-301.json`. The scorer skips `.failure.json` and `.run.json` sidecars. Check the summary's list of specifications without predictions before reporting scores. Use a new directory for each experiment to keep the inputs and results attributable to that run.

The optional `optimal-alignment` extra installs SciPy. Without it the scorer uses its built-in greedy assignment. Keep the alignment backend and the product revision fixed when comparing runs. The rules-based comparison does not exercise a fresh AI-assisted report job on the site.

## Read the outputs

Each command writes a JSON summary and per-row CSVs. Inspect `extraction_requirements.csv` for missed or additional tests and `extraction_facts.csv` for individual facts. In the facts CSV, `parameter` is the key's label and `pred_parameter` is the prediction's. A missing or added fact has a blank on the side where the fact is absent. The `*_ok` columns apply to aligned facts and `page_ok` requires a page in the key.

Extraction includes precision and recall and correctness on aligned facts. The comparison summary separates false coverage claims, false gaps and calls for more information. Only reviewed entries in the verdict key are eligible for comparison agreement. A gap still needs action even when the system correctly identifies it. The comparison summary identifies the lab's fingerprint, the answer-key file and the source of the requirements. These results describe this synthetic benchmark.

## Saved results

The saved outputs record earlier runs. The ten-specification benchmark found 23 of 24 requirements and 123 of 161 facts. The rules-based comparison agreed with 1 of 24 reviewed verdicts and abstained on 22. The product's lab fingerprint and registry size have changed since those runs. Use the commands above to measure a new revision and check the input metadata before comparing results.

| Folder under `eval/` | Contents |
|---|---|
| `results-sail2/` | Extraction summary, requirements with predicted pages and facts for all ten specifications in `predictions-sail2/`. |
| `results-sail2-scored/` | Optional model judge's calibration, verdicts, summary and judged facts for the extraction in `results-sail2/`. |
| `results-endtoend/` | Comparison using `predictions-sail2/` and the reviewed verdict key. |
| `results-sail/` | Earlier extraction of nine specifications in `predictions-sail/`. CSP-EN-303 failed validation. Its failure file retains the reason and omits the raw response. |
| `results-stability/` | Comparison of both extractions on the nine specifications that succeeded in both runs. |
| `results/`, `results-run2/` | Earlier partial extraction trials covering seven and six specifications respectively. `results/` also includes the comparison using hand-authored requirements, registry coverage, probes, quote checks and judge results. |

Recompute the stability report from the two saved extraction folders with this command.

```sh
scione-eval stability --runs eval/results-sail eval/results-sail2 --out local_data/evaluation/stability
```

## Source evidence and answer-key maintenance

The checked-in v3 extraction key is ready for scoring. `pages/` contains text extracted from the synthetic PDFs with page boundaries preserved. These commands locate candidate quotations in the source text and independently check their numeric evidence.

```sh
python eval/find_quotes.py --out local_data/evaluation/evidence/quotes.json
python eval/verify_quotes.py --quotes local_data/evaluation/evidence/quotes.json --out local_data/evaluation/evidence/verification.json
```

Both commands default to the bundled v3 key. The finder locates quotations for 153 of 161 facts. The verifier checks 117 numeric quotations. It confirms 69, flags 12 where it cannot identify the value, 33 with competing values in the same unit and three with conflicting limit wording. A reviewer should consult the original source for flagged facts. The 36 wording or multi-value quotations are outside this numeric check.

For historical work on the earlier draft, `python eval/build.py --out local_data/evaluation/v2-draft` rebuilds the v2 JSON and review CSVs from the authoring definitions and bundled page text. Optionally supply `--pdfs /path/to/specs` to read the original PDFs using Poppler's `pdftotext`. Use the v3 key above for the benchmark.

## Optional model-assisted runs

To generate fresh predictions, configure an approved [local or hosted service](../docs/model-configuration.md), use authorized inputs and choose a new local output directory.

```sh
python eval/run_extraction.py --pdfs /path/to/specs --out local_data/evaluation/fresh-predictions
```

For a single live run on the bundled example, use `--pdfs docs/samples --only CSP-EN-301` with the same output option. This limits the run to the selected ID, skipping the unrelated long example. The runner checks for missing or duplicate IDs before contacting the provider. Use a fresh output directory for each run.

The command sends PDF-derived data to the configured model service. Hosted inference may incur charges. It records metadata beside each success and diagnostics for failed attempts. Local outputs can contain source text or model responses. The separate `run_judge.py` script can send ambiguous rows to a provider after calibration. Run `python eval/run_judge.py --help` for its arguments. Neither optional command is needed to reproduce the offline scores above.
