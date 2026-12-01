import { useState } from 'react';
import { Copy, Pencil, Plus, Trash2 } from 'lucide-react';
import { Card, Dialog, Field, Header, Notice, Table } from '@/components/kit';
import { AsyncState, FormFeedback } from '@/components/live/AsyncState';
import { useAuth } from '@/context/AuthContext';
import { useMutation, useQuery } from '@/lib/useQuery';
import { validateSection } from '@/features/admin/validation';
import {
  copySections, deleteSection, listGradeLevels, listRooms, listSections, listTeachers, saveSection, sectionLabel, type ClassSection,
} from '@/services/live/academics';
import type { AcademicYear } from '@/services/live/school';
import { YearPicker } from './YearPicker';
import { useYearSelection } from './useYearSelection';

function SectionDialog({ year, section, onClose, onDone }: { year: AcademicYear; section: ClassSection | null; onClose: () => void; onDone: () => void }) {
  const options = useQuery(async () => {
    const [grades, rooms, teachers] = await Promise.all([listGradeLevels(), listRooms(), listTeachers()]);
    return { grades: grades.filter((g) => g.is_active || g.id === section?.grade_level_id), rooms: rooms.filter((r) => r.is_active || r.id === section?.room_id), teachers };
  }, []);
  const [f, setF] = useState({
    grade_level_id: section?.grade_level_id ?? '', name: section?.name ?? '', display_name: section?.display_name ?? '',
    room_id: section?.room_id ?? '', capacity: section?.capacity?.toString() ?? '', homeroom_staff_id: section?.homeroom_staff_id ?? '',
  });
  const [invalid, setInvalid] = useState<string | null>(null);
  const save = useMutation(saveSection, { onSuccess: () => { onDone(); onClose(); } });
  const submit = () => {
    const problem = validateSection(f);
    setInvalid(problem);
    if (problem) return;
    void save.run({
      academic_year_id: year.id, grade_level_id: f.grade_level_id, name: f.name.trim(), display_name: f.display_name.trim() || null,
      room_id: f.room_id || null, capacity: f.capacity.trim() ? Number(f.capacity) : null, homeroom_staff_id: f.homeroom_staff_id || null,
    }, section?.id);
  };
  return (
    <Dialog open onClose={onClose} title={`${section ? 'Edit' : 'New'} class section · ${year.name}`} wide footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button type="button" className="btn-primary" disabled={save.busy || options.status !== 'success'} onClick={submit}>{save.busy ? 'Saving…' : 'Save'}</button>
    </>}>
      <AsyncState query={options}>
        {({ grades, rooms, teachers }) => (
          <div className="grid sm:grid-cols-2 gap-4">
            <Field label="Grade level *">
              <select className="input" value={f.grade_level_id} onChange={(e) => setF({ ...f, grade_level_id: e.target.value })}>
                <option value="">Choose</option>
                {grades.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </Field>
            <Field label="Section name *" hint="e.g. A, B or Blue"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="Display name" hint="Optional; defaults to grade + section"><input className="input" value={f.display_name} onChange={(e) => setF({ ...f, display_name: e.target.value })} /></Field>
            <Field label="Capacity"><input className="input" inputMode="numeric" value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} /></Field>
            <Field label="Room">
              <select className="input" value={f.room_id} onChange={(e) => setF({ ...f, room_id: e.target.value })}>
                <option value="">None</option>
                {rooms.map((r) => <option key={r.id} value={r.id}>{r.code} · {r.name}</option>)}
              </select>
            </Field>
            <Field label="Homeroom teacher" hint="Sees the whole class roster">
              <select className="input" value={f.homeroom_staff_id} onChange={(e) => setF({ ...f, homeroom_staff_id: e.target.value })}>
                <option value="">None</option>
                {teachers.map((t) => <option key={t.id} value={t.id}>{t.first_name} {t.last_name} ({t.staff_no})</option>)}
              </select>
            </Field>
          </div>
        )}
      </AsyncState>
      <div className="mt-4"><FormFeedback error={invalid ? { code: 'invalid', message: invalid } : save.error} /></div>
    </Dialog>
  );
}

