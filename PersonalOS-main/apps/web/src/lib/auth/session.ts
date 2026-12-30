import { cookies } from "next/headers";
import {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  signSessionToken,
  verifySessionToken,
  type SessionPayload,
} from "./jwt";

const IS_PROD = process.env.NODE_ENV === "production";

/**
 * Cookie attributes for the session cookie.
 *
 * In production the app is served over HTTPS and may be embedded in a
 * third-party iframe (e.g. the Freecode preview panel). Browsers refuse to
 * store or send `SameSite=Lax` cookies in a third-party context, which makes
 * login appear to "succeed" and then bounce straight back to /login. So in
 * production we use `SameSite=None; Secure`, which works both top-level and
 * embedded. CSRF is covered by the Origin check in middleware.ts.
 */
function sessionCookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    secure: IS_PROD,
    sameSite: IS_PROD ? ("none" as const) : ("lax" as const),
    path: "/",
    maxAge,
  };
}

export async function createSession(user: {
  id: string;
  email: string;
  name?: string | null;
}): Promise<void> {
  const token = await signSessionToken({
    sub: user.id,
    email: user.email,
    name: user.name ?? null,
  });
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, token, sessionCookieOptions(SESSION_TTL_SECONDS));
}

export async function getSession(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return verifySessionToken(token);
}

export async function destroySession(): Promise<void> {
  const cookieStore = await cookies();
  // Overwrite with the same attributes (path/sameSite/secure) so the browser
  // always matches and removes the cookie, even in an embedded context.
  cookieStore.set(SESSION_COOKIE, "", sessionCookieOptions(0));
}
