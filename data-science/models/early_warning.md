# Model card: Early warning: risk of failing the period (DS-10)

**Question:** Will the student's period average end below the pass mark?  
**Version:** 2026.11.27 · trained 2026-11-27T23:24:03+00:00  
**Data:** Simulated history (8445 student-years, 4 schools, 2021-2025)  
**Algorithm:** Standardised logistic regression (L2, C=1.0)  
**Who sees it:** principal, vice_principal, academic_officer, counselor, dean, teacher — Risk band + top 3 reasons, refreshed weekly  
**Approved for use:** Yes

## Purpose and limits
- Opens a conversation with a named staff member; it never decides promotion, admission, discipline or fees.
- Students and parents never see a risk score.
- Trained on simulated history until the school has a full year of its own records; retrain then.

## Inputs (and how strongly each pushes risk up or down)
| Feature | Effect per 1 std | Description |
| --- | --- | --- |
| Current average | -2.33 | Average of the marks recorded so far this period across the student's subjects (0-100). |
| Attendance trend | -0.76 | Attendance rate over the last 10 school days minus the 10 days before (negative = getting worse). |
| Previous period average | -0.75 | The student's overall average in the previous marking period (0-100). Missing -> school mean. |
| Attendance (last 20 school days) | -0.54 | Share of the last 20 school days the student was present or late (0-1). |
| Serious incident this term | +0.16 | 1 if any incident this period was graded serious, else 0. |
| Missing assignments and quizzes | +0.13 | Share of published assignments and online assessments not submitted by their deadline (0-1). |

**Removed during training:** Discipline incidents this term — Its fitted effect pointed against common sense because it overlaps with stronger features; removed so explanations stay truthful.; Subjects below the pass mark — Its fitted effect pointed against common sense because it overlaps with stronger features; removed so explanations stay truthful.; Lateness (last 20 school days) — Its fitted effect pointed against common sense because it overlaps with stronger features; removed so explanations stay truthful.; Overdue fees — Its fitted effect pointed against common sense because it overlaps with stronger features; removed so explanations stay truthful.

## Performance on 2025 (held-out year)
| Measure | Model | Rule baseline |
| --- | --- | --- |
| Cases caught when following up the top 15% (261 students) | 55% | 52% |
| Of those followed up, truly at risk | 95% | 90% |
| AUC | 0.946 | 0.92 |
| Brier score (lower is better) | 0.0788 | — |

Baseline rule: Lowest current average first (the at-risk rule). Gradient-boosted comparison AUC: 0.94 — not clearly better, so the explainable model is used.

## Risk bands
- **High** (probability ≥ 0.81): catches 52% of cases; 95% of flagged students truly at risk.
- **Watch** (≥ 0.37): together with High catches 82% of cases.

## Fairness check (Watch or High)
| Attribute | Groups | Recall gap (z) | False-positive gap (z) | Review needed |
| --- | --- | --- | --- | --- |
| gender | Female, Male | 0.051 (1.96) | 0.009 (0.72) | No |
| grade band | Grades 7-9, Grades 10-12 | 0.033 (1.25) | 0.011 (0.94) | No |

Checked on the held-out years 2024, 2025. A gap is reviewed when it is over 5 points and statistically reliable (z > 1.96).
Gender and grade are never model inputs; they are used only for this check.
