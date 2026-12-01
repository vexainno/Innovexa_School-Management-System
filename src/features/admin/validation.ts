/**
 * Form validation for administration screens. These give immediate
 * feedback; the database enforces the same rules (constraints, triggers)
 * and its answer is always final.
 */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateProfile(f: { name: string; currency_code: string; country_code: string | null; email: string | null }): string | null {
  if (!f.name.trim()) return 'Enter the school name.';
  if (!/^[A-Z]{3}$/.test(f.currency_code)) return 'Currency must be a 3-letter ISO code, for example USD or LRD.';
  if (f.country_code && !/^[A-Z]{2}$/.test(f.country_code)) return 'Country must be a 2-letter ISO code, for example LR.';
  if (f.email && !EMAIL.test(f.email)) return 'Enter a valid email address.';
  return null;
}

export function validateDateRange(f: { name: string; starts_on: string; ends_on: string }, example = '2026/2027'): string | null {
  if (!f.name.trim()) return `Enter a name, for example ${example}.`;
  if (!f.starts_on || !f.ends_on) return 'Enter the start and end dates.';
  if (f.ends_on <= f.starts_on) return 'The end date must be after the start date.';
  return null;
}

export function validateTermInYear(
  term: { name: string; starts_on: string; ends_on: string },
  year: { name: string; starts_on: string; ends_on: string },
): string | null {
  const basic = validateDateRange(term, 'First Semester');
  if (basic) return basic;
  if (term.starts_on < year.starts_on || term.ends_on > year.ends_on) return `Term dates must fall within ${year.name}.`;
  return null;
}

export function validateStaff(f: { staff_no: string; first_name: string; last_name: string; email: string | null }): string | null {
  if (!f.staff_no?.trim()) return 'Enter the staff number.';
  if (!f.first_name?.trim() || !f.last_name?.trim()) return 'Enter the first and last name.';
  if (f.email && !EMAIL.test(f.email.trim())) return 'Enter a valid email address.';
  return null;
}

/** Password rules for activation (live mode matches the Auth server: 10+ characters, letters and digits). */
export function passwordProblem(password: string, confirm: string, live: boolean): string | null {
  const min = live ? 10 : 8;
  if (password.length < min) return `Use at least ${min} characters.`;
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'Use letters and at least one number.';
  if (password !== confirm) return 'The two passwords do not match.';
  return null;
}

/**
 * Retention period form. Returns the parsed number of months, or an error.
 * An empty period means "not configured"; a period always needs its basis.
 */
export function parseRetentionPolicy(months: string, basis: string): { months: number | null; error: string | null } {
  const m = months.trim();
  if (m === '') return { months: null, error: null };
  if (!/^\d+$/.test(m)) return { months: null, error: 'Enter the period as a whole number of months.' };
  const n = Number(m);
  if (n < 1 || n > 1200) return { months: null, error: 'The period must be between 1 and 1200 months.' };
  if (!basis.trim()) return { months: null, error: 'Record the school policy or legal basis for this period.' };
  return { months: n, error: null };
}

/** A run is confirmed by typing the number of records the preview showed. */
export function confirmsCount(typed: string, due: number): boolean {
  return typed.trim() !== '' && /^\d+$/.test(typed.trim()) && Number(typed.trim()) === due;
}

/** Shared checks for grade levels, subjects and rooms. Returns the first problem, or null. */
export function validateCatalogItem(kind: 'grade_levels' | 'subjects' | 'rooms', f: Record<string, string>): string | null {
  if (!f.code?.trim()) return 'Enter a code.';
  if (f.code.trim().length > 20) return 'Keep the code to 20 characters or fewer.';
  if (!f.name?.trim()) return 'Enter a name.';
  if (kind === 'grade_levels' && !/^\d{1,3}$/.test(f.sort_order?.trim() ?? '')) return 'Order must be a whole number (0–999); it sets the sequence of grades.';
  if (kind === 'rooms' && f.capacity?.trim() && (!/^\d+$/.test(f.capacity.trim()) || Number(f.capacity) < 1)) return 'Capacity must be a positive whole number.';
  return null;
}

/** Class section form. */
export function validateSection(f: { grade_level_id: string; name: string; capacity: string }): string | null {
  if (!f.grade_level_id) return 'Choose the grade level.';
  if (!f.name.trim()) return 'Enter the section name, for example A.';
  if (f.name.trim().length > 30) return 'Keep the section name to 30 characters or fewer.';
  if (f.capacity.trim() && (!/^\d+$/.test(f.capacity.trim()) || Number(f.capacity) < 1)) return 'Capacity must be a positive whole number.';
  return null;
}
