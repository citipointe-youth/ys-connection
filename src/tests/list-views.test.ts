// Perf round item 4: the big list replies leave out fields no screen or export reads. Services still return them.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { makeBatchController } from '../api/controllers/batch.controller';
import { makeStudentController } from '../api/controllers/student.controller';
import { makeConnectionController } from '../api/controllers/connection.controller';
import { makeAtRiskController } from '../api/controllers/atrisk.controller';
import { makeTrendsController } from '../api/controllers/trends.controller';
import type { AuthedRequest } from '../api/http/types';

const at = '2026-12-01T00:00:00.000Z';
const student = { id: 's1', firstName: 'Sam', lastName: 'Sample', gender: 'female', grade: 9, quad: 'jg', mobile: null, parentPhone: null, parentName: null, dateOfBirth: null,
  svcAttended: 1, svcTotal: 2, grpAttended: 0, grpTotal: 1, grpMetWeeks: 1, prevSvcAttended: 1, prevSvcTotal: 1, prevGrpAttended: 0, prevGrpTotal: 0,
  atRiskStatus: 'regular', dataSource: 'csv', graduatedAt: null, createdAt: at, updatedAt: at, dnc: false, contact: 'ok', firstVisit: true };
const connection = { id: 'c1', studentId: 's1', studentName: 'Sam Sample', leaderId: 'l1', leaderName: 'Lee Codeman', assignedByRole: 'admin', createdAt: at, leaderActive: true };
const atRisk = { studentId: 's1', fullName: 'Sam Sample', grade: 9, gender: 'female', quad: 'jg', status: 'declining', svcAttended: 0, svcTotal: 3, grpAttended: 0, grpTotal: 3, svcRate: 0, grpRate: 0,
  prevSvcAttended: 2, prevSvcTotal: 3, prevGrpAttended: 1, prevGrpTotal: 3, prevSvcRate: 0.66, prevGrpRate: 0.33, svcTrend: 'down', grpTrend: 'down', dnc: false };
const point = { sessionId: 'x1', sessionDate: '2026-11-06', sessionName: 'Friday', totalAttended: 3, totalPresent: 9, isOutlier: false };
const trends = { terms: {}, ministry: { sessions: [point], averageAttendance: 3 }, byQuad: [{ quad: 'jg', sessions: [point] }], byGrade: [{ grade: 9, sessions: [point] }], groupSummary: {}, generatedAt: at };

const without = (o: object, ...keys: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
const STUDENT = without(student, 'createdAt', 'updatedAt', 'dataSource', 'atRiskStatus', 'grpMetWeeks', 'graduatedAt');
const CONNECTION = without(connection, 'assignedByRole', 'createdAt');
const ATRISK = without(atRisk, 'svcRate', 'grpRate', 'prevSvcRate', 'prevGrpRate', 'svcTrend', 'grpTrend');
const POINT = without(point, 'sessionId');
const TRENDS = { ...without(trends, 'generatedAt'), ministry: { ...trends.ministry, sessions: [POINT] }, byQuad: [{ quad: 'jg', sessions: [POINT] }], byGrade: [{ grade: 9, sessions: [POINT] }] };

const req = (query: Record<string, string> = {}) => ({ ctx: { id: 'a', role: 'admin' }, params: {}, query, body: undefined }) as unknown as AuthedRequest;
const deps = {
  student: { list: async () => [student, { ...student, graduatedAt: at }] },
  connection: { listAll: async () => [connection] },
  atRisk: { list: async () => [atRisk] },
  trends: { get: async () => trends },
} as any;

describe('list replies', () => {
  const GRAD = { ...STUDENT, graduatedAt: at }; // a set graduatedAt still goes

  it('the standalone routes leave out the unread fields and keep every other one', async () => {
    expect(await makeStudentController(deps).list(req())).toEqual([STUDENT, GRAD]);
    expect(await makeConnectionController(deps).listAll(req())).toEqual([CONNECTION]);
    expect(await makeAtRiskController({ ...deps, importService: {} }).list(req())).toEqual([ATRISK]);
    expect(await makeTrendsController(deps).get(req())).toEqual(TRENDS);
    expect(Object.keys((await makeStudentController(deps).list(req()))[0]!)).toEqual(Object.keys(STUDENT));
    expect(trends.ministry.sessions[0]).toHaveProperty('sessionId'); // the cached service result is not changed
  });

  it('/batch sends the same rows as the standalone routes', async () => {
    const out = await makeBatchController(deps).get(req({ sections: 'students,studentsConnect,connections,connectionsConnect,atRisk,trends' }));
    expect(out).toEqual({ errors: {}, results: { students: [STUDENT, GRAD], studentsConnect: [STUDENT, GRAD], connections: [CONNECTION], connectionsConnect: [CONNECTION], atRisk: [ATRISK], trends: TRENDS } });
  });

  it('the page names none of the removed fields that only these rows carry', () => {
    // createdAt, updatedAt and graduatedAt also belong to other rows (notices, prayers, settings, the graduated list).
    const page = readFileSync('public/index.html', 'utf8');
    for (const f of ['dataSource', 'atRiskStatus', 'grpMetWeeks', 'assignedByRole', 'svcRate', 'grpRate', 'prevSvcRate', 'prevGrpRate', 'svcTrend', 'grpTrend', 'sessionId']) {
      expect(page, f).not.toMatch(new RegExp(`\\b${f}\\b`));
    }
  });
});
