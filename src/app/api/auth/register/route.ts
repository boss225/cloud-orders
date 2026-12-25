import { NextRequest, NextResponse } from 'next/server';
import {
  createUserRecord,
  getUserByPhone,
  isValidPhone,
  normalizePhone,
  setSessionCookie,
  toPublicUserProfile,
} from '@/lib/authServer';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      phone?: unknown;
      password?: unknown;
      name?: unknown;
    };

    const phone = normalizePhone(body.phone);
    const password = typeof body.password === 'string' ? body.password : '';
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';

    if (!isValidPhone(phone)) {
      return NextResponse.json(
        { ok: false, message: 'Số điện thoại không hợp lệ (cần 9–11 chữ số, bắt đầu bằng 0).' },
        { status: 400 },
      );
    }

    if (password.length < 6) {
      return NextResponse.json(
        { ok: false, message: 'Mật khẩu phải có ít nhất 6 ký tự.' },
        { status: 400 },
      );
    }

    const existingPhone = await getUserByPhone(phone);
    if (existingPhone) {
      return NextResponse.json(
        { ok: false, message: 'Số điện thoại này đã được đăng ký.' },
        { status: 409 },
      );
    }

    const created = await createUserRecord({
      phone,
      name,
      password,
    });

    const user = toPublicUserProfile(created);
    const res = NextResponse.json({ ok: true, user }, { status: 201 });
    setSessionCookie(res, created.phone, created.role);
    return res;
  } catch (err) {
    console.error('[auth/register] Lỗi đăng ký:', err);
    return NextResponse.json(
      { ok: false, message: 'Không thể đăng ký tài khoản lúc này. Vui lòng thử lại.' },
      { status: 500 },
    );
  }
}
