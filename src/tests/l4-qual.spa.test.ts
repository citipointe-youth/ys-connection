// L4 T2 (BK-B3, BK-?3 A): the SPA mirror of streamDown: declining needs 3 current-term dates.
import { describe, expect, it } from 'vitest';
import { loadFns } from './helpers/extract-fn';

const { attendQual } = loadFns(['_streamQual', 'attendQual', '_hasAttended']);
const st = (svcAttended: number, svcTotal: number) => ({ svcAttended, svcTotal, grpAttended: 0, grpTotal: 0, prevSvcAttended: 9, prevSvcTotal: 10, prevGrpAttended: 0, prevGrpTotal: 0 });

describe('_streamQual week-1 guard', () => {
  it('week 1 miss is stable, 3 dates with a drop is declining', () => {
    expect(attendQual(st(0, 1)).category).toBe('stable');
    expect(attendQual(st(1, 3)).category).toBe('declining');
  });
});
