# Model card: Non-return risk (DS-11)

**Question:** Will the student fail to return next school year?  
**Version:** 2026.11.27 · trained 2026-11-27T23:24:03+00:00  
**Data:** Simulated history (8445 student-years, 4 schools, 2021-2025)  
**Algorithm:** Standardised logistic regression (L2, C=1.0)  
**Who sees it:** principal, registrar, counselor — Risk band per student for the Registrar and Counselor  
**Approved for use:** Yes

## Purpose and limits
- Opens a conversation with a named staff member; it never decides promotion, admission, discipline or fees.
- Students and parents never see a risk score.
- Trained on simulated history until the school has a full year of its own records; retrain then.

## Inputs (and how strongly each pushes risk up or down)
| Feature | Effect per 1 std | Description |
| --- | --- | --- |
| Attendance (last 20 school days) | -0.83 | Share of the last 20 school days the student was present or late (0-1). |
| Overdue fees | +0.34 | Overdue balance as a share of the net fee for the year (0-1). |
| Current average | -0.27 | Average of the marks recorded so far this period across the student's subjects (0-100). |
| Attendance trend | -0.26 | Attendance rate over the last 10 school days minus the 10 days before (negative = getting worse). |
| Repeated a grade | +0.22 | 1 if the student has repeated a grade, else 0. |
| Serious incident this term | +0.18 | 1 if any incident this period was graded serious, else 0. |
| Discipline incidents this term | +0.00 | Number of incidents recorded for the student since the start of the period. |

**Removed during training:** Previous period average — Its fitted effect pointed against common sense because it overlaps with stronger features; removed so explanations stay truthful.

## Performance on 2025 (held-out year)
| Measure | Model | Rule baseline |
| --- | --- | --- |
| Cases caught when following up the top 15% (261 students) | 66% | 58% |
| Of those followed up, truly at risk | 26% | 23% |
| AUC | 0.871 | 0.833 |
| Brier score (lower is better) | 0.046 | — |

Baseline rule: Lowest attendance first, then highest overdue fees. Gradient-boosted comparison AUC: 0.803 — not clearly better, so the explainable model is used.

## Risk bands
- **High** (probability ≥ 0.47): catches 20% of cases; 49% of flagged students truly at risk.
- **Watch** (≥ 0.05): together with High catches 88% of cases.

## Fairness check (Watch or High)
| Attribute | Groups | Recall gap (z) | False-positive gap (z) | Review needed |
| --- | --- | --- | --- | --- |
| gender | Female, Male | 0.036 (0.7) | 0.000 (0.03) | No |
| grade band | Grades 7-9, Grades 10-12 | 0.027 (0.54) | 0.017 (1.09) | No |

Checked on the held-out years 2024, 2025. A gap is reviewed when it is over 5 points and statistically reliable (z > 1.96).
Gender and grade are never model inputs; they are used only for this check.
