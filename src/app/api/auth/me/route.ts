import { NextRequest, NextResponse } from 'next/server';
import {
  clearSessionCookie,
  getAuthenticatedUser,
  SESSION_COOKIE_NAME,
  toPublicUserProfile,
} from '@/lib/authServer';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  try {
    const hasCookie = Boolean(req.cookies.get(SESSION_COOKIE_NAME)?.value);
    const record = await getAuthenticatedUser(req);
    if (!record) {
      const res = NextResponse.json({ ok: true, user: null });
      if (hasCookie) clearSessionCookie(res);
      return res;
    }
    return NextResponse.json({ ok: true, user: toPublicUserProfile(record) });
  } catch (err) {
    console.error('[auth/me] Lỗi kiểm tra phiên:', err);
    return NextResponse.json({ ok: true, user: null });
  }
}
