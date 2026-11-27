/**
 * Scores students with the models trained in data-science/ (exported as JSON).
 * The arithmetic matches data-science/innosys_ds/modeling.py `score()` exactly; the parity test
 * (src/analytics/analytics.test.ts) replays cases written by the training run to prove it.
 */
import earlyWarning from './models/early_warning.json';
import dropout from './models/dropout.json';
import feeDefault from './models/fee_default.json';
import type { FeatureKey, FeatureVector } from './features';

export type ModelId = 'early_warning' | 'dropout' | 'fee_default';
export type Band = 'high' | 'watch' | 'low';

export interface ModelFeature { key: FeatureKey; label: string; description: string; mean: number; std: number; coef: number; fill: number }
export interface Rates { recall: number; false_positive_rate: number; precision: number; n: number; positives: number }
export interface ModelExport {
  id: ModelId;
  code: string;
  name: string;
  question: string;
  version: string;
  trained_at: string;
  data_source: string;
  algorithm: string;
  audience: string[];
  shown_as: string;
  training: { years: number[]; n: number; positives: number };
  threshold_year: number;
  test_year: number;
  intercept: number;
  features: ModelFeature[];
  excluded_features: { key: string; label: string; reason: string }[];
  bands: { high: number; watch: number };
  metrics: {
    auc: number; average_precision: number; brier: number; caseload_share: number; flagged_k: number;
    recall_at_k: number; precision_at_k: number;
    baseline: { rule: string; recall_at_k: number; precision_at_k: number; auc: number };
    gbm_auc: number; prevalence_test: number;
    bands_on_test: { high: Rates; watch_or_high: Rates };
    calibration: { from: number; to: number; predicted: number; observed: number; n: number }[];
  };
  beats_baseline: boolean;
  fairness: { attribute: string; evaluated_on_years: number[]; groups: Record<string, Rates>; recall_gap: number; fpr_gap: number; recall_gap_z: number; fpr_gap_z: number; needs_review: boolean }[];
  approved_for_use: boolean;
}

export const MODELS: Record<ModelId, ModelExport> = {
  early_warning: earlyWarning as unknown as ModelExport,
  dropout: dropout as unknown as ModelExport,
  fee_default: feeDefault as unknown as ModelExport,
};

export const isSimulated = (m: ModelExport) => m.data_source.startsWith('Simulated');

export interface Contribution { key: FeatureKey; label: string; value: number | null; effect: number }
export interface Score { probability: number; band: Band; contributions: Contribution[]; reasons: Contribution[] }

/** Probability, band and the (at most three) facts that pushed this student's risk up the most. */
export function scoreWith(model: ModelExport, fv: FeatureVector): Score {
  const contributions = model.features.map((f) => {
    const raw = fv[f.key];
    const v = raw == null || Number.isNaN(raw) ? f.fill : raw;
    return { key: f.key, label: f.label, value: raw ?? null, effect: f.coef * ((v - f.mean) / f.std) };
  });
  const logit = model.intercept + contributions.reduce((a, c) => a + c.effect, 0);
  const probability = 1 / (1 + Math.exp(-logit));
  const band: Band = probability >= model.bands.high ? 'high' : probability >= model.bands.watch ? 'watch' : 'low';
  const reasons = [...contributions].sort((a, b) => b.effect - a.effect).slice(0, 3).filter((c) => c.effect > 0.05);
  return { probability, band, contributions, reasons };
}

export const BAND_LABEL: Record<Band, string> = { high: 'High', watch: 'Watch', low: 'Low' };
export const bandTone = (b: Band): 'error' | 'warning' | 'success' => (b === 'high' ? 'error' : b === 'watch' ? 'warning' : 'success');

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** A reason in words a teacher or parent-facing staff member would use. */
export function reasonText(c: Contribution): string {
  const v = c.value;
  switch (c.key) {
    case 'att_rate_20': return v == null ? 'Attendance not recorded' : `Attendance ${pct(v)} over the last 20 school days`;
    case 'att_trend': return v == null ? 'Attendance trend unknown' : v < 0 ? `Attendance fell ${Math.round(-v * 100)} points in the last two weeks` : 'Attendance has not improved recently';
    case 'late_rate_20': return v == null ? 'Lateness not recorded' : `Late on ${pct(v)} of recent days`;
    case 'avg_so_far': return v == null ? 'No marks recorded yet this period' : `Current average ${v.toFixed(1)}`;
    case 'subjects_below_pass': return v == null ? 'No subject marks yet' : `${pct(v)} of subjects below the pass mark`;
    case 'missing_work_rate': return v == null ? 'No assignments due yet' : `Missed ${pct(v)} of assignments and quizzes`;
    case 'prev_avg': return v == null ? 'No previous period average on record' : `Previous period average ${v.toFixed(1)}`;
    case 'incidents_term': return `${v ?? 0} discipline incident${v === 1 ? '' : 's'} this term`;
    case 'serious_incident': return v ? 'A serious incident this term' : 'No serious incident';
    case 'fee_arrears': return v == null ? 'Fee status unknown' : `Overdue fees: ${pct(v)} of the year's fee`;
    case 'repeated_grade': return v ? 'Has repeated a grade' : 'Has not repeated a grade';
    case 'paid_vs_due': return v == null ? 'Payments unknown' : `Paid ${pct(Math.min(v, 1))} of what is due so far`;
    case 'instalments_missed': return `${v ?? 0} instalment deadline${v === 1 ? '' : 's'} missed`;
    case 'days_since_payment': return v == null ? 'No payment yet' : `Last payment ${Math.round(v * 30)} days ago`;
    case 'has_concession': return v ? 'Holds a scholarship or discount' : 'No scholarship or discount';
    default: return c.label;
  }
}
