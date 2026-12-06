// L5 T3: SupabaseNewPersonRepository SQL text (no database here; the shapes are pinned).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = readFileSync(join(__dirname, '..', 'repositories', 'supabase', 'supabase.new-person.ts'), 'utf8');
function method(name: string): string {
  const start = src.indexOf(`  async ${name}(`);
  if (start < 0) throw new Error(`no method ${name}`);
  const next = src.slice(start + 1).search(/\n  (async )?[a-zA-Z_]+\(/);
  return (next < 0 ? src.slice(start) : src.slice(start, start + 1 + next)).replace(/\s+/g, ' ');
}

describe('SupabaseNewPersonRepository SQL text', () => {
  it('upsert updates the five Send fields only, and never a matched record', () => {
    const u = method('upsert');
    expect(u).toContain('on conflict (id) do update set first_name');
    const set = u.slice(u.indexOf('do update set'), u.indexOf('where new_people'));
    for (const c of ['created_at', 'created_by', 'person_id', 'student_id']) expect(set).not.toContain(c);
    for (const c of ['first_name', 'grade', 'gender', 'name_key', 'sent_at']) expect(set).toContain(c + ' = excluded.' + c);
    expect(u).toContain('where new_people.student_id is null');
  });
  it('findPending keeps a found person without a name key', () => expect(method('findPending')).toContain('(name_key is not null or person_id is not null)'));
  it('removeBefore skips keepIds', () => expect(method('removeBefore')).toContain('id <> all('));
  it('matchedStudentIds leaves out returning', () => expect(method('matchedStudentIds')).toContain('returning = false'));
  it('saveLeader upserts on the pair', () => expect(method('saveLeader')).toContain('on conflict (new_person_id, leader_id) do update'));
});
