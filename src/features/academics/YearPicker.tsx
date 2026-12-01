import { Pill } from '@/components/kit';
import type { AcademicYear } from '@/services/live/school';

export function YearPicker({ years, year, onChange }: { years: AcademicYear[]; year: AcademicYear | null; onChange: (id: string) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-navy-600">Academic year</span>
      <select className="input py-2 text-sm w-auto" value={year?.id ?? ''} onChange={(e) => onChange(e.target.value)}>
        {years.map((y) => <option key={y.id} value={y.id}>{y.name} ({y.status})</option>)}
      </select>
      {year && <Pill tone={year.status === 'active' ? 'success' : year.status === 'closed' ? 'muted' : 'navy'}>{year.status}</Pill>}
    </label>
  );
}
