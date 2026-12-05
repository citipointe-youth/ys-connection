import { z } from 'zod';

/** C0/C1 controls, zero-widths, bidi embeds/overrides/isolates and the BOM: never wanted in a typed name. */
export const HIDDEN_CHARS = /[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁠-⁩﻿]/;
const HIDDEN_ALL = new RegExp(HIDDEN_CHARS.source, 'g');

/** Removes every hidden character, then trims. */
export const stripHidden = (s: string): string => s.replace(HIDDEN_ALL, '').trim();

/** A typed name: hidden characters stripped, then blank refused ("Enter a name.") and over-length refused. */
export const typedName = (max: number) =>
  z.string().transform(stripHidden).pipe(z.string().min(1, 'Enter a name.').max(max, `Name is too long (${max} characters at most).`));
