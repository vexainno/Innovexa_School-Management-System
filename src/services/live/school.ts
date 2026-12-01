/** School configuration: profile, validated settings, modules, academic years and terms. */
import { db } from '@/lib/supabase';
import { unwrap } from '@/lib/errors';

export interface SchoolProfile {
  id: string;
  name: string;
  short_name: string | null;
  motto: string | null;
  logo_path: string | null;
  address: string | null;
  city: string | null;
  region: string | null;
  country_code: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  registration_no: string | null;
  ministry_name: string | null;
  timezone: string;
  currency_code: string;
  locale: string;
}
export type SchoolProfileInput = Omit<SchoolProfile, 'id'>;

export interface Branding { name?: string; short_name?: string | null; motto?: string | null; logo_path?: string | null }

export interface Term {
  id: string; academic_year_id: string; parent_term_id: string | null; name: string;
  kind: 'semester' | 'term' | 'marking_period' | 'quarter'; sequence: number; starts_on: string; ends_on: string;
}
export interface AcademicYear {
  id: string; name: string; starts_on: string; ends_on: string; status: 'planned' | 'active' | 'closed';
  activated_at: string | null; closed_at: string | null; terms: Term[];
}

export interface ModuleRow { id: string; key: string; name: string; is_core: boolean; enabled: boolean; sort_order: number }

/** Public: shown on the sign-in page before anyone signs in. */
export async function getBranding(): Promise<Branding> {
  return unwrap(await db().rpc('get_school_branding')) ?? {};
}

export function logoUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return db().storage.from('branding').getPublicUrl(path).data.publicUrl;
}

export async function getSchoolProfile(): Promise<SchoolProfile | null> {
  return unwrap(await db().from('school_profile').select('*').maybeSingle());
}

export async function saveSchoolProfile(input: SchoolProfileInput, id: string | null): Promise<void> {
  const q = id ? db().from('school_profile').update(input).eq('id', id) : db().from('school_profile').insert(input);
  unwrap(await q);
}

export async function getSettings(): Promise<Record<string, unknown>> {
  const rows = unwrap(await db().from('school_settings').select('key, value')) as { key: string; value: unknown }[];
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export async function saveSetting(key: string, value: unknown): Promise<void> {
  unwrap(await db().from('school_settings').upsert({ key, value }, { onConflict: 'key' }));
}

export async function listModules(): Promise<ModuleRow[]> {
  return unwrap(await db().from('modules').select('id, key, name, is_core, enabled, sort_order').order('sort_order'));
}

export async function setModuleEnabled(id: string, enabled: boolean): Promise<void> {
  unwrap(await db().from('modules').update({ enabled }).eq('id', id));
}

export async function listAcademicYears(): Promise<AcademicYear[]> {
  const rows = unwrap(await db().from('academic_years')
    .select('id, name, starts_on, ends_on, status, activated_at, closed_at, terms(id, academic_year_id, parent_term_id, name, kind, sequence, starts_on, ends_on)')
    .order('starts_on', { ascending: false })) as AcademicYear[];
  return rows.map((y) => ({ ...y, terms: [...(y.terms ?? [])].sort((a, b) => a.starts_on.localeCompare(b.starts_on)) }));
}

export async function createAcademicYear(input: { name: string; starts_on: string; ends_on: string }): Promise<void> {
  unwrap(await db().from('academic_years').insert(input));
}

export async function deleteAcademicYear(id: string): Promise<void> {
  unwrap(await db().from('academic_years').delete().eq('id', id));
}

export async function addTerm(input: Omit<Term, 'id' | 'parent_term_id'> & { parent_term_id?: string | null }): Promise<void> {
  unwrap(await db().from('terms').insert(input));
}

export async function deleteTerm(id: string): Promise<void> {
  unwrap(await db().from('terms').delete().eq('id', id));
}

export async function activateAcademicYear(id: string): Promise<void> {
  unwrap(await db().rpc('activate_academic_year', { p_academic_year_id: id }));
}
