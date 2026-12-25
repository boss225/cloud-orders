import net from 'net';
import tls from 'tls';

export interface SendResetCodeEmailResult {
  sent: boolean;
  provider: 'resend' | 'smtp' | 'dev_console' | 'none';
  devCode?: string;
  error?: string;
}

function encodeMimeHeader(value: string): string {
  return `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}

function buildResetEmailContent(code: string, phone: string) {
  const subject = `[Cloud Order] Mã xác thực đặt lại mật khẩu: ${code}`;
  const text = [
    'Xin chào,',
    '',
    `Mã xác thực đặt lại mật khẩu cho tài khoản SĐT ${phone} của bạn là: ${code}`,
    'Mã có hiệu lực trong 10 phút. Vui lòng không chia sẻ mã này cho bất kỳ ai.',
    '',
    'Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua email này.',
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; background: #f8fafc; border-radius: 16px;">
      <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 24px;">
        <h2 style="margin: 0 0 8px; color: #0f172a; font-size: 20px;">Đặt lại mật khẩu Cloud Order</h2>
        <p style="margin: 0 0 16px; color: #475569; font-size: 14px; line-height: 1.6;">
          Bạn vừa yêu cầu đặt lại mật khẩu cho tài khoản có số điện thoại <strong>${phone}</strong>.
          Nhập mã xác thực bên dưới để tiếp tục:
        </p>
        <div style="text-align: center; margin: 20px 0; padding: 16px; background: #fff7ed; border: 1px dashed #fb923c; border-radius: 12px;">
          <span style="font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #ea580c; font-family: monospace;">${code}</span>
        </div>
        <p style="margin: 0; color: #64748b; font-size: 13px; line-height: 1.5;">
          Mã có hiệu lực trong <strong>10 phút</strong>. Nếu bạn không thực hiện yêu cầu này, vui lòng bỏ qua email này.
        </p>
      </div>
    </div>
  `.trim();

  return { subject, text, html };
}

async function sendViaResend(params: {
  apiKey: string;
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<SendResetCodeEmailResult> {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: params.from,
      to: [params.to],
      subject: params.subject,
      html: params.html,
      text: params.text,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Resend HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }
  return { sent: true, provider: 'resend' };
}

function readSmtpResponse(socket: net.Socket | tls.TLSSocket): Promise<{ code: number; lines: string[] }> {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const lines: string[] = [];

    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      let idx = buffer.indexOf('\r\n');
      while (idx !== -1) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        lines.push(line);
        if (/^\d{3} /.test(line)) {
          cleanup();
          resolve({ code: Number(line.slice(0, 3)), lines });
          return;
        }
        idx = buffer.indexOf('\r\n');
      }
    };

    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };

    const onClose = () => {
      cleanup();
      reject(new Error('Kết nối SMTP bị đóng bất ngờ'));
    };

    const onTimeout = () => {
      cleanup();
      reject(new Error('Hết thời gian chờ phản hồi từ máy chủ SMTP'));
    };

    const cleanup = () => {
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('close', onClose);
      socket.off('timeout', onTimeout);
    };

    socket.on('data', onData);
    socket.on('error', onError);
    socket.on('close', onClose);
    socket.on('timeout', onTimeout);
  });
}

async function smtpCommand(
  socket: net.Socket | tls.TLSSocket,
  command: string,
  expectedCodes: number[],
): Promise<{ code: number; lines: string[] }> {
  const responsePromise = readSmtpResponse(socket);
  socket.write(`${command}\r\n`);
  const res = await responsePromise;
  if (!expectedCodes.includes(res.code)) {
    throw new Error(`SMTP lỗi (${res.code}): ${res.lines.join(' | ')}`);
  }
  return res;
}

function extractAddress(fromHeader: string): string {
  const match = fromHeader.match(/<([^>]+)>/);
  return (match ? match[1] : fromHeader).trim();
}

