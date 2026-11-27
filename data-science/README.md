# InnosysEdu data science

This folder trains the platform's predictive models, checks they are accurate and fair, and
exports them so the web app and the database can score students. It implements section 9 of
the SRS.

| Code | What it does | Where staff see it |
| --- | --- | --- |
| DS-01 | Performance bands from the school's own thresholds | Principal, Academic Officer, teachers |
| DS-02 | Attendance by grade, section, weekday and week; chronic absence (≥10% of days missed) | Insights → Attendance |
| DS-03 | Subject difficulty and classes well below the rest of their subject | Insights → Academic results |
| DS-04 | Question analysis: difficulty, discrimination, unused options, likely wrong keys | Insights → Question analysis |
| DS-05 | Fee collection rate, overdue ageing, month-end forecast with range | Insights → Fees |
| DS-06 | Teacher punctuality and substitution load | Insights → Staff punctuality |
| DS-07 | Library circulation, popular titles, overdue rate | Insights → Library |
| **DS-10** | **Early warning: risk of failing the period** (model) | Insights → Early warning |
| **DS-11** | **Non-return risk** (model) | Insights → Non-return risk |
| **DS-12** | **Fee default risk** (model) — orders who Finance reminds first | Insights → Fees |
| DS-13 | Enrollment forecast per grade and sections needed | Insights → Enrollment forecast |

DS-01 to DS-07 and DS-13 are counting and averaging and live in `src/analytics/descriptive.ts`.
DS-10 to DS-12 are trained here.

## How the pieces fit

```
data-science/train.py ──► models/*.json ──► src/analytics/models/   (web app scores in the browser)
        │                     │
        │                     └──────────► analytics.models          (Postgres scores nightly, sql/analytics_schema.sql)
        └─► models/*.md (model cards), models/parity_cases.json (proof the app computes the same thing)
```

The same 15 features are defined three times, identically:

- `innosys_ds/features.py` (training)
- `src/analytics/features.ts` (the app, from live records)
- `sql/analytics_schema.sql`, view `analytics.student_features` (the database)

If you change one, change all three and retrain. The tests catch differences.

## Running it

```bash
cd data-science
pip install -r requirements.txt
python train.py                  # trains on simulated history, writes models/, copies JSON into the app
python -m pytest -q              # pipeline tests
INNOSYS_TEST_PG="-h localhost -p 5432 -U postgres" python -m pytest -q tests/test_sql.py   # SQL tests (needs psql + a server)
cd .. && npm test                # app replays the parity cases
```

From the project root, the same commands are available as `npm run ds:train` and `npm run ds:test`.

## How a model gets released

Every model is a standardised logistic regression. Each score breaks down into "which facts pushed
this student's risk up", which is what staff need to act on it. A gradient-boosted model is
trained alongside for comparison; the model card records whether it was clearly better.

1. **Train on older years, choose thresholds on the next year, report on the most recent year.**
   The reported numbers come from a year the model never saw.
2. **Effects must point the right way.** If overlapping features make an effect point against common
   sense (for example "overdue fees lower failure risk"), that feature is dropped and the model
   refit. The model card lists what was dropped.
3. **It must beat a simple rule.** Both are compared at the same caseload (the top 15% of students
   staff could follow up). Example: early warning catches 55% of eventual failures against 52% for
   "lowest current average first".
4. **It must be fair.** Recall and false-positive rates are compared by gender and by grade band
   over two held-out years. A gap over 5 points that is also statistically reliable (z > 1.96)
   blocks release until reviewed. Gender and grade are never model inputs.
5. **Bands.** *Watch* catches 80% of eventual cases. *High* is stricter: at least 60% of High-band
   students truly at risk, covering no more than the likeliest half of cases.

`approved_for_use` in the JSON is true only when steps 3 and 4 pass. The app hides unapproved
models, and `analytics.load_model()` refuses to activate them.

## Simulated history and retraining on real data

No school has a full year of records on the platform yet, so the first models are trained on
simulated history (`innosys_ds/synthetic.py`). It covers four schools over five years, with the
relationships schools consistently report: absence, a falling attendance trend, missing work, low
marks and money pressure come before failing and leaving. The app labels these models
"Simulated training data". Treat them as prompts to check in with a student, not as findings.

After a school's first full term:

1. The Principal or Academic Officer opens **Insights → How the models work → Export feature table**.
   In production, query `analytics.student_features` instead.
2. Add the outcome columns: `failed_period`, `did_not_return`, `fee_default`, and `year`
   (at least three school years in total across contributing schools).
3. Run `python train.py --data history.csv`. The new models must pass the same checks.
4. Commit the new `models/*.json` (the app picks them up on the next deploy) and load them into
   Postgres with `select analytics.load_model('<json>'::jsonb)`.

Pooled training across schools happens only with schools that opt in by contract (SRS 9.3).

## Scoring outside the app

```bash
python score.py --input student_features.csv --out student_risk.csv
```

In the live system scoring runs inside Postgres instead (`analytics.refresh_all()`, scheduled
nightly with pg_cron). All three scorers (Python, the app and SQL) are tested to produce
identical probabilities, bands and reasons.

## Rules that do not change

- Scores never decide promotion, admission, discipline or fees. They suggest who to talk to.
- Students and parents never see a score (enforced in the app and by Row Level Security).
- Teachers see only students in the class sections they teach.
- Each school can switch predictive insights off; descriptive analytics stay on.
- Every staff review of a flagged student is logged (`analytics.risk_reviews`).
