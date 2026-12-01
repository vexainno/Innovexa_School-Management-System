/** Staff and student records. Row visibility is decided by RLS for the signed-in user. */
import { callFunction, db } from '@/lib/supabase';
import { unwrap } from '@/lib/errors';

export type StaffCategory = 'teaching' | 'administration' | 'support';
export type EmploymentStatus = 'active' | 'on_leave' | 'suspended' | 'left';

export interface StaffRecord {
  id: string;
  profile_id: string | null;
  staff_no: string;
  first_name: string;
  last_name: string;
  other_names: string | null;
  gender: 'M' | 'F' | null;
  email: string | null;
  phone: string | null;
  position: string | null;
  staff_category: StaffCategory;
  employment_status: EmploymentStatus;
  hired_on: string | null;
}
export type StaffInput = Omit<StaffRecord, 'id' | 'profile_id'>;

const STAFF_COLUMNS = 'id, profile_id, staff_no, first_name, last_name, other_names, gender, email, phone, position, staff_category, employment_status, hired_on';

export async function listStaff(): Promise<StaffRecord[]> {
  return unwrap(await db().from('staff').select(STAFF_COLUMNS).order('last_name').order('first_name'));
}

export async function createStaff(input: StaffInput): Promise<void> {
  unwrap(await db().from('staff').insert(input));
}

export async function updateStaff(id: string, input: Partial<StaffInput>): Promise<void> {
  unwrap(await db().from('staff').update(input).eq('id', id));
}

export interface StudentListItem {
  id: string;
  profile_id: string | null;
  student_no: string;
  first_name: string;
  last_name: string;
  gender: 'M' | 'F' | null;
  status: 'active' | 'transferred' | 'withdrawn' | 'graduated';
  /** Current class, from the active enrollment (if any). */
  className: string | null;
}

interface StudentRow extends Omit<StudentListItem, 'className'> {
  enrollments: { status: string; class_sections: { name: string; display_name: string | null; grade_levels: { name: string } | null } | null }[];
}

export async function listStudents(): Promise<StudentListItem[]> {
  const rows = unwrap(await db().from('students')
    .select('id, profile_id, student_no, first_name, last_name, gender, status, enrollments(status, class_sections(name, display_name, grade_levels(name)))')
    .order('last_name').order('first_name')) as unknown as StudentRow[];
  return rows.map(({ enrollments, ...s }) => {
    const current = enrollments?.find((e) => e.status === 'active')?.class_sections;
    const className = current ? current.display_name ?? `${current.grade_levels?.name ?? ''} ${current.name}`.trim() : null;
    return { ...s, className };
  });
}

/** Creates a login for an existing record and returns the one-time activation code. */
export async function inviteAccount(accountType: 'staff' | 'student' | 'guardian', recordId: string, email?: string) {
  return callFunction<{ profile_id: string; activation: { activation_id: string; code: string; expires_at: string } }>(
    'invite-user', { account_type: accountType, record_id: recordId, email: email || undefined },
  );
}
