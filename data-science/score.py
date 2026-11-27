"""Score a feature table with the exported models (the nightly job of the live system).

    python score.py --input student_features.csv --out student_risk.csv

The input has one row per student with a student_id column and the feature columns listed in
innosys_ds/features.py; in production it is the analytics.student_features view, and the app's
"Export feature table" button produces the same file.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import pandas as pd

from innosys_ds.modeling import score

HERE = Path(__file__).parent


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--input', type=Path, required=True)
    ap.add_argument('--out', type=Path, required=True)
    ap.add_argument('--models', type=Path, default=HERE / 'models')
    args = ap.parse_args()

    rows = pd.read_csv(args.input, encoding='utf-8-sig')  # the app's export starts with a BOM so Excel opens it correctly
    out = []
    for path in sorted(args.models.glob('*.json')):
        if path.name == 'parity_cases.json':
            continue
        model = json.loads(path.read_text())
        needed = [f['key'] for f in model['features']]
        if not set(needed) <= set(rows.columns):
            print(f"Skipping {model['id']}: missing columns {sorted(set(needed) - set(rows.columns))}")
            continue
        s = score(model, rows)
        out.append(pd.DataFrame({
            'student_id': rows['student_id'], 'model_id': model['id'], 'model_version': model['version'],
            'probability': s.probability, 'band': s.band, 'reasons': s.reasons.map(lambda r: '|'.join(r)),
        }))
    pd.concat(out).to_csv(args.out, index=False)
    print(f'Wrote {sum(len(x) for x in out)} scores to {args.out}')


if __name__ == '__main__':
    main()