async function sendViaSmtp(params: {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<SendResetCodeEmailResult> {
  let socket: net.Socket | tls.TLSSocket = params.secure
    ? tls.connect({ host: params.host, port: params.port, servername: params.host })
    : net.connect({ host: params.host, port: params.port });

  socket.setTimeout(15000);

  try {
    const greeting = await readSmtpResponse(socket);
    if (greeting.code !== 220) {
      throw new Error(`SMTP greeting lỗi (${greeting.code})`);
    }

    await smtpCommand(socket, 'EHLO cloud-order.local', [250]);

    if (!params.secure) {
      await smtpCommand(socket, 'STARTTLS', [220]);
      socket = await new Promise<tls.TLSSocket>((resolve, reject) => {
        const tlsSock = tls.connect(
          { socket: socket as net.Socket, servername: params.host },
          () => resolve(tlsSock),
        );
        tlsSock.once('error', reject);
      });
      socket.setTimeout(15000);
      await smtpCommand(socket, 'EHLO cloud-order.local', [250]);
    }

    const plainToken = Buffer.from(`\u0000${params.user}\u0000${params.pass}`, 'utf8').toString('base64');
    try {
      await smtpCommand(socket, `AUTH PLAIN ${plainToken}`, [235]);
    } catch {
      await smtpCommand(socket, 'AUTH LOGIN', [334]);
      await smtpCommand(socket, Buffer.from(params.user, 'utf8').toString('base64'), [334]);
      await smtpCommand(socket, Buffer.from(params.pass, 'utf8').toString('base64'), [235]);
    }

    const mailFrom = extractAddress(params.from);
    await smtpCommand(socket, `MAIL FROM:<${mailFrom}>`, [250]);
    await smtpCommand(socket, `RCPT TO:<${params.to}>`, [250, 251]);
    await smtpCommand(socket, 'DATA', [354]);

    const boundary = `----cloudorder_${Date.now().toString(36)}`;
    const mimeMessage = [
      `From: ${params.from}`,
      `To: <${params.to}>`,
      `Subject: ${encodeMimeHeader(params.subject)}`,
      `Date: ${new Date().toUTCString()}`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(params.text, 'utf8').toString('base64'),
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(params.html, 'utf8').toString('base64'),
      `--${boundary}--`,
      '.',
    ].join('\r\n');

    await smtpCommand(socket, mimeMessage, [250]);
    await smtpCommand(socket, 'QUIT', [221]).catch(() => undefined);

    return { sent: true, provider: 'smtp' };
  } finally {
    socket.destroy();
  }
}

export async function sendPasswordResetCodeEmail(params: {
  to: string;
  code: string;
  phone: string;
}): Promise<SendResetCodeEmailResult> {
  const { subject, text, html } = buildResetEmailContent(params.code, params.phone);

  const resendApiKey = (process.env.RESEND_API_KEY || '').trim();
  if (resendApiKey) {
    const from =
      (process.env.EMAIL_FROM || process.env.RESEND_FROM || '').trim() ||
      'Cloud Order <onboarding@resend.dev>';
    return sendViaResend({
      apiKey: resendApiKey,
      from,
      to: params.to,
      subject,
      html,
      text,
    });
  }

  const smtpHost = (process.env.SMTP_HOST || '').trim();
  const smtpUser = (process.env.SMTP_USER || '').trim();
  const smtpPass = (process.env.SMTP_PASS || '').trim();
  if (smtpHost && smtpUser && smtpPass) {
    const port = Number(process.env.SMTP_PORT) || 465;
    const secure =
      process.env.SMTP_SECURE !== undefined
        ? process.env.SMTP_SECURE === 'true'
        : port === 465;
    const from = (process.env.SMTP_FROM || process.env.EMAIL_FROM || '').trim() || `Cloud Order <${smtpUser}>`;
    return sendViaSmtp({
      host: smtpHost,
      port,
      secure,
      user: smtpUser,
      pass: smtpPass,
      from,
      to: params.to,
      subject,
      html,
      text,
    });
  }

  if (process.env.NODE_ENV !== 'production') {
    console.info(
      `\n[Cloud Order][DEV OTP] Email: ${params.to} | Phone: ${params.phone} | Code: ${params.code}\n`,
    );
    return {
      sent: true,
      provider: 'dev_console',
      devCode: params.code,
    };
  }

  return {
    sent: false,
    provider: 'none',
    error: 'Hệ thống chưa cấu hình dịch vụ gửi email (RESEND_API_KEY hoặc SMTP_HOST/SMTP_USER/SMTP_PASS).',
  };
}
