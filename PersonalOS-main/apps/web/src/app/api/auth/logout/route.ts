import { NextResponse } from "next/server";
import { ok, handleRouteError } from "@/lib/api";
import { destroySession } from "@/lib/auth/session";

export async function POST() {
  try {
    await destroySession();
    return ok({ success: true });
  } catch (e) {
    return handleRouteError(e);
  }
}

/**
 * GET clears the session cookie and redirects to /login (or a safe `next`).
 *
 * The app layout sends requests holding a valid cookie whose user no longer
 * exists (e.g. the database was reset) here, so the browser drops the stale
 * cookie instead of bouncing endlessly between /dashboard and /login.
 */
export async function GET(req: Request) {
  try {
    await destroySession();
  } catch {
    // Redirect anyway; the cookie will fail verification or the user lookup.
  }
  const url = new URL(req.url);
  const next = url.searchParams.get("next");
  const safeNext =
    next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\")
      ? next
      : "/login";
  // Relative Location: behind the preview proxy `req.url` resolves to the
  // internal bind address (0.0.0.0:3000), so an absolute redirect would send
  // browsers to the wrong host.
  return new NextResponse(null, { status: 307, headers: { location: safeNext } });
}
