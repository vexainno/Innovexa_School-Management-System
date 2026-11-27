"""Simulated school history used to train the first version of each model.

No school has used the platform for a full year yet, so there are no real outcomes to learn
from. This generator produces several years of student records whose relationships follow
what schools and research consistently report: absence, a falling attendance trend, missing
work, low marks and household money pressure come before failing and leaving school.

Models trained on this data are a starting point only. The model cards and the app say so,
and each school's models are retrained on its own records after its first full term
(see README: "Retraining on real data").
"""
from __future__ import annotations

import numpy as np
import pandas as pd

PASS_MARK = 70.0


def _sigmoid(x):
    return 1.0 / (1.0 + np.exp(-x))


def generate(n_schools: int = 4, years=(2021, 2022, 2023, 2024, 2025), students_per_year: int = 420,
             seed: int = 7) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    frames = []
    for school in range(n_schools):
        school_effect = rng.normal(0, 2.0)          # some schools mark harder than others
        money_climate = rng.normal(0, 0.25)          # local economic pressure
        for year in years:
            n = students_per_year + int(rng.integers(-40, 40))
            frames.append(_one_year(rng, n, school, year, school_effect, money_climate))
    df = pd.concat(frames, ignore_index=True)
    df.insert(0, 'student_year_id', np.arange(len(df)))
    return df


def _one_year(rng, n, school, year, school_effect, money_climate) -> pd.DataFrame:
    ability = rng.normal(0, 1, n)
    engagement = 0.35 * ability + np.sqrt(1 - 0.35 ** 2) * rng.normal(0, 1, n)
    stress = rng.normal(money_climate, 1, n)          # household money pressure
    conduct = rng.normal(0, 1, n)                      # tendency toward discipline issues
    gender = rng.choice(['M', 'F'], n)
    grade = rng.integers(7, 13, n)

    # Attendance over the last 20 school days, split into two halves to get a trend.
    base_att = _sigmoid(2.5 + 0.7 * engagement - 0.45 * stress)
    prior10 = np.clip(base_att + rng.normal(0, 0.04, n), 0.2, 1.0)
    shock = (rng.random(n) < 0.12) * rng.uniform(0.05, 0.35, n)   # illness, work, family trouble
    last10 = np.clip(prior10 - shock + rng.normal(0, 0.04, n), 0.0, 1.0)
    att_rate_20 = (prior10 + last10) / 2
    att_trend = last10 - prior10
    late_rate_20 = np.clip(0.06 - 0.03 * engagement + 0.02 * stress + rng.normal(0, 0.03, n), 0, 0.6)

    missing_work_rate = np.clip(0.12 - 0.07 * engagement + 0.04 * stress + 0.6 * shock + rng.normal(0, 0.07, n), 0, 1)

    prev_true = np.clip(80 + 7 * ability + 3 * engagement + school_effect + rng.normal(0, 4, n), 35, 99)
    prev_avg = prev_true.copy()
    new_student = rng.random(n) < 0.15
    prev_avg[new_student] = np.nan

    level = (81 + 7 * ability + 3 * engagement + school_effect
             + 35 * (att_rate_20 - 0.9) - 12 * missing_work_rate - 0.8 * (grade - 9)
             + rng.normal(0, 3, n))
    avg_so_far = np.clip(level + rng.normal(0, 4, n), 20, 100)
    subject_marks = avg_so_far[:, None] + rng.normal(0, 7, (n, 9))
    subjects_below_pass = (subject_marks < PASS_MARK).mean(axis=1)

    incidents_term = rng.poisson(np.exp(-1.6 + 0.6 * conduct + 0.25 * stress))
    serious_incident = ((incidents_term > 0) & (rng.random(n) < 0.12 + 0.05 * incidents_term)).astype(int)

    # Fees: payment behaviour follows household pressure; scholarships soften it.
    has_concession = (rng.random(n) < 0.12).astype(int)
    paid_vs_due = np.clip(np.exp(rng.normal(-0.02 - 0.32 * stress + 0.15 * has_concession, 0.28, n)), 0, 1.5)
    instalments_missed = np.where(paid_vs_due >= 0.98, 0, np.where(paid_vs_due >= 0.6, 1, 2))
    fee_arrears = np.clip((1 - paid_vs_due) * 0.6, 0, 1)
    days_since_payment = np.clip(rng.normal(20 + 55 * np.clip(1 - paid_vs_due, 0, 1) + 12 * stress, 14, n), 0, 240) / 30
    repeated_grade = (rng.random(n) < _sigmoid(-2.6 - 0.9 * ability)).astype(int)

    # Outcomes.
    final_avg = level + 40 * np.minimum(att_trend, 0) - 3 * serious_incident + rng.normal(0, 4.5, n)
    failed_period = (final_avg < PASS_MARK).astype(int)

    leave_logit = (-3.8 - 6 * (att_rate_20 - 0.9) + 1.6 * fee_arrears - 0.04 * (final_avg - 75)
                   + 0.8 * repeated_grade + 0.6 * serious_incident + 0.45 * stress + 3 * np.minimum(att_trend, 0) * -1)
    did_not_return = (rng.random(n) < _sigmoid(leave_logit)).astype(int)

    default_logit = (-2.2 + 2.2 * np.clip(1 - paid_vs_due, -0.5, 1) + 0.45 * instalments_missed
                     + 0.25 * days_since_payment + 0.7 * stress - 0.9 * has_concession)
    fee_default = (rng.random(n) < _sigmoid(default_logit)).astype(int)

    return pd.DataFrame({
        'school_id': school, 'year': year, 'gender': gender, 'grade': grade,
        'att_rate_20': att_rate_20, 'att_trend': att_trend, 'late_rate_20': late_rate_20,
        'avg_so_far': avg_so_far, 'subjects_below_pass': subjects_below_pass,
        'missing_work_rate': missing_work_rate, 'prev_avg': prev_avg,
        'incidents_term': incidents_term, 'serious_incident': serious_incident,
        'fee_arrears': fee_arrears, 'repeated_grade': repeated_grade,
        'paid_vs_due': paid_vs_due, 'instalments_missed': instalments_missed,
        'days_since_payment': days_since_payment, 'has_concession': has_concession,
        'failed_period': failed_period, 'did_not_return': did_not_return, 'fee_default': fee_default,
    })
