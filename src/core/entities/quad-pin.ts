/** The quad leader PIN of one shared Junior/Senior login (0076). Never leaves the server: not the PIN, not its hash. */
export interface QuadPin {
  userId: string;
  pinHash: string;
  /** Tries since the last right PIN. At PIN_MAX_TRIES the PIN is locked until an admin sets a new one. */
  failed: number;
  /** Who holds the PIN (0077), set by the admin. null = entries carry the login's own name. */
  leaderName: string | null;
}
export const PIN_MAX_TRIES = 5;
