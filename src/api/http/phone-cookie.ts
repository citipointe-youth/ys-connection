// The remembered-phone cookie (0080). Its value is `<phone id>.<secret>`: never log it, never put it in a reply body.
import { isProductionEnv } from '../../config/is-production';
import { PHONE_COOKIE } from '../../core/entities/remembered-phone';

const name = () => (isProductionEnv() ? '__Secure-ys_phone' : 'ys_phone');

/** The cookie's value, or undefined when it is missing or not in our exact shape. */
export function readPhoneCookie(header: string | undefined): string | undefined {
  const start = `${name()}=`;
  const value = (header ?? '').split(';').map((s) => s.trim()).find((s) => s.startsWith(start))?.slice(start.length);
  return value && PHONE_COOKIE.test(value) ? value : undefined;
}

/** The Set-Cookie header. An empty value with 0 seconds clears it: same name, Path and Secure, or the browser keeps the old one. */
export const phoneCookieHeader = (value: string, maxAgeSec: number): string =>
  `${name()}=${value}; Path=/auth; HttpOnly;${isProductionEnv() ? ' Secure;' : ''} SameSite=Strict; Max-Age=${maxAgeSec}`;
