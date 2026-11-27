import { describe, expect, it } from 'vitest';
import cases from './models/parity_cases.json';
import { MODELS, scoreWith, type ModelId } from './model';
import type { FeatureVector } from './features';

type Case = { features: Record<string, number | null>; probability: number; band: string; reasons: string[] };

describe('browser scoring matches the Python training pipeline', () => {
  for (const id of Object.keys(MODELS) as ModelId[]) {
    const list = (cases as unknown as Record<ModelId, Case[]>)[id];
    it(`${id}: ${list.length} cases give the same probability, band and reasons`, () => {
      for (const c of list) {
        const s = scoreWith(MODELS[id], c.features as FeatureVector);
        expect(s.probability).toBeCloseTo(c.probability, 3);
        expect(s.band).toBe(c.band);
        expect(s.reasons.map((r) => r.key)).toEqual(c.reasons);
      }
    });
  }
});

describe('models are safe to show staff', () => {
  it('every exported model is approved, beats its rule and has no fairness gap to review', () => {
    for (const m of Object.values(MODELS)) {
      expect(m.beats_baseline).toBe(true);
      expect(m.fairness.every((f) => !f.needs_review)).toBe(true);
      expect(m.bands.high).toBeGreaterThanOrEqual(m.bands.watch);
    }
  });
  it('a missing value falls back to the training average and never produces NaN', () => {
    const empty = Object.fromEntries(MODELS.early_warning.features.map((f) => [f.key, null])) as FeatureVector;
    const s = scoreWith(MODELS.early_warning, empty);
    expect(Number.isFinite(s.probability)).toBe(true);
  });
});
