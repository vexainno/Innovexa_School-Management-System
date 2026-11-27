"""Training, evaluation, fairness checks and export of the InnosysEdu models.

Deployed models are standardised logistic regressions: every score can be broken down into
"which facts pushed this student's risk up", which is what staff need to act on it. A gradient
boosted model is trained alongside as a check; if it is clearly better, the model card says so.
"""
from __future__ import annotations

import json
import math
from dataclasses import dataclass
from datetime import datetime, timezone

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, brier_score_loss, roc_auc_score

from .features import DIRECTION, FEATURES, MODELS, ModelSpec

# Rule each model must beat (SRS 9.2: "a model is used only when it beats the rule baseline").
# Each rule is turned into a ranking so both are compared at the same caseload.
BASELINES = {
    'early_warning': ('Lowest current average first (the at-risk rule)', lambda d: -d['avg_so_far']),
    'dropout': ('Lowest attendance first, then highest overdue fees', lambda d: (1 - d['att_rate_20']) + 0.5 * d['fee_arrears']),
    'fee_default': ('Most instalments missed first, then least paid', lambda d: d['instalments_missed'] + (1.5 - d['paid_vs_due']) / 2),
}
CASELOAD = 0.15        # share of students staff can realistically follow up at once
FAIRNESS_GAP = 0.05   # recall or false-positive-rate gap that must be reviewed before release
FAIRNESS_Z = 1.96     # ...when the gap is also statistically reliable (95%)


@dataclass
class Split:
    train: pd.DataFrame
    valid: pd.DataFrame
    test: pd.DataFrame


def split_by_year(df: pd.DataFrame) -> Split:
    """Train on older years, pick thresholds on the next year, report on the most recent year."""
    years = sorted(df['year'].unique())
    if len(years) < 3:
        raise ValueError('Need at least three school years of records (train / threshold / test).')
    return Split(df[df.year <= years[-3]], df[df.year == years[-2]], df[df.year == years[-1]])


def _matrix(df: pd.DataFrame, keys, fill: dict[str, float]) -> np.ndarray:
    return df[list(keys)].fillna(fill).to_numpy(dtype=float)


def _fit_constrained(X, y, keys):
    """Fit, then drop any feature whose effect points against its known direction, and refit."""
    keys = list(keys); idx = list(range(len(keys))); dropped = []
    while True:
        Xs = X[:, idx]
        mean = Xs.mean(axis=0); std = Xs.std(axis=0); std[std == 0] = 1.0
        lr = LogisticRegression(C=1.0, max_iter=2000).fit((Xs - mean) / std, y)
        wrong = [(abs(c), j) for j, c in enumerate(lr.coef_[0]) if np.sign(c) != DIRECTION[keys[idx[j]]] and abs(c) > 1e-6]
        if not wrong:
            return lr, [keys[i] for i in idx], mean, std, dropped
        _, j = min(wrong)
        dropped.append({'key': keys[idx[j]], 'label': FEATURES[keys[idx[j]]].label,
                        'reason': 'Its fitted effect pointed against common sense because it overlaps with stronger features; removed so explanations stay truthful.'})
        idx.pop(j)


def _recall_at(y, score, k):
    order = np.argsort(-score)[:k]
    return float(y[order].sum() / max(1, y.sum()))


def _precision_at(y, score, k):
    order = np.argsort(-score)[:k]
    return float(y[order].mean()) if k else 0.0


def _threshold_for_recall(y, p, target):
    for t in np.sort(np.unique(p))[::-1]:
        if y[p >= t].sum() / max(1, y.sum()) >= target:
            return float(t)
    return float(p.min())


def _threshold_for_precision(y, p, target, min_flagged=10):
    for t in np.sort(np.unique(p)):
        sel = p >= t
        if sel.sum() < min_flagged:
            break
        if y[sel].mean() >= target:
            return float(t)
    return float(np.quantile(p, 0.9))


def _se(p1, n1, p2, n2):
    """Standard error of the difference between two proportions."""
    return math.sqrt(p1 * (1 - p1) / max(1, n1) + p2 * (1 - p2) / max(1, n2))


