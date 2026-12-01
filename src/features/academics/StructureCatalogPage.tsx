import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Card, Dialog, Field, Header, Notice, Pill, Table, Tabs } from '@/components/kit';
import { AsyncState, FormFeedback } from '@/components/live/AsyncState';
import { useAuth } from '@/context/AuthContext';
import { useMutation, useQuery } from '@/lib/useQuery';
import { cleanForm } from '@/lib/format';
import { validateCatalogItem } from '@/features/admin/validation';
import { deleteCatalogItem, listGradeLevels, listRooms, listSubjects, saveCatalogItem } from '@/services/live/academics';

type Kind = 'grade_levels' | 'subjects' | 'rooms';
type Row = Record<string, string | number | boolean | null> & { id: string; is_active: boolean };

interface FieldDef { key: string; label: string; hint?: string; numeric?: boolean; required?: boolean }

const KINDS: Record<Kind, { label: string; singular: string; load: () => Promise<Row[]>; fields: FieldDef[]; columns: { key: string; label: string }[] }> = {
  grade_levels: {
    label: 'Grade levels', singular: 'grade level',
    load: listGradeLevels as unknown as () => Promise<Row[]>,
    fields: [
      { key: 'code', label: 'Code', required: true, hint: 'Short and stable, e.g. KG2 or G7' },
      { key: 'name', label: 'Name', required: true, hint: 'As the school writes it, e.g. Kindergarten 2 or Grade 7' },
      { key: 'short_name', label: 'Short name' },
      { key: 'stage', label: 'Stage', hint: 'e.g. Nursery, Primary, Junior High' },
      { key: 'sort_order', label: 'Order', numeric: true, required: true, hint: 'Sets the sequence used for promotion and lists' },
    ],
    columns: [{ key: 'sort_order', label: 'Order' }, { key: 'code', label: 'Code' }, { key: 'name', label: 'Name' }, { key: 'stage', label: 'Stage' }],
  },
  subjects: {
    label: 'Subjects', singular: 'subject',
    load: listSubjects as unknown as () => Promise<Row[]>,
    fields: [
      { key: 'code', label: 'Code', required: true }, { key: 'name', label: 'Name', required: true },
      { key: 'short_name', label: 'Short name' }, { key: 'description', label: 'Description' },
    ],
    columns: [{ key: 'code', label: 'Code' }, { key: 'name', label: 'Name' }, { key: 'short_name', label: 'Short name' }],
  },
  rooms: {
    label: 'Rooms', singular: 'room',
    load: listRooms as unknown as () => Promise<Row[]>,
    fields: [
      { key: 'code', label: 'Code', required: true }, { key: 'name', label: 'Name', required: true },
      { key: 'building', label: 'Building' }, { key: 'kind', label: 'Type', hint: 'e.g. classroom, laboratory' },
      { key: 'capacity', label: 'Capacity', numeric: true },
    ],
    columns: [{ key: 'code', label: 'Code' }, { key: 'name', label: 'Name' }, { key: 'building', label: 'Building' }, { key: 'capacity', label: 'Capacity' }],
  },
};

function ItemDialog({ kind, item, onClose, onDone }: { kind: Kind; item: Row | null; onClose: () => void; onDone: () => void }) {
  const def = KINDS[kind];
  const [form, setForm] = useState<Record<string, string>>(() =>
    Object.fromEntries(def.fields.map((f) => [f.key, item?.[f.key] == null ? '' : String(item[f.key])])));
  const [invalid, setInvalid] = useState<string | null>(null);
  const save = useMutation(saveCatalogItem, { onSuccess: () => { onDone(); onClose(); } });
  const submit = () => {
    const problem = validateCatalogItem(kind, form);
    setInvalid(problem);
    if (problem) return;
    const cleaned = cleanForm(form) as Record<string, string | null>;
    const input: Record<string, unknown> = { ...cleaned };
    for (const f of def.fields) if (f.numeric) input[f.key] = cleaned[f.key] == null ? null : Number(cleaned[f.key]);
    void save.run(kind, input, item?.id);
  };
  return (
    <Dialog open onClose={onClose} title={`${item ? 'Edit' : 'New'} ${def.singular}`} footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button type="button" className="btn-primary" disabled={save.busy} onClick={submit}>{save.busy ? 'Saving…' : 'Save'}</button>
    </>}>
      <form className="grid sm:grid-cols-2 gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {def.fields.map((f) => (
          <Field key={f.key} label={`${f.label}${f.required ? ' *' : ''}`} hint={f.hint}>
            <input className="input" inputMode={f.numeric ? 'numeric' : undefined} value={form[f.key]} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
          </Field>
        ))}
        <button type="submit" hidden />
      </form>
      <div className="mt-4"><FormFeedback error={invalid ? { code: 'invalid', message: invalid } : save.error} /></div>
    </Dialog>
  );
}

