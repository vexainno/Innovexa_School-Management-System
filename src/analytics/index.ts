import { useMemo } from 'react';
import type { SchoolState, SchoolStudent } from '@/store/types';
import type { Role } from '@/types';
import { activeStudents, useSchool } from '@/store/store';
import { featureContext, FEATURE_KEYS, studentFeatures, type FeatureVector } from './features';
import { MODELS, scoreWith, type ModelId, type Score } from './model';

export * from './model';
export * from './features';
export * from './descriptive';

export interface StudentRisk { student: SchoolStudent; features: FeatureVector; scores: Partial<Record<ModelId, Score>> }

/** Which models each role may see (SRS 9.2 and 9.4: students and parents never see a score). */
export const MODEL_ACCESS: Record<ModelId, Role[]> = {
  early_warning: ['principal', 'vice_principal', 'academic_officer', 'counselor', 'dean', 'teacher'],
  dropout: ['principal', 'registrar', 'counselor'],
  fee_default: ['finance', 'principal'],
};

export const analyticsSettings = (s: SchoolState) => ({ predictive: true, disabledModels: [] as string[], ...s.analytics });
export const modelEnabled = (s: SchoolState, id: ModelId) => {
  const a = analyticsSettings(s);
  return a.predictive && !a.disabledModels.includes(id) && MODELS[id].approved_for_use;
};

export function computeRisks(s: SchoolState, students = activeStudents(s)): StudentRisk[] {
  const ctx = featureContext(s);
  const enabled = (Object.keys(MODELS) as ModelId[]).filter((id) => modelEnabled(s, id));
  return students.map((student) => {
    const features = studentFeatures(s, student, ctx);
    const scores: Partial<Record<ModelId, Score>> = {};
    for (const id of enabled) scores[id] = scoreWith(MODELS[id], features);
    return { student, features, scores };
  });
}

/** Scores for every active student, recomputed whenever the school's records change. */
export function useRisks(): { school: SchoolState; risks: StudentRisk[] } {
  const school = useSchool();
  const risks = useMemo(() => computeRisks(school), [school]);
  return { school, risks };
}

/** The feature table the backend job and the retraining script read (one row per student). */
export function featureTableCsv(risks: StudentRisk[]): string {
  const head = ['student_id', 'student_no', 'grade', 'section', 'gender', ...FEATURE_KEYS];
  const rows = risks.map((r) => [r.student.id, r.student.studentNo, r.student.grade, r.student.section, r.student.gender,
    ...FEATURE_KEYS.map((k) => { const v = r.features[k]; return v == null ? '' : String(Math.round(v * 10000) / 10000); })]);
  return [head, ...rows].map((r) => r.join(',')).join('\n');
}
