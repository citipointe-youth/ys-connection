// 25 Dec 2026: the one Save all / Text all rule, run on the server (hub-pick.test.ts) AND on the SPA (hub-pick.spa.test.ts).
// [stepsLeft, newest intakeSave, save?, text?, row overrides]. Every row is ready with hasText unless said.
export type StepsRow = [stepsLeft: boolean | null, save: string | null, wantSave: boolean, wantText: boolean, over?: { hasText?: boolean; status?: string }];
export const STEPS_LEFT_TABLE: StepsRow[] = [
  [false, null, false, true], // the bug: the student steps were done in Elvanto
  [false, 'cancelled', false, true],
  [false, 'refused', false, true],
  [false, 'sent', false, true],
  [false, 'unclear', false, false],
  [false, 'pending', false, false],
  [false, 'claimed', false, false],
  [true, null, true, false],
  [true, 'refused', true, false],
  [true, 'sent', false, true], // plan not pushed again yet: listed, the gate skips it "save first"
  [null, null, true, false], // pushed before 0078: as it was
  [null, 'sent', false, true],
  [false, null, false, false, { hasText: false }],
  [false, null, false, false, { status: 'needs-you' }],
];
