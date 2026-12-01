import { useMemo, useState } from 'react';
import { Card, Header, Pill, SearchBox, Table } from '@/components/kit';
import { AsyncState, FormFeedback } from '@/components/live/AsyncState';
import { CodeReveal, type IssuedCode } from '@/components/live/CodeReveal';
import { useAuth } from '@/context/AuthContext';
import { useMutation, useQuery } from '@/lib/useQuery';
import { fullName } from '@/lib/format';
import { inviteAccount, listStudents, type StudentListItem } from '@/services/live/people';

const STATUS_TONE = { active: 'success', transferred: 'muted', withdrawn: 'warning', graduated: 'navy' } as const;

/**
 * One student list for every role. The database returns only the students
 * the signed-in user may see: all students for registrar/principal/
 * counselor, the teacher's own classes, a guardian's verified children,
 * or the student themself.
 */
export function StudentDirectory() {
  const { access, can, user } = useAuth();
  const students = useQuery(listStudents, []);
  const [search, setSearch] = useState('');
  const [issued, setIssued] = useState<IssuedCode | null>(null);
  const invite = useMutation(async (s: StudentListItem) => {
    const r = await inviteAccount('student', s.id);
    setIssued({ who: fullName(s), identifier: `Student number ${s.student_no}`, code: r.activation.code, expiresAt: r.activation.expires_at, purpose: 'activation' });
  }, { onSuccess: students.reload });

  const canInvite = can('users.manage') || can('student.register');
  const scope = can('student.view_all') ? 'all'
    : access?.profile.accountType === 'guardian' ? 'children'
    : access?.profile.accountType === 'student' ? 'self' : 'taught';
  const title = { all: 'Students', taught: 'My students', children: 'My children', self: 'My student record' }[scope];
  const subtitle = {
    all: 'Every student record in the school.',
    taught: 'Students enrolled in the classes you teach this year.',
    children: 'Children whose relationship to you the school has verified.',
    self: 'Your record as held by the school.',
  }[scope];
  const empty = {
    all: 'No student records yet.',
    taught: 'No students yet. Students appear when you are assigned to teach a class in the active academic year.',
    children: 'No children are linked to your account yet. The school links children after verifying the relationship.',
    self: 'Your student record is not available. Please contact the school office.',
  }[scope];

  const rows = useMemo(() => {
    if (students.status !== 'success') return [];
    const q = search.trim().toLowerCase();
    return students.data.filter((s) => !q || `${s.first_name} ${s.last_name} ${s.student_no} ${s.className ?? ''}`.toLowerCase().includes(q));
  }, [students, search]);

  return (
    <div className="space-y-6">
      <Header title={title} subtitle={subtitle} />
      <Card>
        {scope !== 'self' && <div className="mb-4 max-w-sm"><SearchBox value={search} onChange={setSearch} placeholder="Search name, number or class" /></div>}
        <FormFeedback error={invite.error} />
        <AsyncState query={students} isEmpty={(r) => r.length === 0} empty={empty}>
          {() => (
            <Table head={['Name', 'Student no.', 'Class', 'Status', ...(canInvite ? ['Sign-in'] : [])]} empty="No students match your search.">
              {rows.map((s) => (
                <tr key={s.id}>
                  <td className="font-medium text-navy-900">{fullName(s)}</td>
                  <td>{s.student_no}</td>
                  <td>{s.className ?? <span className="text-navy-400">Not enrolled</span>}</td>
                  <td><Pill tone={STATUS_TONE[s.status]}>{s.status}</Pill></td>
                  {canInvite && (
                    <td>{s.profile_id ? <Pill tone="success">Has account</Pill>
                      : s.status === 'active'
                        ? <button type="button" className="btn-secondary text-xs py-1" disabled={invite.busy} onClick={() => void invite.run(s)}>Create sign-in</button>
                        : <span className="text-xs text-navy-400">—</span>}
                    </td>
                  )}
                </tr>
              ))}
            </Table>
          )}
        </AsyncState>
      </Card>
      {user && <CodeReveal issued={issued} onClose={() => setIssued(null)} />}
    </div>
  );
}
