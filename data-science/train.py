"""Train every InnosysEdu model and export it for the web app and the database job.

    python train.py                       # simulated history (first deployment)
    python train.py --data history.csv    # a school's own records (see README for the columns)

Writes models/<id>.json and models/<id>.md (model card), copies the JSON into
../src/analytics/models/ for the web app, and writes parity cases the app's tests replay.
"""
from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path

import pandas as pd

from innosys_ds.features import MODELS
from innosys_ds.modeling import parity_cases, save, train_model
from innosys_ds.synthetic import generate

HERE = Path(__file__).parent
APP_MODELS = HERE.parent / 'src' / 'analytics' / 'models'


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--data', type=Path, help='CSV of student-year records with features and outcomes')
    ap.add_argument('--out', type=Path, default=HERE / 'models')
    ap.add_argument('--no-app-copy', action='store_true', help='do not copy the models into the web app')
    args = ap.parse_args()

    if args.data:
        df = pd.read_csv(args.data)
        source = f'School records ({args.data.name}, {len(df)} student-years)'
    else:
        df = generate()
        source = f'Simulated history ({len(df)} student-years, 4 schools, {df.year.min()}-{df.year.max()})'

    parity = {}
    for model_id in MODELS:
        m = train_model(df, model_id, source)
        save(m, args.out)
        parity[model_id] = parity_cases(m, df[df.year == m['test_year']])
        met = m['metrics']
        print(f"{m['code']} {m['name']}: AUC {met['auc']}, catches {met['recall_at_k']:.0%} "
              f"vs baseline {met['baseline']['recall_at_k']:.0%} following up k={met['flagged_k']}; "
              f"fairness review: {'needed' if any(f['needs_review'] for f in m['fairness']) else 'not needed'}; "
              f"approved: {m['approved_for_use']}")
    (args.out / 'parity_cases.json').write_text(json.dumps(parity, indent=1))

    if not args.no_app_copy:
        APP_MODELS.mkdir(parents=True, exist_ok=True)
        for model_id in MODELS:
            shutil.copy(args.out / f'{model_id}.json', APP_MODELS / f'{model_id}.json')
        shutil.copy(args.out / 'parity_cases.json', APP_MODELS / 'parity_cases.json')
        print(f'Copied models into {APP_MODELS.relative_to(HERE.parent)}')


if __name__ == '__main__':
    main()
