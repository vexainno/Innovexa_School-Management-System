"""Feature contract shared by the training pipeline, the web app (src/analytics/features.ts)
and the database (sql/analytics_schema.sql, view analytics.student_features).

Every feature is a plain number per student, computed at the moment of scoring. If a name or
meaning changes here, it must change in all three places and the models must be retrained.
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Feature:
    key: str
    label: str          # shown to staff when the feature drives a score
    description: str    # how it is computed


FEATURES: dict[str, Feature] = {f.key: f for f in [
    Feature('att_rate_20', 'Attendance (last 20 school days)',
            'Share of the last 20 school days the student was present or late (0-1).'),
    Feature('att_trend', 'Attendance trend',
            'Attendance rate over the last 10 school days minus the 10 days before (negative = getting worse).'),
    Feature('late_rate_20', 'Lateness (last 20 school days)',
            'Share of the last 20 school days the student arrived late (0-1).'),
    Feature('avg_so_far', 'Current average',
            "Average of the marks recorded so far this period across the student's subjects (0-100)."),
    Feature('subjects_below_pass', 'Subjects below the pass mark',
            "Share of the student's subjects currently below the school's pass mark (0-1)."),
    Feature('missing_work_rate', 'Missing assignments and quizzes',
            'Share of published assignments and online assessments not submitted by their deadline (0-1).'),
    Feature('prev_avg', 'Previous period average',
            "The student's overall average in the previous marking period (0-100). Missing -> school mean."),
    Feature('incidents_term', 'Discipline incidents this term',
            'Number of incidents recorded for the student since the start of the period.'),
    Feature('serious_incident', 'Serious incident this term',
            '1 if any incident this period was graded serious, else 0.'),
    Feature('fee_arrears', 'Overdue fees',
            'Overdue balance as a share of the net fee for the year (0-1).'),
    Feature('repeated_grade', 'Repeated a grade',
            '1 if the student has repeated a grade, else 0.'),
    Feature('paid_vs_due', 'Fees paid against what is due',
            'Amount paid so far divided by the amount due by today under the instalment plan (capped at 1.5).'),
    Feature('instalments_missed', 'Instalments missed',
            'Number of instalment deadlines that passed without the cumulative amount being paid.'),
    Feature('days_since_payment', 'Months since last payment',
            'Days since the last payment divided by 30 (0 if none due yet).'),
    Feature('has_concession', 'Has a scholarship or discount',
            '1 if the student holds a scholarship, discount or waiver this year.'),
]}


@dataclass(frozen=True)
class ModelSpec:
    id: str
    code: str
    name: str
    question: str
    label: str
    features: tuple[str, ...]
    audience: tuple[str, ...]
    shown_as: str


MODELS: dict[str, ModelSpec] = {m.id: m for m in [
    ModelSpec(
        id='early_warning', code='DS-10', name='Early warning: risk of failing the period',
        question="Will the student's period average end below the pass mark?",
        label='failed_period',
        features=('att_rate_20', 'att_trend', 'late_rate_20', 'avg_so_far', 'subjects_below_pass',
                  'missing_work_rate', 'prev_avg', 'incidents_term', 'serious_incident', 'fee_arrears'),
        audience=('principal', 'vice_principal', 'academic_officer', 'counselor', 'dean', 'teacher'),
        shown_as='Risk band + top 3 reasons, refreshed weekly',
    ),
    ModelSpec(
        id='dropout', code='DS-11', name='Non-return risk',
        question='Will the student fail to return next school year?',
        label='did_not_return',
        features=('att_rate_20', 'att_trend', 'avg_so_far', 'prev_avg', 'fee_arrears',
                  'repeated_grade', 'incidents_term', 'serious_incident'),
        audience=('principal', 'registrar', 'counselor'),
        shown_as='Risk band per student for the Registrar and Counselor',
    ),
    ModelSpec(
        id='fee_default', code='DS-12', name='Fee default risk',
        question='Will more than 10% of the year\'s fee still be unpaid at year end?',
        label='fee_default',
        features=('paid_vs_due', 'instalments_missed', 'days_since_payment', 'has_concession',
                  'fee_arrears', 'att_rate_20'),
        audience=('finance', 'principal'),
        shown_as='Order in which Finance sends reminders; never shown to teachers',
    ),
]}

# Which way each feature is allowed to push risk (+1: more of it means more risk). A fitted effect
# pointing the other way comes from overlap between features, not from the world, and would make
# explanations misleading ("overdue fees lowered the risk"), so such features are dropped.
DIRECTION: dict[str, int] = {
    'att_rate_20': -1, 'att_trend': -1, 'late_rate_20': +1, 'avg_so_far': -1, 'subjects_below_pass': +1,
    'missing_work_rate': +1, 'prev_avg': -1, 'incidents_term': +1, 'serious_incident': +1, 'fee_arrears': +1,
    'repeated_grade': +1, 'paid_vs_due': -1, 'instalments_missed': +1, 'days_since_payment': +1, 'has_concession': -1,
}

# Used only to check fairness, never as model inputs.
PROTECTED = ('gender', 'grade')