def _rates(y, flag):
    tp = int(((flag == 1) & (y == 1)).sum()); fn = int(((flag == 0) & (y == 1)).sum())
    fp = int(((flag == 1) & (y == 0)).sum()); tn = int(((flag == 0) & (y == 0)).sum())
    return {
        'recall': tp / max(1, tp + fn), 'false_positive_rate': fp / max(1, fp + tn),
        'precision': tp / max(1, tp + fp), 'n': int(len(y)), 'positives': int(y.sum()),
    }


def _calibration(y, p, bins=10):
    edges = np.linspace(0, 1, bins + 1)
    out = []
    for lo, hi in zip(edges[:-1], edges[1:]):
        sel = (p >= lo) & (p < hi if hi < 1 else p <= hi)
        if sel.sum() >= 15:
            out.append({'from': round(float(lo), 2), 'to': round(float(hi), 2), 'predicted': round(float(p[sel].mean()), 3),
                        'observed': round(float(y[sel].mean()), 3), 'n': int(sel.sum())})
    return out


def train_model(df: pd.DataFrame, model_id: str, data_source: str) -> dict:
    spec = MODELS[model_id]
    sp = split_by_year(df)
    fill = {k: float(sp.train[k].mean()) for k in spec.features}

    Xtr_all = _matrix(sp.train, spec.features, fill)
    ytr, yva, yte = (x[spec.label].to_numpy(int) for x in (sp.train, sp.valid, sp.test))
    lr, used, mean, std, dropped = _fit_constrained(Xtr_all, ytr, spec.features)
    Xtr, Xva, Xte = (_matrix(x, used, fill) for x in (sp.train, sp.valid, sp.test))
    gbm = HistGradientBoostingClassifier(max_iter=250, learning_rate=0.06, max_leaf_nodes=15, random_state=0).fit(Xtr_all, ytr)
    Xte_all = _matrix(sp.test, spec.features, fill)

    p_va = lr.predict_proba((Xva - mean) / std)[:, 1]
    p_te = lr.predict_proba((Xte - mean) / std)[:, 1]
    g_te = gbm.predict_proba(Xte_all)[:, 1]

    # Bands: "watch" catches 80% of eventual cases.
    medium = _threshold_for_recall(yva, p_va, 0.80)
    # High is always stricter than watch: at least 60% of high-band students truly at risk, and no more than the likeliest half of cases.
    high = max(_threshold_for_precision(yva, p_va, 0.60), _threshold_for_recall(yva, p_va, 0.50))

    base_name, base_fn = BASELINES[model_id]
    base_score = base_fn(sp.test).to_numpy(float)
    k = max(1, int(round(CASELOAD * len(yte))))
    metrics = {
        'auc': round(roc_auc_score(yte, p_te), 3),
        'average_precision': round(average_precision_score(yte, p_te), 3),
        'brier': round(brier_score_loss(yte, p_te), 4),
        'caseload_share': CASELOAD,
        'flagged_k': k,
        'recall_at_k': round(_recall_at(yte, p_te, k), 3),
        'precision_at_k': round(_precision_at(yte, p_te, k), 3),
        'baseline': {'rule': base_name, 'recall_at_k': round(_recall_at(yte, base_score, k), 3),
                     'precision_at_k': round(_precision_at(yte, base_score, k), 3), 'auc': round(roc_auc_score(yte, base_score), 3)},
        'gbm_auc': round(roc_auc_score(yte, g_te), 3),
        'bands_on_test': {
            'high': {a: round(b, 3) if isinstance(b, float) else b for a, b in _rates(yte, (p_te >= high).astype(int)).items()},
            'watch_or_high': {a: round(b, 3) if isinstance(b, float) else b for a, b in _rates(yte, (p_te >= medium).astype(int)).items()},
        },
        'prevalence_test': round(float(yte.mean()), 3),
        'calibration': _calibration(yte, p_te),
    }
    beats_baseline = metrics['recall_at_k'] > metrics['baseline']['recall_at_k']

    # Fairness on both held-out years (more students, so chance differences are not mistaken for bias).
    held = pd.concat([sp.valid, sp.test])
    y_h = held[spec.label].to_numpy(int)
    flag = (lr.predict_proba((_matrix(held, used, fill) - mean) / std)[:, 1] >= medium).astype(int)
    fairness = []
    for attr, groups in (('gender', {'Female': held.gender == 'F', 'Male': held.gender == 'M'}),
                         ('grade band', {'Grades 7-9': held.grade <= 9, 'Grades 10-12': held.grade >= 10})):
        rows = {g: _rates(y_h[m.to_numpy()], flag[m.to_numpy()]) for g, m in groups.items()}
        (a, ra), (b, rb) = rows.items()
        recall_gap = abs(ra['recall'] - rb['recall'])
        fpr_gap = abs(ra['false_positive_rate'] - rb['false_positive_rate'])
        z_recall = recall_gap / max(1e-9, _se(ra['recall'], ra['positives'], rb['recall'], rb['positives']))
        z_fpr = fpr_gap / max(1e-9, _se(ra['false_positive_rate'], ra['n'] - ra['positives'], rb['false_positive_rate'], rb['n'] - rb['positives']))
        fairness.append({
            'attribute': attr, 'evaluated_on_years': sorted(int(y) for y in held.year.unique()),
            'groups': {g: {k2: round(v, 3) if isinstance(v, float) else v for k2, v in r.items()} for g, r in rows.items()},
            'recall_gap': round(recall_gap, 3), 'fpr_gap': round(fpr_gap, 3),
            'recall_gap_z': round(z_recall, 2), 'fpr_gap_z': round(z_fpr, 2),
            'needs_review': bool((recall_gap > FAIRNESS_GAP and z_recall > FAIRNESS_Z) or (fpr_gap > FAIRNESS_GAP and z_fpr > FAIRNESS_Z)),
        })

    coefs = lr.coef_[0]
    return {
        'id': spec.id, 'code': spec.code, 'name': spec.name, 'question': spec.question,
        'version': datetime.now(timezone.utc).strftime('%Y.%m.%d'),
        'trained_at': datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        'data_source': data_source,
        'algorithm': 'Standardised logistic regression (L2, C=1.0)',
        'label': spec.label,
        'audience': list(spec.audience),
        'shown_as': spec.shown_as,
        'training': {'years': sorted(int(y) for y in sp.train.year.unique()), 'n': int(len(ytr)), 'positives': int(ytr.sum())},
        'threshold_year': int(sp.valid.year.iloc[0]), 'test_year': int(sp.test.year.iloc[0]),
        'intercept': float(lr.intercept_[0]),
        'features': [{
            'key': key, 'label': FEATURES[key].label, 'description': FEATURES[key].description,
            'mean': float(mean[i]), 'std': float(std[i]), 'coef': float(coefs[i]), 'fill': fill[key],
        } for i, key in enumerate(used)],
        'excluded_features': dropped,
        'bands': {'high': round(high, 4), 'watch': round(medium, 4)},
        'metrics': metrics,
        'beats_baseline': beats_baseline,
        'fairness': fairness,
        'approved_for_use': bool(beats_baseline and not any(f['needs_review'] for f in fairness)),
    }


