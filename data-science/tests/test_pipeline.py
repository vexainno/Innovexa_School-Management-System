import json
import math
from pathlib import Path

import numpy as np
import pytest

from innosys_ds.features import DIRECTION, FEATURES, MODELS
from innosys_ds.modeling import score, train_model
from innosys_ds.synthetic import generate

MODELS_DIR = Path(__file__).parent.parent / 'models'


@pytest.fixture(scope='module')
def data():
    return generate(n_schools=2, students_per_year=300, seed=3)


@pytest.fixture(scope='module')
def trained(data):
    return {m: train_model(data, m, 'test') for m in MODELS}


def test_simulated_history_is_realistic(data):
    assert 0.1 < data.failed_period.mean() < 0.4
    assert 0.02 < data.did_not_return.mean() < 0.15
    assert 0.1 < data.fee_default.mean() < 0.4
    assert data.att_rate_20.between(0, 1).all()
    assert data.prev_avg.isna().mean() > 0.05      # new students have no previous average


def test_every_feature_is_documented():
    for spec in MODELS.values():
        for key in spec.features:
            assert key in FEATURES and key in DIRECTION


def test_effects_point_the_right_way(trained):
    for m in trained.values():
        for f in m['features']:
            assert np.sign(f['coef']) in (0, DIRECTION[f['key']]), f"{m['id']}: {f['key']}"


def test_models_beat_their_rule_baseline(trained):
    for m in trained.values():
        assert m['metrics']['recall_at_k'] >= m['metrics']['baseline']['recall_at_k'] - 0.02
        assert m['metrics']['auc'] > 0.75


def test_high_band_is_stricter_than_watch(trained):
    for m in trained.values():
        assert m['bands']['high'] >= m['bands']['watch']


def test_scoring_matches_the_logistic_formula(trained, data):
    m = trained['early_warning']
    rows = data.head(50)
    s = score(m, rows)
    for i, (_, r) in enumerate(rows.iterrows()):
        z = sum(f['coef'] * ((r[f['key']] if not math.isnan(r[f['key']]) else f['fill']) - f['mean']) / f['std'] for f in m['features'])
        assert abs(s.probability.iloc[i] - 1 / (1 + math.exp(-(m['intercept'] + z)))) < 1e-3


def test_reasons_only_name_features_that_raise_risk(trained, data):
    m = trained['dropout']
    for reasons in score(m, data.head(200)).reasons:
        assert len(reasons) <= 3
        assert set(reasons) <= {f['key'] for f in m['features']}


def test_fairness_report_covers_gender_and_grade(trained):
    for m in trained.values():
        assert {f['attribute'] for f in m['fairness']} == {'gender', 'grade band'}


def test_protected_attributes_are_never_inputs():
    for spec in MODELS.values():
        assert 'gender' not in spec.features and 'grade' not in spec.features


@pytest.mark.skipif(not (MODELS_DIR / 'early_warning.json').exists(), reason='run train.py first')
def test_exported_models_have_what_the_app_needs():
    for mid in MODELS:
        m = json.loads((MODELS_DIR / f'{mid}.json').read_text())
        for key in ('intercept', 'features', 'bands', 'metrics', 'fairness', 'version', 'data_source', 'approved_for_use'):
            assert key in m
