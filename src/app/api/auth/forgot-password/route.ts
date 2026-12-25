import { NextRequest, NextResponse } from 'next/server';
import {
  generateOtpCode,
  getPasswordResetCode,
  getUserByPhone,
  isValidEmail,
  isValidPhone,
  normalizeEmail,
  normalizePhone,
  RESET_CODE_COOLDOWN_MS,
  savePasswordResetCode,
} from '@/lib/authServer';
import { sendPasswordResetCodeEmail } from '@/lib/mailer';
import { ADMIN_ROLE_PHONE } from '@/lib/mockData';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      phone?: unknown;
      email?: unknown;
    };
    const phone = normalizePhone(body.phone);
    const email = normalizeEmail(body.email);

    if (!isValidPhone(phone)) {
      return NextResponse.json(
        { ok: false, message: 'Vui lòng nhập số điện thoại tài khoản hợp lệ.' },
        { status: 400 },
      );
    }

    if (!isValidEmail(email)) {
      return NextResponse.json(
        { ok: false, message: 'Vui lòng nhập địa chỉ email hợp lệ để nhận mã.' },
        { status: 400 },
      );
    }

    const user = await getUserByPhone(phone);
    if (!user) {
      return NextResponse.json(
        { ok: false, message: 'Không tìm thấy tài khoản với số điện thoại này.' },
        { status: 404 },
      );
    }

    const configuredAdminEmail = normalizeEmail(process.env.ADMIN_RESET_EMAIL || '');
    if (phone === ADMIN_ROLE_PHONE && configuredAdminEmail && email !== configuredAdminEmail) {
      return NextResponse.json(
        { ok: false, message: 'Email không khớp với email khôi phục của tài khoản Admin.' },
        { status: 400 },
      );
    }

    if (user.email && normalizeEmail(user.email) !== email) {
      return NextResponse.json(
        { ok: false, message: 'Email không khớp với email đã liên kết với tài khoản này.' },
        { status: 400 },
      );
    }

    const existing = await getPasswordResetCode(phone);
    if (existing) {
      const elapsedMs = Date.now() - new Date(existing.createdAt).getTime();
      if (Number.isFinite(elapsedMs) && elapsedMs < RESET_CODE_COOLDOWN_MS) {
        const waitSec = Math.ceil((RESET_CODE_COOLDOWN_MS - elapsedMs) / 1000);
        return NextResponse.json(
          {
            ok: false,
            message: `Vui lòng đợi ${waitSec} giây trước khi yêu cầu gửi lại mã.`,
            retryAfterSeconds: waitSec,
          },
          { status: 429 },
        );
      }
    }

    const code = generateOtpCode();
    await savePasswordResetCode({ phone: user.phone, email, code });

    const mailResult = await sendPasswordResetCodeEmail({
      to: email,
      code,
      phone: user.phone,
    });

    if (!mailResult.sent) {
      return NextResponse.json(
        {
          ok: false,
          message:
            mailResult.error ||
            'Không thể gửi email mã xác thực lúc này. Vui lòng thử lại sau.',
        },
        { status: 503 },
      );
    }

    return NextResponse.json({
      ok: true,
      message:
        mailResult.provider === 'dev_console'
          ? 'Chế độ phát triển (chưa cấu hình SMTP/Resend): mã xác thực đã được tạo để kiểm thử.'
          : 'Đã gửi mã xác thực 6 số đến email của bạn. Mã có hiệu lực trong 10 phút.',
      cooldownSeconds: Math.floor(RESET_CODE_COOLDOWN_MS / 1000),
      ...(mailResult.devCode ? { devCode: mailResult.devCode } : {}),
    });
  } catch (err) {
    console.error('[auth/forgot-password] Lỗi gửi mã:', err);
    return NextResponse.json(
      { ok: false, message: 'Không thể gửi mã xác thực. Vui lòng kiểm tra cấu hình email hoặc thử lại.' },
      { status: 500 },
    );
  }
}
