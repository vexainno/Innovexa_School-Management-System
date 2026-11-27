# Model card: Fee default risk (DS-12)

**Question:** Will more than 10% of the year's fee still be unpaid at year end?  
**Version:** 2026.11.27 · trained 2026-11-27T23:24:03+00:00  
**Data:** Simulated history (8445 student-years, 4 schools, 2021-2025)  
**Algorithm:** Standardised logistic regression (L2, C=1.0)  
**Who sees it:** finance, principal — Order in which Finance sends reminders; never shown to teachers  
**Approved for use:** Yes

## Purpose and limits
- Opens a conversation with a named staff member; it never decides promotion, admission, discipline or fees.
- Students and parents never see a risk score.
- Trained on simulated history until the school has a full year of its own records; retrain then.

## Inputs (and how strongly each pushes risk up or down)
| Feature | Effect per 1 std | Description |
| --- | --- | --- |
| Fees paid against what is due | -0.85 | Amount paid so far divided by the amount due by today under the instalment plan (capped at 1.5). |
| Months since last payment | +0.51 | Days since the last payment divided by 30 (0 if none due yet). |
| Instalments missed | +0.27 | Number of instalment deadlines that passed without the cumulative amount being paid. |
| Has a scholarship or discount | -0.21 | 1 if the student holds a scholarship, discount or waiver this year. |
| Attendance (last 20 school days) | -0.05 | Share of the last 20 school days the student was present or late (0-1). |

**Removed during training:** Overdue fees — Its fitted effect pointed against common sense because it overlaps with stronger features; removed so explanations stay truthful.

## Performance on 2025 (held-out year)
| Measure | Model | Rule baseline |
| --- | --- | --- |
| Cases caught when following up the top 15% (261 students) | 46% | 45% |
| Of those followed up, truly at risk | 70% | 68% |
| AUC | 0.86 | 0.846 |
| Brier score (lower is better) | 0.1178 | — |

Baseline rule: Most instalments missed first, then least paid. Gradient-boosted comparison AUC: 0.849 — not clearly better, so the explainable model is used.

## Risk bands
- **High** (probability ≥ 0.47): catches 50% of cases; 67% of flagged students truly at risk.
- **Watch** (≥ 0.25): together with High catches 79% of cases.

## Fairness check (Watch or High)
| Attribute | Groups | Recall gap (z) | False-positive gap (z) | Review needed |
| --- | --- | --- | --- | --- |
| gender | Female, Male | 0.024 (0.83) | 0.013 (0.82) | No |
| grade band | Grades 7-9, Grades 10-12 | 0.000 (0.01) | 0.018 (1.11) | No |

Checked on the held-out years 2024, 2025. A gap is reviewed when it is over 5 points and statistically reliable (z > 1.96).
Gender and grade are never model inputs; they are used only for this check.
