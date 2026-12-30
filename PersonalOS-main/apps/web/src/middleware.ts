import { NextResponse, type NextRequest } from "next/server";
import { verifySessionToken, SESSION_COOKIE } from "@/lib/auth/jwt";

const PROTECTED = [
  "/dashboard",
  "/planner",
  "/notes",
  "/finance",
  "/analytics",
  "/prayers",
  "/reviews",
  "/settings",
];

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF guard for state-changing API requests. The session cookie is
 * SameSite=None in production (so it works inside the embedded preview), so
 * any browser request carrying an Origin header must come from this same host.
 */
function isCrossOriginWrite(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false; // non-browser clients / same-origin navigations
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return true;
  }
  const hosts = new Set<string>();
  for (const value of [
    req.headers.get("host"),
    req.headers.get("x-forwarded-host"),
    req.nextUrl.host,
  ]) {
    if (!value) continue;
    for (const part of value.split(",")) {
      const host = part.trim().toLowerCase();
      if (host) hosts.add(host);
    }
  }
  return !hosts.has(originHost);
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (
    pathname.startsWith("/api/") &&
    !SAFE_METHODS.has(req.method) &&
    isCrossOriginWrite(req)
  ) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const session = token ? await verifySessionToken(token) : null;

  const isProtected = PROTECTED.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  if (isProtected && !session) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }

  if ((pathname === "/login" || pathname === "/register") && session) {
    const url = req.nextUrl.clone();
    url.pathname = "/dashboard";
    url.search = "";
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/api/:path*",
    "/dashboard/:path*",
    "/planner/:path*",
    "/notes/:path*",
    "/finance/:path*",
    "/analytics/:path*",
    "/prayers/:path*",
    "/reviews/:path*",
    "/settings/:path*",
    "/login",
    "/register",
  ],
};