def score(model: dict, rows: pd.DataFrame) -> pd.DataFrame:
    """Score rows with an exported model exactly as the app and the database job do."""
    z = np.column_stack([
        (rows[f['key']].fillna(f['fill']).to_numpy(float) - f['mean']) / f['std'] for f in model['features']
    ])
    coefs = np.array([f['coef'] for f in model['features']])
    contrib = z * coefs
    logit = model['intercept'] + contrib.sum(axis=1)
    p = 1 / (1 + np.exp(-logit))
    band = np.where(p >= model['bands']['high'], 'high', np.where(p >= model['bands']['watch'], 'watch', 'low'))
    keys = [f['key'] for f in model['features']]
    reasons = [[keys[j] for j in np.argsort(-c)[:3] if c[j] > 0.05] for c in contrib]
    return pd.DataFrame({'probability': p.round(4), 'band': band, 'reasons': reasons}, index=rows.index)


def parity_cases(model: dict, rows: pd.DataFrame, n: int = 25) -> list[dict]:
    sample = rows.sample(n=min(n, len(rows)), random_state=1)
    scored = score(model, sample)
    out = []
    for (_, r), (_, s) in zip(sample.iterrows(), scored.iterrows()):
        out.append({
            'features': {f['key']: (None if (isinstance(r[f['key']], float) and math.isnan(r[f['key']])) else float(r[f['key']])) for f in model['features']},
            'probability': float(s.probability), 'band': s.band, 'reasons': s.reasons,
        })
    return out


