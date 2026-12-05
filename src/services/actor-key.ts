import type { Actor } from '../core/entities/user';

// Cache key for actor-scoped responses — two actors with the same role/grade(s)/
// quad/gender see identical scoped data, so they can share one cache entry.
// L1: the Grade role is gone, so scope now comes from role + quad; the grade part stays
// in the key (harmless) so a token minted before the change can never share an entry.
export function actorKey(actor: Actor): string {
  const gradeKey = actor.grades && actor.grades.length > 0
    ? actor.grades.join('-')
    : (actor.grade ?? '_');
  return `${actor.role}:${gradeKey}:${actor.quad ?? '_'}:${actor.gender ?? '_'}`;
}
