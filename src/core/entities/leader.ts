import type { ID, ISODateString } from '../types/common';
import type { Gender, Grade } from '../types/enums';

export interface Leader {
  id: ID;
  fullName: string;
  gender: Gender | null;
  // Grades this leader focuses on (empty = no restriction)
  grades: Grade[];
  // Grades filter a Junior/Senior login shows for this leader (null/absent = use `grades`).
  viewGrades?: Grade[] | null;
  active: boolean;
  // The student this Leader record was made for (a Student leader login); null/absent = an adult leader. 0075.
  studentId?: string | null;
  // Which grade-login created this leader
  createdByGrade: number | null;
  // Custom SMS template for the "Message Custom" call-sheet option; "<first name>"
  // is substituted with the recipient's first name at send time.
  smsTemplate: string | null;
  createdAt: ISODateString;
  updatedAt: ISODateString;
}
