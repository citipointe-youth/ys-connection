import { describe, it, expect } from 'vitest';
import { nameKey, compareNames } from '../services/name-key';
describe('nameKey', () => {
  it('nameKey folds case and inner spaces', () => {
    expect(nameKey('  Mary  Jane ', 'SMITH ')).toBe('mary jane smith');
    expect(nameKey('Mary Jane', 'Smith')).toBe(nameKey('mary  jane', ' smith'));
  });
});
describe('compareNames', () => {
  it('orders names as localeCompare en/base did: case and accents do not split them', () => {
    const names = ['zoe', 'Álvarez', 'alvarez', "O'Sample", 'de Dummy', 'Codeman', 'codeman', 'Ng', 'Ñandu', ''];
    const was = (a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'base' });
    expect([...names].sort(compareNames)).toEqual([...names].sort(was));
    expect(compareNames('Codeman', 'codeman')).toBe(0);
  });
});
