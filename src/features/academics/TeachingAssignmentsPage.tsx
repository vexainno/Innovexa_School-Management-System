import { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Card, Dialog, Field, Header, Notice, Table } from '@/components/kit';
import { AsyncState, FormFeedback } from '@/components/live/AsyncState';
import { useAuth } from '@/context/AuthContext';
import { useMutation, useQuery } from '@/lib/useQuery';
import {
  addAssignment, listAssignments, listSections, listSubjects, listTeachers, removeAssignment, sectionLabel, type TeachingAssignment,
} from '@/services/live/academics';
import type { AcademicYear } from '@/services/live/school';
import { YearPicker } from './YearPicker';
import { useYearSelection } from './useYearSelection';

function AssignDialog({ year, presetSection, onClose, onDone }: { year: AcademicYear; presetSection: string; onClose: () => void; onDone: () => void }) {
  const options = useQuery(async () => {
    const [sections, subjects, teachers] = await Promise.all([listSections(year.id), listSubjects(), listTeachers()]);
    return { sections, subjects: subjects.filter((s) => s.is_active), teachers };
  }, [year.id]);
  const [f, setF] = useState({ class_section_id: presetSection, subject_id: '', staff_id: '', assignment_role: 'subject_teacher' as 'subject_teacher' | 'co_teacher' });
  const add = useMutation(addAssignment, { onSuccess: () => { onDone(); onClose(); } });
  const ready = f.class_section_id && f.subject_id && f.staff_id;
  return (
    <Dialog open onClose={onClose} title={`Assign a teacher · ${year.name}`} footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button type="button" className="btn-primary" disabled={!ready || add.busy} onClick={() => void add.run({ academic_year_id: year.id, ...f })}>{add.busy ? 'Saving…' : 'Assign'}</button>
    </>}>
      <AsyncState query={options}>
        {({ sections, subjects, teachers }) => (
          <div className="space-y-4">
            <Field label="Class section">
              <select className="input" value={f.class_section_id} onChange={(e) => setF({ ...f, class_section_id: e.target.value })}>
                <option value="">Choose</option>
                {sections.map((s) => <option key={s.id} value={s.id}>{sectionLabel(s)}</option>)}
              </select>
            </Field>
            <Field label="Subject">
              <select className="input" value={f.subject_id} onChange={(e) => setF({ ...f, subject_id: e.target.value })}>
                <option value="">Choose</option>
                {subjects.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.code})</option>)}
              </select>
            </Field>
            <Field label="Teacher">
              <select className="input" value={f.staff_id} onChange={(e) => setF({ ...f, staff_id: e.target.value })}>
                <option value="">Choose</option>
                {teachers.map((t) => <option key={t.id} value={t.id}>{t.first_name} {t.last_name} ({t.staff_no})</option>)}
              </select>
            </Field>
            <Field label="Role">
              <select className="input" value={f.assignment_role} onChange={(e) => setF({ ...f, assignment_role: e.target.value as 'subject_teacher' | 'co_teacher' })}>
                <option value="subject_teacher">Subject teacher</option><option value="co_teacher">Co-teacher</option>
              </select>
            </Field>
            <p className="text-xs text-navy-500">The teacher can then see the students enrolled in this section and record their work, for this academic year only.</p>
            <FormFeedback error={add.error?.code === 'duplicate' ? { code: 'duplicate', message: 'This teacher is already assigned to this subject in this section.' } : add.error} />
          </div>
        )}
      </AsyncState>
    </Dialog>
  );
}

export function TeachingAssignmentsPage() {
  const { can } = useAuth();
  const { years, year, setSelected } = useYearSelection();
  const data = useQuery(async () => {
    if (!year) return { assignments: [] as TeachingAssignment[], sections: [] };
    const [assignments, sections] = await Promise.all([listAssignments(year.id), listSections(year.id)]);
    return { assignments, sections };
  }, [year?.id]);
  const [sectionFilter, setSectionFilter] = useState('');
  const [assigning, setAssigning] = useState(false);
  const remove = useMutation(removeAssignment, { onSuccess: data.reload });
  const closed = year?.status === 'closed';
  const canEdit = can('teaching_assignment.manage') && !closed;

  const rows = useMemo(() => (data.status === 'success'
    ? data.data.assignments.filter((a) => !sectionFilter || a.class_section_id === sectionFilter) : []), [data, sectionFilter]);

  return (
    <div className="space-y-6">
      <Header title="Teaching assignments" subtitle="Who teaches which subject in which section. A teacher sees only the students of their assigned sections."
        action={canEdit && <button type="button" className="btn-primary" onClick={() => setAssigning(true)}><Plus className="w-4 h-4" /> Assign teacher</button>} />
      <AsyncState query={years} isEmpty={(y) => y.length === 0} empty="Create an academic year first (Academic Years and Terms).">
        {(list) => (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-4">
              <YearPicker years={list} year={year} onChange={(id) => { setSelected(id); setSectionFilter(''); }} />
              {data.status === 'success' && (
                <label className="flex items-center gap-2 text-sm">
                  <span className="text-navy-600">Section</span>
                  <select className="input py-2 text-sm w-auto" value={sectionFilter} onChange={(e) => setSectionFilter(e.target.value)}>
                    <option value="">All sections</option>
                    {data.data.sections.map((s) => <option key={s.id} value={s.id}>{sectionLabel(s)}</option>)}
                  </select>
                </label>
              )}
            </div>
            {closed && <Notice>This year is closed. Its teaching assignments are kept as a historical record.</Notice>}
            <FormFeedback error={remove.error} />
            <Card>
              <AsyncState query={data}>
                {() => (
                  <Table head={['Section', 'Subject', 'Teacher', 'Role', '']} empty={sectionFilter ? 'No teachers assigned to this section yet.' : 'No teaching assignments in this year yet.'}>
                    {rows.map((a) => (
                      <tr key={a.id}>
                        <td className="font-medium text-navy-900">{a.section ? sectionLabel(a.section) : '—'}</td>
                        <td>{a.subject?.name ?? '—'}</td>
                        <td>{a.teacher ? `${a.teacher.first_name} ${a.teacher.last_name}` : '—'}</td>
                        <td>{a.assignment_role === 'co_teacher' ? 'Co-teacher' : 'Subject teacher'}</td>
                        <td>
                          {canEdit && (
                            <button type="button" className="btn-ghost text-xs text-error-600" disabled={remove.busy}
                              aria-label={`Remove ${a.teacher?.first_name ?? ''} from ${a.subject?.name ?? ''}`}
                              onClick={() => window.confirm('Remove this assignment? The teacher will no longer see these students.') && void remove.run(a.id)}><Trash2 className="w-3.5 h-3.5" /> Remove</button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </Table>
                )}
              </AsyncState>
            </Card>
          </div>
        )}
      </AsyncState>
      {assigning && year && <AssignDialog year={year} presetSection={sectionFilter} onClose={() => setAssigning(false)} onDone={data.reload} />}
    </div>
  );
}