function Catalog({ kind, canEdit }: { kind: Kind; canEdit: boolean }) {
  const def = KINDS[kind];
  const rows = useQuery(def.load, [kind]);
  const [editing, setEditing] = useState<Row | 'new' | null>(null);
  const toggle = useMutation((r: Row) => saveCatalogItem(kind, { is_active: !r.is_active }, r.id), { onSuccess: rows.reload });
  const remove = useMutation((r: Row) => deleteCatalogItem(kind, r.id), { onSuccess: rows.reload });
  return (
    <Card title={def.label} action={canEdit && <button type="button" className="btn-primary text-sm" onClick={() => setEditing('new')}><Plus className="w-4 h-4" /> New {def.singular}</button>}>
      <FormFeedback error={toggle.error ?? (remove.error?.code === 'in_use'
        ? { code: 'in_use', message: `This ${def.singular} is used by other records, so it cannot be deleted. Mark it inactive instead.` }
        : remove.error)} />
      <AsyncState query={rows}>
        {(items) => (
          <Table head={[...def.columns.map((c) => c.label), 'Status', '']} empty={`No ${def.label.toLowerCase()} yet.`}>
            {items.map((r) => (
              <tr key={r.id}>
                {def.columns.map((c) => <td key={c.key} className={c.key === 'name' ? 'font-medium text-navy-900' : ''}>{r[c.key] == null || r[c.key] === '' ? '—' : String(r[c.key])}</td>)}
                <td><Pill tone={r.is_active ? 'success' : 'muted'}>{r.is_active ? 'Active' : 'Inactive'}</Pill></td>
                <td>
                  {canEdit && (
                    <div className="flex flex-wrap justify-end gap-1">
                      <button type="button" className="btn-ghost text-xs" aria-label={`Edit ${String(r.name)}`} onClick={() => setEditing(r)}><Pencil className="w-3.5 h-3.5" /> Edit</button>
                      <button type="button" className="btn-ghost text-xs" disabled={toggle.busy} onClick={() => void toggle.run(r)}>{r.is_active ? 'Deactivate' : 'Activate'}</button>
                      <button type="button" className="btn-ghost text-xs text-error-600" aria-label={`Delete ${String(r.name)}`} disabled={remove.busy}
                        onClick={() => window.confirm(`Delete ${String(r.name)}? This only works if nothing uses it.`) && void remove.run(r)}><Trash2 className="w-3.5 h-3.5" /></button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </AsyncState>
      {editing && <ItemDialog key={editing === 'new' ? 'new' : editing.id} kind={kind} item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onDone={rows.reload} />}
    </Card>
  );
}

export function StructureCatalogPage() {
  const { can } = useAuth();
  const canEdit = can('academic_structure.manage');
  const [tab, setTab] = useState<Kind>('grade_levels');
  return (
    <div className="space-y-6">
      <Header title="Grade levels, subjects and rooms" subtitle="The school's own structure. Names and order are configured here, never built into the software." />
      {!canEdit && <Notice>You can view the structure. Changing it requires the academic structure permission.</Notice>}
      <Tabs<Kind> value={tab} onChange={setTab} tabs={(Object.keys(KINDS) as Kind[]).map((k) => ({ id: k, label: KINDS[k].label }))} />
      <Catalog key={tab} kind={tab} canEdit={canEdit} />
    </div>
  );
}
