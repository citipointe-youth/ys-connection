// One name key for the group roll (import) and the link roster (check 4), so both sides compare the same way.
export function nameKey(first: string, last: string): string {
  return `${first} ${last}`.replace(/\s+/g, ' ').trim().toLowerCase();
}

// Name order for long lists (check-in, youth search, past riders). One collator: localeCompare with a locale and options
// builds a new one on every comparison, most of the time of a sort.
export const compareNames = new Intl.Collator('en', { sensitivity: 'base' }).compare;