export function ClassSectionsPage() {
  const { can } = useAuth();
  const { years, year, setSelected } = useYearSelection();
  const sections = useQuery(() => (year ? listSections(year.id) : Promise.resolve([])), [year?.id]);
  const [editing, setEditing] = useState<ClassSection | 'new' | null>(null);
  const [copyFrom, setCopyFrom] = useState('');
  const remove = useMutation(deleteSection, { onSuccess: sections.reload });
  const copy = useMutation(async () => {
    const n = await copySections(copyFrom, year!.id);
    setCopyFrom('');
    return n;
  }, { successMessage: 'Sections copied. Assign homeroom and subject teachers for the new year.', onSuccess: sections.reload });

  const closed = year?.status === 'closed';
  const canEdit = can('academic_structure.manage') && !closed;

  return (
    <div className="space-y-6">
      <Header title="Classes and sections" subtitle="Sections belong to an academic year, so last year's classes stay exactly as they were."
        action={canEdit && <button type="button" className="btn-primary" onClick={() => setEditing('new')}><Plus className="w-4 h-4" /> New section</button>} />
      <AsyncState query={years} isEmpty={(y) => y.length === 0} empty="Create an academic year first (Academic Years and Terms).">
        {(list) => (
          <div className="space-y-4">
            <YearPicker years={list} year={year} onChange={setSelected} />
            {closed && <Notice>This year is closed. Its classes are kept as a historical record and cannot be changed.</Notice>}
            <FormFeedback error={remove.error?.code === 'in_use' ? { code: 'in_use', message: 'This section has enrollments or teaching assignments, so it cannot be deleted.' } : remove.error ?? copy.error} success={copy.success} />
            <Card>
              <AsyncState query={sections}>
                {(rows) => (
                  <>
                    {rows.length === 0 && canEdit && list.some((y) => y.id !== year?.id) && (
                      <div className="flex flex-wrap items-end gap-3 mb-4 rounded-lg bg-navy-50 p-4">
                        <Field label="Start from an earlier year's sections">
                          <select className="input py-2 text-sm" value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)}>
                            <option value="">Choose a year</option>
                            {list.filter((y) => y.id !== year?.id).map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
                          </select>
                        </Field>
                        <button type="button" className="btn-secondary" disabled={!copyFrom || copy.busy} onClick={() => void copy.run()}><Copy className="w-4 h-4" /> Copy sections</button>
                      </div>
                    )}
                    <Table head={['Section', 'Grade', 'Room', 'Capacity', 'Homeroom teacher', '']} empty="No sections in this year yet.">
                      {rows.map((s) => (
                        <tr key={s.id}>
                          <td className="font-medium text-navy-900">{sectionLabel(s)}</td>
                          <td>{s.grade?.name ?? '—'}</td>
                          <td>{s.room ? `${s.room.code} · ${s.room.name}` : '—'}</td>
                          <td>{s.capacity ?? '—'}</td>
                          <td>{s.homeroom ? `${s.homeroom.first_name} ${s.homeroom.last_name}` : <span className="text-navy-400">Not assigned</span>}</td>
                          <td>
                            {canEdit && (
                              <div className="flex justify-end gap-1">
                                <button type="button" className="btn-ghost text-xs" aria-label={`Edit ${sectionLabel(s)}`} onClick={() => setEditing(s)}><Pencil className="w-3.5 h-3.5" /> Edit</button>
                                <button type="button" className="btn-ghost text-xs text-error-600" aria-label={`Delete ${sectionLabel(s)}`} disabled={remove.busy}
                                  onClick={() => window.confirm(`Delete ${sectionLabel(s)}?`) && void remove.run(s.id)}><Trash2 className="w-3.5 h-3.5" /></button>
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </Table>
                  </>
                )}
              </AsyncState>
            </Card>
          </div>
        )}
      </AsyncState>
      {editing && year && <SectionDialog key={editing === 'new' ? 'new' : editing.id} year={year} section={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onDone={sections.reload} />}
    </div>
  );
}
