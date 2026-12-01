import { useEffect, useState } from 'react';
import { useQuery } from '@/lib/useQuery';
import { listAcademicYears, type AcademicYear } from '@/services/live/school';

/** Loads academic years and keeps a selected one (the active year by default). */
export function useYearSelection() {
  const years = useQuery(listAcademicYears, []);
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    if (years.status === 'success' && !selected) {
      const preferred = years.data.find((y) => y.status === 'active') ?? years.data.find((y) => y.status === 'planned') ?? years.data[0];
      if (preferred) setSelected(preferred.id);
    }
  }, [years, selected]);
  const year: AcademicYear | null = years.status === 'success' ? years.data.find((y) => y.id === selected) ?? null : null;
  return { years, year, setSelected };
}
