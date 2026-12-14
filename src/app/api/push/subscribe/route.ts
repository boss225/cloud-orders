import { NextRequest, NextResponse } from 'next/server';
import { ADMIN_PHONES } from '@/lib/mockData';
import {
  deletePushSubscriptionFromFirestore,
  savePushSubscriptionToFirestore,
} from '@/lib/firestoreSync';
import {
  getVapidPublicKey,
  isWebPushConfigured,
  subscriptionIdFromEndpoint,
} from '@/lib/webPush';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function isAuthorizedAdmin(userPhone: unknown): userPhone is string {
  return typeof userPhone === 'string' && ADMIN_PHONES.includes(userPhone.trim());
}

function isValidHttpsEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || !endpoint.trim()) return false;
  try {
    const parsed = new URL(endpoint);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    configured: isWebPushConfigured(),
    publicKey: getVapidPublicKey(),
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      userPhone?: unknown;
      subscription?: {
        endpoint?: unknown;
        expirationTime?: unknown;
        keys?: { p256dh?: unknown; auth?: unknown };
      };
    };

    if (!isAuthorizedAdmin(body.userPhone)) {
      return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
    }
    if (!isWebPushConfigured()) {
      return NextResponse.json({ ok: false, error: 'vapid_not_configured' }, { status: 503 });
    }

    const sub = body.subscription;
    if (
      !sub ||
      !isValidHttpsEndpoint(sub.endpoint) ||
      typeof sub.keys?.p256dh !== 'string' ||
      !sub.keys.p256dh.trim() ||
      typeof sub.keys?.auth !== 'string' ||
      !sub.keys.auth.trim()
    ) {
      return NextResponse.json({ ok: false, error: 'invalid_subscription' }, { status: 400 });
    }

    const now = new Date().toISOString();
    const id = subscriptionIdFromEndpoint(sub.endpoint);
    await savePushSubscriptionToFirestore({
      id,
      endpoint: sub.endpoint,
      keys: {
        p256dh: sub.keys.p256dh,
        auth: sub.keys.auth,
      },
      expirationTime: typeof sub.expirationTime === 'number' ? sub.expirationTime : null,
      userPhone: body.userPhone.trim(),
      userAgent: (req.headers.get('user-agent') || '').slice(0, 240),
      createdAt: now,
      updatedAt: now,
    });

    return NextResponse.json({ ok: true, id });
  } catch (err) {
    console.error('[push/subscribe] Lưu subscription thất bại:', err);
    return NextResponse.json(
      { ok: false, error: 'subscribe_failed', message: (err as Error).message },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      userPhone?: unknown;
      endpoint?: unknown;
    };

    if (!isAuthorizedAdmin(body.userPhone)) {
      return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
    }
    if (!isValidHttpsEndpoint(body.endpoint)) {
      return NextResponse.json({ ok: false, error: 'invalid_endpoint' }, { status: 400 });
    }

    const id = subscriptionIdFromEndpoint(body.endpoint);
    await deletePushSubscriptionFromFirestore(id);
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    console.error('[push/subscribe] Xoá subscription thất bại:', err);
    return NextResponse.json(
      { ok: false, error: 'unsubscribe_failed', message: (err as Error).message },
      { status: 500 },
    );
  }
}
