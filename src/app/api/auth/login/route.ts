import { NextRequest, NextResponse } from 'next/server';
import {
  getUserByPhone,
  isValidPhone,
  normalizePhone,
  setSessionCookie,
  toPublicUserProfile,
  verifyPassword,
} from '@/lib/authServer';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      phone?: unknown;
      password?: unknown;
    };

    const phone = normalizePhone(body.phone);
    const password = typeof body.password === 'string' ? body.password : '';

    if (!isValidPhone(phone)) {
      return NextResponse.json(
        { ok: false, message: 'Số điện thoại không hợp lệ.' },
        { status: 400 },
      );
    }

    if (!password) {
      return NextResponse.json(
        { ok: false, message: 'Vui lòng nhập mật khẩu.' },
        { status: 400 },
      );
    }

    const record = await getUserByPhone(phone);
    if (!record || !verifyPassword(password, record.passwordHash)) {
      return NextResponse.json(
        { ok: false, message: 'Số điện thoại hoặc mật khẩu không chính xác.' },
        { status: 401 },
      );
    }

    const user = toPublicUserProfile(record);
    const res = NextResponse.json({ ok: true, user });
    setSessionCookie(res, record.phone, record.role);
    return res;
  } catch (err) {
    console.error('[auth/login] Lỗi đăng nhập:', err);
    return NextResponse.json(
      { ok: false, message: 'Không thể đăng nhập lúc này. Vui lòng thử lại.' },
      { status: 500 },
    );
  }
}