def model_card(m: dict) -> str:
    met = m['metrics']; b = met['baseline']
    lines = [
        f"# Model card: {m['name']} ({m['code']})", '',
        f"**Question:** {m['question']}  ",
        f"**Version:** {m['version']} · trained {m['trained_at']}  ",
        f"**Data:** {m['data_source']}  ",
        f"**Algorithm:** {m['algorithm']}  ",
        f"**Who sees it:** {', '.join(m['audience'])} — {m['shown_as']}  ",
        f"**Approved for use:** {'Yes' if m['approved_for_use'] else 'No — see below'}", '',
        '## Purpose and limits',
        '- Opens a conversation with a named staff member; it never decides promotion, admission, discipline or fees.',
        '- Students and parents never see a risk score.',
        '- Trained on simulated history until the school has a full year of its own records; retrain then.' if 'Simulated' in m['data_source'] else '- Retrain every term.',
        '', '## Inputs (and how strongly each pushes risk up or down)',
        '| Feature | Effect per 1 std | Description |', '| --- | --- | --- |',
        *[f"| {f['label']} | {f['coef']:+.2f} | {f['description']} |" for f in sorted(m['features'], key=lambda x: -abs(x['coef']))],
        *(['', '**Removed during training:** ' + '; '.join(f"{d['label']} — {d['reason']}" for d in m['excluded_features'])] if m['excluded_features'] else []),
        '', f"## Performance on {m['test_year']} (held-out year)",
        f"| Measure | Model | Rule baseline |", '| --- | --- | --- |',
        f"| Cases caught when following up the top {met['caseload_share']:.0%} ({met['flagged_k']} students) | {met['recall_at_k']:.0%} | {b['recall_at_k']:.0%} |",
        f"| Of those followed up, truly at risk | {met['precision_at_k']:.0%} | {b['precision_at_k']:.0%} |",
        f"| AUC | {met['auc']} | {b['auc']} |",
        f"| Brier score (lower is better) | {met['brier']} | — |",
        '', f"Baseline rule: {b['rule']}. Gradient-boosted comparison AUC: {met['gbm_auc']}"
        + (' — not clearly better, so the explainable model is used.' if met['gbm_auc'] - met['auc'] <= 0.02 else ' — clearly better; consider it once explanations are available for it.'),
        '', '## Risk bands',
        f"- **High** (probability ≥ {m['bands']['high']:.2f}): catches {met['bands_on_test']['high']['recall']:.0%} of cases; {met['bands_on_test']['high']['precision']:.0%} of flagged students truly at risk.",
        f"- **Watch** (≥ {m['bands']['watch']:.2f}): together with High catches {met['bands_on_test']['watch_or_high']['recall']:.0%} of cases.",
        '', '## Fairness check (Watch or High)',
        '| Attribute | Groups | Recall gap (z) | False-positive gap (z) | Review needed |', '| --- | --- | --- | --- | --- |',
        *[f"| {f['attribute']} | {', '.join(f['groups'])} | {f['recall_gap']:.3f} ({f['recall_gap_z']}) | {f['fpr_gap']:.3f} ({f['fpr_gap_z']}) | {'Yes' if f['needs_review'] else 'No'} |" for f in m['fairness']],
        '', f"Checked on the held-out years {', '.join(map(str, m['fairness'][0]['evaluated_on_years']))}. A gap is reviewed when it is over 5 points and statistically reliable (z > 1.96).", 'Gender and grade are never model inputs; they are used only for this check.', '',
    ]
    return '\n'.join(lines)


def save(model: dict, folder) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"{model['id']}.json").write_text(json.dumps(model, indent=2))
    (folder / f"{model['id']}.md").write_text(model_card(model))
