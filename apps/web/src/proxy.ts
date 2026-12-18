import { NextResponse, type NextRequest } from 'next/server';

/** Fast gate for portal routes: no session cookie → sign-in page. The API still validates the session. */
export function proxy(request: NextRequest) {
  if (!request.cookies.get('sb_session')) {
    const url = new URL('/login', request.url);
    url.searchParams.set('next', request.nextUrl.pathname + request.nextUrl.search);
    return NextResponse.redirect(url);
  }
  const res = NextResponse.next();
  res.headers.set('X-Robots-Tag', 'noindex, nofollow');
  res.headers.set('Cache-Control', 'no-store');
  return res;
}

export const config = { matcher: ['/app/:path*'] };
