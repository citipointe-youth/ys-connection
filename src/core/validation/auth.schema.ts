import { z } from 'zod';

export const LoginInputSchema = z.object({
  email: z.string().min(1),
  password: z.string().min(1),
  // Optional device fingerprint for the admin Login Activity tab (see auth.service.ts).
  deviceId: z.string().min(1).max(64).optional(),
  deviceLabel: z.string().max(60).optional(),
  // Login activity > Leaders. `.catch`: a bad value is dropped, it never blocks a sign-in.
  iam: z.string().min(1).max(64).nullable().optional().catch(undefined),
  iamOf: z.string().max(64).optional().catch(undefined), // the login that made the pick
  notif: z.enum(['granted', 'denied', 'default', 'none']).optional().catch(undefined),
  home: z.boolean().optional().catch(undefined),
});

export type LoginInput = z.infer<typeof LoginInputSchema>;
