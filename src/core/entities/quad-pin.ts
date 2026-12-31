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
/** The PIN stays open this long from when it was typed. Use never extends it. */
export const PIN_TTL_MS = 96 * 60 * 60 * 1000;
