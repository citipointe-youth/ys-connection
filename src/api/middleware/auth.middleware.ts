import type { AuthService } from '../../services/auth.service';
import type { Actor } from '../../core/entities/user';

export const bearerOf = (authHeader: string | undefined): string => (authHeader ?? '').replace(/^Bearer\s+/i, '');

export async function resolveContext(
  authHeader: string | undefined,
  authService: AuthService,
  required: boolean,
  pinProof?: string,
): Promise<Actor | null> {
  const token = bearerOf(authHeader);
  if (!token) return null;
  return authService.resolveToken(token, pinProof);
}
