import type { User } from '@/types';

/** Demonstration accounts (demo builds only; disabled when VITE_START_FRESH=true). Their people exist in the seeded school. */
export const TEST_ACCOUNTS: User[] = [
  { id: 'u1', name: 'Dr. Edward Karpeh', email: 'principal@innosys.edu', role: 'principal', title: 'Principal', avatarColor: 'bg-navy-700' },
  { id: 'u2', name: 'Mrs. Grace Browman', email: 'vp@innosys.edu', role: 'vice_principal', title: 'Vice Principal', avatarColor: 'bg-navy-600' },
  { id: 'u3', name: 'Mr. Samuel Doe', email: 'dean@innosys.edu', role: 'dean', title: 'Dean of Students', avatarColor: 'bg-navy-600' },
  { id: 'u4', name: 'Mrs. Mary Coleman', email: 'registrar@innosys.edu', role: 'registrar', title: 'Registrar', avatarColor: 'bg-navy-600' },
  { id: 'u5', name: 'Mr. James Carter', email: 'academic@innosys.edu', role: 'academic_officer', title: 'Academic Officer', avatarColor: 'bg-navy-600' },
  { id: 'u6', name: 'Mr. Peter Wleh', email: 'teacher@innosys.edu', role: 'teacher', title: 'Teacher — Mathematics & Physics', avatarColor: 'bg-navy-600' },
  { id: 'u7', name: 'Ms. Sarah Mensah', email: 'counselor@innosys.edu', role: 'counselor', title: 'Guidance Counselor', avatarColor: 'bg-navy-600' },
  { id: 'u8', name: 'Mr. Robert Tolbert', email: 'finance@innosys.edu', role: 'finance', title: 'Finance Officer', avatarColor: 'bg-navy-600' },
  { id: 'u9', name: 'Mrs. Elizabeth Kpannah', email: 'librarian@innosys.edu', role: 'librarian', title: 'Librarian', avatarColor: 'bg-navy-600' },
  { id: 'u10', name: 'Mr. Daniel Cooper', email: 'admin@innosys.edu', role: 'super_admin', title: 'Innovexa Platform Super Admin', avatarColor: 'bg-navy-800' },
  { id: 'u11', name: 'John K. Mensah', email: 'student@innosys.edu', role: 'student', title: 'Student — Grade 11', avatarColor: 'bg-accent-500' },
  { id: 'u12', name: 'Mrs. Janet Mensah', email: 'parent@innosys.edu', role: 'parent', title: 'Parent / Guardian', avatarColor: 'bg-success-600', linkedStudentIds: ['s1', 's2', 's16'] },
];

