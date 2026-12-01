import { useEffect, useMemo, useState } from 'react';
import { Card, Field, Header, Notice, Pill } from '@/components/kit';
import { AsyncState, FormFeedback } from '@/components/live/AsyncState';
import { useAuth } from '@/context/AuthContext';
import { useMutation, useQuery } from '@/lib/useQuery';
import { cleanForm } from '@/lib/format';
import { invalidateBranding } from '@/features/school/useBranding';
import { validateProfile } from './validation';
import {
  getSchoolProfile, getSettings, listModules, saveSchoolProfile, saveSetting, setModuleEnabled,
  type SchoolProfile, type SchoolProfileInput,
} from '@/services/live/school';

const EMPTY: SchoolProfileInput = {
  name: '', short_name: null, motto: null, logo_path: null, address: null, city: null, region: null, country_code: null,
  phone: null, email: null, website: null, registration_no: null, ministry_name: null, timezone: 'UTC', currency_code: 'USD', locale: 'en',
};

function timezones(): string[] {
  try { return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf('timeZone'); } catch { return ['UTC']; }
}

function ProfileForm({ profile, canEdit }: { profile: SchoolProfile | null; canEdit: boolean }) {
  const [form, setForm] = useState<SchoolProfileInput>(() => (profile ? { ...EMPTY, ...profile } : EMPTY));
  const [invalid, setInvalid] = useState<string | null>(null);
  const zones = useMemo(timezones, []);
  const save = useMutation((input: SchoolProfileInput) => saveSchoolProfile(input, profile?.id ?? null), {
    successMessage: 'School profile saved.', onSuccess: invalidateBranding,
  });
  const set = (k: keyof SchoolProfileInput) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  const text = (k: keyof SchoolProfileInput, label: string, hint?: string) => (
    <Field label={label} hint={hint}><input className="input" value={(form[k] as string | null) ?? ''} onChange={set(k)} disabled={!canEdit} /></Field>
  );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Send only editable columns (never id or timestamps).
    const editable = Object.fromEntries(Object.keys(EMPTY).map((k) => [k, form[k as keyof SchoolProfileInput]])) as SchoolProfileInput;
    const input = cleanForm({ ...editable, currency_code: form.currency_code.toUpperCase(), country_code: form.country_code?.toUpperCase() ?? null });
    const problem = validateProfile({ ...input, name: input.name ?? '', currency_code: input.currency_code ?? '' });
    setInvalid(problem);
    if (problem) return;
    await save.run(input);
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div className="grid sm:grid-cols-2 gap-4">
        {text('name', 'School name *')}
        {text('short_name', 'Short name')}
        {text('motto', 'Motto')}
        {text('registration_no', 'Registration number')}
        {text('ministry_name', 'Ministry / authority', 'Shown on report-card headers')}
        {text('website', 'Website')}
        {text('address', 'Address')}
        {text('city', 'City')}
        {text('region', 'Region / county')}
        {text('country_code', 'Country code', 'ISO 3166, e.g. LR')}
        {text('phone', 'Phone')}
        {text('email', 'Email')}
        <Field label="Timezone *">
          <select className="input" value={form.timezone} onChange={set('timezone')} disabled={!canEdit}>
            {zones.map((z) => <option key={z} value={z}>{z}</option>)}
          </select>
        </Field>
        {text('currency_code', 'Currency *', 'ISO 4217, e.g. USD or LRD')}
      </div>
      {(invalid || save.error || save.success) && <FormFeedback error={invalid ? { code: 'invalid', message: invalid } : save.error} success={save.success} />}
      {canEdit && <button type="submit" className="btn-primary" disabled={save.busy}>{save.busy ? 'Saving…' : profile ? 'Save changes' : 'Create school profile'}</button>}
    </form>
  );
}

function OperationalSettings({ canEdit }: { canEdit: boolean }) {
  const settings = useQuery(getSettings, []);
  const update = useMutation(saveSetting, { successMessage: 'Setting saved.', onSuccess: () => settings.reload() });
  return (
    <AsyncState query={settings}>
      {(s) => (
        <div className="space-y-5">
          <fieldset disabled={!canEdit || update.busy}>
            <legend className="label">Student attendance is taken</legend>
            <div className="flex flex-wrap gap-4 mt-1">
              {([['daily', 'Once per day'], ['per_period', 'In every lesson period']] as const).map(([v, label]) => (
                <label key={v} className="flex items-center gap-2 text-sm text-navy-700">
                  <input type="radio" name="attendance-mode" checked={(s['attendance.mode'] ?? 'daily') === v} onChange={() => update.run('attendance.mode', v)} /> {label}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="flex items-center gap-2 text-sm text-navy-700">
            <input type="checkbox" disabled={!canEdit || update.busy} checked={s['communication.parent_teacher_messaging'] === true}
              onChange={(e) => update.run('communication.parent_teacher_messaging', e.target.checked)} />
            Allow parents and teachers to message each other
          </label>
          <FormFeedback error={update.error} success={update.success} />
        </div>
      )}
    </AsyncState>
  );
}

function ModulesCard({ canEdit }: { canEdit: boolean }) {
  const modules = useQuery(listModules, []);
  const toggle = useMutation(setModuleEnabled, { onSuccess: () => modules.reload() });
  return (
    <AsyncState query={modules}>
      {(rows) => (
        <div className="space-y-2">
          <ul className="divide-y divide-navy-50">
            {rows.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 py-2.5">
                <span className="text-sm text-navy-800">{m.name} {m.is_core && <Pill tone="muted">Core</Pill>}</span>
                <label className="flex items-center gap-2 text-sm text-navy-600">
                  <input type="checkbox" checked={m.enabled} disabled={m.is_core || !canEdit || toggle.busy} onChange={(e) => toggle.run(m.id, e.target.checked)} />
                  {m.enabled ? 'On' : 'Off'}
                </label>
              </li>
            ))}
          </ul>
          <FormFeedback error={toggle.error} />
        </div>
      )}
    </AsyncState>
  );
}

export function SchoolSettingsPage() {
  const { can } = useAuth();
  const canEdit = can('school.configure');
  const profile = useQuery(getSchoolProfile, []);
  const [key, setKey] = useState(0);
  useEffect(() => { if (profile.status === 'success') setKey((k) => k + 1); }, [profile.status]);

  return (
    <div className="space-y-6">
      <Header title="School profile and settings" subtitle="These details identify the school on screens, documents and report cards." />
      {!canEdit && <Notice>You can view these settings. Changing them requires the “school configuration” permission.</Notice>}
      <Card title="School profile">
        <AsyncState query={profile}>{(p) => <ProfileForm key={key} profile={p} canEdit={canEdit} />}</AsyncState>
      </Card>
      <div className="grid lg:grid-cols-2 gap-6">
        <Card title="Attendance and communication"><OperationalSettings canEdit={canEdit} /></Card>
        <Card title="Modules" subtitle="Switch off modules the school does not use. Core modules are always on."><ModulesCard canEdit={canEdit} /></Card>
      </div>
    </div>
  );
}
