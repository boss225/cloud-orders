import { NextRequest, NextResponse } from 'next/server';
import {
  deletePasswordResetCode,
  getPasswordResetCode,
  incrementResetCodeAttempts,
  isValidEmail,
  isValidPhone,
  normalizeEmail,
  normalizePhone,
  RESET_CODE_MAX_ATTEMPTS,
  updateUserPassword,
  verifyOtpCode,
} from '@/lib/authServer';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      phone?: unknown;
      email?: unknown;
      code?: unknown;
      newPassword?: unknown;
    };

    const phone = normalizePhone(body.phone);
    const email = normalizeEmail(body.email);
    const code = typeof body.code === 'string' ? body.code.replace(/\s+/g, '') : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

    if (!isValidPhone(phone)) {
      return NextResponse.json(
        { ok: false, message: 'Số điện thoại không hợp lệ.' },
        { status: 400 },
      );
    }

    if (!isValidEmail(email)) {
      return NextResponse.json(
        { ok: false, message: 'Địa chỉ email không hợp lệ.' },
        { status: 400 },
      );
    }

    if (!/^\d{6}$/.test(code)) {
      return NextResponse.json(
        { ok: false, message: 'Mã xác thực phải gồm đúng 6 chữ số.' },
        { status: 400 },
      );
    }

    if (newPassword.length < 6) {
      return NextResponse.json(
        { ok: false, message: 'Mật khẩu mới phải có ít nhất 6 ký tự.' },
        { status: 400 },
      );
    }

    const record = await getPasswordResetCode(phone);
    if (!record || normalizeEmail(record.email) !== email) {
      return NextResponse.json(
        { ok: false, message: 'Không có mã xác thực hợp lệ. Vui lòng yêu cầu gửi mã mới.' },
        { status: 400 },
      );
    }

    if (Date.now() > new Date(record.expiresAt).getTime()) {
      await deletePasswordResetCode(phone).catch(() => undefined);
      return NextResponse.json(
        { ok: false, message: 'Mã xác thực đã hết hạn. Vui lòng yêu cầu gửi mã mới.' },
        { status: 400 },
      );
    }

    if (record.attempts >= RESET_CODE_MAX_ATTEMPTS) {
      await deletePasswordResetCode(phone).catch(() => undefined);
      return NextResponse.json(
        { ok: false, message: 'Bạn đã nhập sai mã quá nhiều lần. Vui lòng yêu cầu gửi mã mới.' },
        { status: 429 },
      );
    }

    if (!verifyOtpCode(code, record.salt, record.codeHash)) {
      const nextAttempts = record.attempts + 1;
      if (nextAttempts >= RESET_CODE_MAX_ATTEMPTS) {
        await deletePasswordResetCode(phone).catch(() => undefined);
        return NextResponse.json(
          { ok: false, message: 'Mã xác thực không đúng và đã bị hủy. Vui lòng yêu cầu mã mới.' },
          { status: 400 },
        );
      }
      await incrementResetCodeAttempts(phone, nextAttempts);
      const remaining = RESET_CODE_MAX_ATTEMPTS - nextAttempts;
      return NextResponse.json(
        { ok: false, message: `Mã xác thực không đúng (còn ${remaining} lần thử).` },
        { status: 400 },
      );
    }

    await updateUserPassword(record.phone, newPassword, record.email);
    await deletePasswordResetCode(phone).catch(() => undefined);

    return NextResponse.json({
      ok: true,
      phone: record.phone,
      message: 'Đặt lại mật khẩu thành công. Bạn có thể đăng nhập bằng mật khẩu mới.',
    });
  } catch (err) {
    console.error('[auth/reset-password] Lỗi đặt lại mật khẩu:', err);
    return NextResponse.json(
      { ok: false, message: 'Không thể đặt lại mật khẩu lúc này. Vui lòng thử lại.' },
      { status: 500 },
    );
  }
}
