import { NextResponse, type NextRequest } from "next/server";

/**
 * The app used to live under /portal. Old bookmarks and notification links saved in the database still point there,
 * so /portal/... permanently redirects to the same path at the top level (/portal itself goes to sign-in, which
 * forwards a signed-in user to their own dashboard).
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const rest = pathname.replace(/^\/portal/, "");
  const target = !rest || rest === "/" || rest === "/login" ? "/login" : rest;
  return NextResponse.redirect(new URL(target + search, request.url), 308);
}

export const config = { matcher: ["/portal", "/portal/:path*"] };
