import { NextRequest, NextResponse } from 'next/server';
import { ADMIN_PHONES } from '@/lib/mockData';
import { isWebPushConfigured, sendPushNotificationToAll } from '@/lib/webPush';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as { userPhone?: unknown };
    if (typeof body.userPhone !== 'string' || !ADMIN_PHONES.includes(body.userPhone.trim())) {
      return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
    }
    if (!isWebPushConfigured()) {
      return NextResponse.json({ ok: false, error: 'vapid_not_configured' }, { status: 503 });
    }

    const result = await sendPushNotificationToAll({
      title: 'Thử thông báo nhận tiền QR · +150.000đ',
      body: 'Thiết bị của bạn đã sẵn sàng nhận thông báo khi có tiền chuyển khoản vào.',
      url: '/invoice',
      tag: `bank-test-${Date.now()}`,
      amount: 150000,
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error('[push/test] Gửi thử thất bại:', err);
    return NextResponse.json(
      { ok: false, error: 'test_push_failed', message: (err as Error).message },
      { status: 500 },
    );
  }
}
