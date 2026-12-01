/** Academic structure: grade levels, subjects, rooms, class sections, teaching assignments. */
import { db } from '@/lib/supabase';
import { unwrap } from '@/lib/errors';

export interface GradeLevel { id: string; code: string; name: string; short_name: string | null; stage: string | null; sort_order: number; is_active: boolean }
export interface Subject { id: string; code: string; name: string; short_name: string | null; description: string | null; is_active: boolean }
export interface Room { id: string; code: string; name: string; building: string | null; kind: string | null; capacity: number | null; is_active: boolean }

export type GradeLevelInput = Omit<GradeLevel, 'id'>;
export type SubjectInput = Omit<Subject, 'id'>;
export type RoomInput = Omit<Room, 'id'>;

export async function listGradeLevels(): Promise<GradeLevel[]> {
  return unwrap(await db().from('grade_levels').select('id, code, name, short_name, stage, sort_order, is_active').order('sort_order'));
}
export async function listSubjects(): Promise<Subject[]> {
  return unwrap(await db().from('subjects').select('id, code, name, short_name, description, is_active').order('name'));
}
export async function listRooms(): Promise<Room[]> {
  return unwrap(await db().from('rooms').select('id, code, name, building, kind, capacity, is_active').order('code'));
}

type CatalogTable = 'grade_levels' | 'subjects' | 'rooms';

/** Creates (no id) or updates a catalogue row. */
export async function saveCatalogItem(table: CatalogTable, input: Record<string, unknown>, id?: string): Promise<void> {
  unwrap(await (id ? db().from(table).update(input).eq('id', id) : db().from(table).insert(input)));
}
/** Deletes a catalogue row; the database refuses if it is in use (keep it and mark it inactive instead). */
export async function deleteCatalogItem(table: CatalogTable, id: string): Promise<void> {
  unwrap(await db().from(table).delete().eq('id', id));
}

export interface ClassSection {
  id: string;
  academic_year_id: string;
  grade_level_id: string;
  name: string;
  display_name: string | null;
  room_id: string | null;
  capacity: number | null;
  homeroom_staff_id: string | null;
  grade: { name: string; sort_order: number } | null;
  room: { code: string; name: string } | null;
  homeroom: { first_name: string; last_name: string } | null;
}
export type SectionInput = Pick<ClassSection, 'academic_year_id' | 'grade_level_id' | 'name' | 'display_name' | 'room_id' | 'capacity' | 'homeroom_staff_id'>;

export const sectionLabel = (s: Pick<ClassSection, 'display_name' | 'name' | 'grade'>) => s.display_name || `${s.grade?.name ?? ''} ${s.name}`.trim();

export async function listSections(yearId: string): Promise<ClassSection[]> {
  const rows = unwrap(await db().from('class_sections')
    .select('id, academic_year_id, grade_level_id, name, display_name, room_id, capacity, homeroom_staff_id, grade:grade_levels(name, sort_order), room:rooms(code, name), homeroom:staff!class_sections_homeroom_staff_id_fkey(first_name, last_name)')
    .eq('academic_year_id', yearId)) as unknown as ClassSection[];
  return rows.sort((a, b) => (a.grade?.sort_order ?? 0) - (b.grade?.sort_order ?? 0) || a.name.localeCompare(b.name));
}

export async function saveSection(input: SectionInput, id?: string): Promise<void> {
  unwrap(await (id ? db().from('class_sections').update(input).eq('id', id) : db().from('class_sections').insert(input)));
}
export async function deleteSection(id: string): Promise<void> {
  unwrap(await db().from('class_sections').delete().eq('id', id));
}
export async function copySections(fromYear: string, toYear: string): Promise<number> {
  return unwrap(await db().rpc('copy_class_sections', { p_from_year: fromYear, p_to_year: toYear })) as number;
}

export interface TeachingAssignment {
  id: string;
  class_section_id: string;
  subject_id: string;
  staff_id: string;
  assignment_role: 'subject_teacher' | 'co_teacher';
  section: { name: string; display_name: string | null; grade: { name: string; sort_order: number } | null } | null;
  subject: { code: string; name: string } | null;
  teacher: { first_name: string; last_name: string } | null;
}

export async function listAssignments(yearId: string): Promise<TeachingAssignment[]> {
  const rows = unwrap(await db().from('teaching_assignments')
    .select('id, class_section_id, subject_id, staff_id, assignment_role, section:class_sections!teaching_assignments_section_year_fk(name, display_name, grade:grade_levels(name, sort_order)), subject:subjects(code, name), teacher:staff(first_name, last_name)')
    .eq('academic_year_id', yearId)) as unknown as TeachingAssignment[];
  return rows.sort((a, b) =>
    (a.section?.grade?.sort_order ?? 0) - (b.section?.grade?.sort_order ?? 0)
    || (a.section?.name ?? '').localeCompare(b.section?.name ?? '')
    || (a.subject?.name ?? '').localeCompare(b.subject?.name ?? ''));
}

export async function addAssignment(input: { academic_year_id: string; class_section_id: string; subject_id: string; staff_id: string; assignment_role: 'subject_teacher' | 'co_teacher' }): Promise<void> {
  unwrap(await db().from('teaching_assignments').insert(input));
}
export async function removeAssignment(id: string): Promise<void> {
  unwrap(await db().from('teaching_assignments').delete().eq('id', id));
}

export interface TeacherOption { id: string; first_name: string; last_name: string; staff_no: string }

/** Current teaching staff (people who left are excluded; the database refuses them anyway). */
export async function listTeachers(): Promise<TeacherOption[]> {
  return unwrap(await db().from('staff').select('id, first_name, last_name, staff_no')
    .eq('staff_category', 'teaching').neq('employment_status', 'left').order('last_name'));
}
