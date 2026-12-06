// L5 (G1): new person records and their leader rows (migration 0065).
import type { NewPerson, NewPersonLeader, NewPersonLeaderPatch, NewPersonPatch } from '../../core/entities/new-person';

export interface INewPersonRepository {
  init(): Promise<void>;
  /** Insert; on an existing id update first_name, grade, gender, name_key and sent_at only, and only while it has no student
   *  (a matched record is left as it is). created_at, created_by and person_id are never changed here. */
  upsert(rec: NewPerson): Promise<void>;
  findById(id: string): Promise<NewPerson | null>;
  /** created_at >= iso, newest first. */
  findSince(iso: string): Promise<NewPerson[]>;
  /** Sent, no student, and a name key or a found person (a found person keeps its student step after the 30-day close). */
  findPending(): Promise<NewPerson[]>;
  /** Newest first. */
  findAll(): Promise<NewPerson[]>;
  /** A person id is held by one unmatched record at most (0065 partial unique index; 23505 otherwise). */
  patch(id: string, fields: NewPersonPatch): Promise<void>;
  /** Deletes the record only while it is unsent (M2); false when it was sent meanwhile or is gone. */
  removeEarly(id: string): Promise<boolean>;
  /** Full Reset (IA-115): every record and leader row. */
  deleteAll(): Promise<void>;
  /** Deletes records created before iso, except keepIds; leader rows cascade. Returns the count deleted. */
  removeBefore(iso: string, keepIds: string[]): Promise<number>;
  leadersOf(ids: string[]): Promise<NewPersonLeader[]>;
  /** Upsert on (newPersonId, leaderId); a live row (letGoAt null) is never overwritten (M3). */
  saveLeader(row: NewPersonLeader): Promise<void>;
  patchLeader(newPersonId: string, leaderId: string, fields: NewPersonLeaderPatch): Promise<void>;
  /** S7: students of matched records that are not returning. */
  matchedStudentIds(): Promise<string[]>;
}
