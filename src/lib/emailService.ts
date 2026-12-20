import nodemailer from 'nodemailer';

export function isSmtpConfigured(): boolean {
  return Boolean(
    process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim(),
  );
}

export async function sendPasswordResetCodeEmail(params: {
  to: string;
  code: string;
  username?: string | null;
}): Promise<{ deliveredBy: 'email' | 'preview' }> {
  if (!isSmtpConfigured()) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Email delivery is not configured on the server (SMTP_HOST/SMTP_USER/SMTP_PASS).');
    }
    return { deliveredBy: 'preview' };
  }

  const host = process.env.SMTP_HOST!.trim();
  const port = Number(process.env.SMTP_PORT?.trim() || '587');
  const user = process.env.SMTP_USER!.trim();
  const pass = process.env.SMTP_PASS!.trim();
  const from = process.env.SMTP_FROM?.trim() || user;

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
  });

  const greetingName = params.username?.trim() || 'there';

  await transporter.sendMail({
    from: `"DataPilot AI" <${from}>`,
    to: params.to,
    subject: 'DataPilot AI Password Reset Code (Expires in 2 Minutes)',
    text: [
      `Hi ${greetingName},`,
      '',
      `Your DataPilot AI password reset verification code is: ${params.code}`,
      '',
      'This code expires in 2 minutes. If you did not request a password reset, you can safely ignore this email.',
    ].join('\n'),
    html: `
      <div style="font-family: Inter, Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;">
        <h2 style="margin: 0 0 8px; color: #0f172a; font-size: 18px;">DataPilot AI Password Reset</h2>
        <p style="margin: 0 0 16px; color: #475569; font-size: 14px;">Hi ${greetingName.replace(/[<>&"]/g, '')}, use the verification code below within <strong>2 minutes</strong> to reset your password:</p>
        <div style="background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 8px; padding: 14px 18px; text-align: center; font-family: monospace; font-size: 28px; font-weight: 700; letter-spacing: 6px; color: #4f46e5;">
          ${params.code}
        </div>
        <p style="margin: 16px 0 0; color: #64748b; font-size: 12px;">If you did not request this reset, no changes have been made to your account.</p>
      </div>
    `,
  });

  return { deliveredBy: 'email' };
}
