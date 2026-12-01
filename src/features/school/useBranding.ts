import { useEffect, useState } from 'react';
import { isLive } from '@/app/config';
import { useSchool } from '@/store/store';
import { getBranding, logoUrl } from '@/services/live/school';

export interface SchoolBranding { name: string; motto: string | null; logoUrl: string | null; loaded: boolean }

let cache: SchoolBranding | null = null;
const listeners = new Set<(b: SchoolBranding) => void>();

/** Reloads branding after the school profile changes. */
export function invalidateBranding() {
  cache = null;
  void fetchBranding();
}

async function fetchBranding() {
  try {
    const b = await getBranding();
    cache = { name: b.name ?? '', motto: b.motto ?? null, logoUrl: logoUrl(b.logo_path), loaded: true };
  } catch {
    // Branding is cosmetic; the product name is shown if it cannot load.
    cache = { name: '', motto: null, logoUrl: null, loaded: true };
  }
  listeners.forEach((l) => l(cache!));
}

/**
 * The school's name, motto and logo. Live mode reads the school database
 * (public RPC, works before sign-in); demo mode reads the sample school.
 */
export function useBranding(): SchoolBranding {
  const demo = useSchool();
  const [live, setLive] = useState<SchoolBranding>(cache ?? { name: '', motto: null, logoUrl: null, loaded: false });
  useEffect(() => {
    if (!isLive) return;
    listeners.add(setLive);
    if (!cache) void fetchBranding(); else setLive(cache);
    return () => { listeners.delete(setLive); };
  }, []);
  return isLive ? live : { name: demo.school.name, motto: demo.school.motto, logoUrl: null, loaded: true };
}
