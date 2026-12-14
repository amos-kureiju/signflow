import nodemailer from 'nodemailer';
import { formatDocumentDate, ROLE_LABELS } from './format';

export interface SigningInviteResult {
  recipientEmail: string;
  signingUrl: string;
  delivered: boolean;
  transport: 'resend' | 'smtp';
  error?: string;
}

export function getAppBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
}

export function buildSigningUrl(signingToken: string): string {
  return `${getAppBaseUrl()}/sign/${signingToken}`;
}

export function buildDirectSigningUrl(directToken: string): string {
  return `${getAppBaseUrl()}/d/${directToken}`;
}

async function deliverEmail(params: {
  to: string;
  subject: string;
  html: string;
}): Promise<{ delivered: boolean; transport: 'resend' | 'smtp'; error?: string }> {
  const fromAddress = process.env.EMAIL_FROM || 'SignFlow <no-reply@signflow.local>';
  const resendApiKey = process.env.RESEND_API_KEY?.trim();

  if (resendApiKey) {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromAddress,
          to: [params.to],
          subject: params.subject,
          html: params.html,
        }),
      });

      if (!response.ok) {
        const errBody = await response.text();
        return {
          delivered: false,
          transport: 'resend',
          error: `Resend HTTP ${response.status}: ${errBody.slice(0, 180)}`,
        };
      }

      return { delivered: true, transport: 'resend' };
    } catch (err) {
      return {
        delivered: false,
        transport: 'resend',
        error: err instanceof Error ? err.message : 'Gagal menghubungi layanan email',
      };
    }
  }

  try {
    const smtpUser = process.env.SMTP_USER?.trim();
    const smtpPass = process.env.SMTP_PASS?.trim();
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'localhost',
      port: Number(process.env.SMTP_PORT || 1025),
      secure: process.env.SMTP_SECURE === 'true',
      auth: smtpUser ? { user: smtpUser, pass: smtpPass || '' } : undefined,
      connectionTimeout: 4000,
    });

    await transporter.sendMail({
      from: fromAddress,
      to: params.to,
      subject: params.subject,
      html: params.html,
    });

    return { delivered: true, transport: 'smtp' };
  } catch (err) {
    return {
      delivered: false,
      transport: 'smtp',
      error: err instanceof Error ? err.message : 'Gagal mengirim email via SMTP',
    };
  }
}

export async function sendSigningInviteEmail(params: {
  recipientName: string;
  recipientEmail: string;
  recipientRole?: string;
  senderName: string;
  documentTitle: string;
  signingToken: string;
  signingOrder?: number;
  customSubject?: string | null;
  customMessage?: string | null;
  expiresAt?: Date | null;
  isReminder?: boolean;
}): Promise<SigningInviteResult> {
  const signingUrl = buildSigningUrl(params.signingToken);
  const role = params.recipientRole || 'SIGNER';
  const roleLabel = ROLE_LABELS[role] || 'Penandatangan';

  const ctaLabel =
    role === 'APPROVER'
      ? 'Tinjau & Setujui Dokumen'
      : role === 'VIEWER' || role === 'CC'
      ? 'Buka Dokumen'
      : 'Tinjau & Tandatangani';

  const defaultSubject = params.isReminder
    ? `Pengingat: ${params.documentTitle} menunggu tindakan Anda`
    : `${params.senderName} mengundang Anda pada dokumen "${params.documentTitle}"`;

  const subject = params.customSubject?.trim()
    ? params.isReminder
      ? `[Pengingat] ${params.customSubject.trim()}`
      : params.customSubject.trim()
    : defaultSubject;

  const customNoteHtml = params.customMessage?.trim()
    ? `<div style="margin: 16px 0; padding: 12px 14px; background: #f8fafc; border-left: 3px solid #18181b; border-radius: 4px; font-size: 13px; color: #3f3f46; white-space: pre-line;">${escapeHtml(
        params.customMessage.trim()
      )}</div>`
    : '';

  const expiryHtml = params.expiresAt
    ? `<p style="margin: 12px 0 0; font-size: 12px; color: #71717a;">Batas waktu: <strong>${escapeHtml(
        formatDocumentDate(params.expiresAt, 'DD MMM YYYY')
      )}</strong></p>`
    : '';

  const html = `
    <div style="font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 540px; margin: 0 auto; padding: 28px; border: 1px solid #e4e4e7; border-radius: 12px; color: #18181b; background: #ffffff;">
      <div style="font-size: 14px; font-weight: 600; color: #18181b; margin-bottom: 18px;">SignFlow</div>
      <h2 style="margin: 0 0 10px; font-size: 18px; font-weight: 600; color: #09090b;">Halo ${escapeHtml(
        params.recipientName
      )},</h2>
      <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.6; color: #52525b;">
        <strong>${escapeHtml(params.senderName)}</strong> mengirimkan dokumen kepada Anda sebagai <strong>${escapeHtml(
          roleLabel
        )}</strong>:
      </p>
      <div style="padding: 12px 16px; background: #fafafa; border: 1px solid #e4e4e7; border-radius: 8px; font-size: 14px; font-weight: 600; color: #18181b; margin-bottom: 18px;">
        ${escapeHtml(params.documentTitle)}
      </div>
      ${customNoteHtml}
      <a href="${signingUrl}" style="display: inline-block; background: #18181b; color: #ffffff; text-decoration: none; font-size: 13px; font-weight: 600; padding: 11px 18px; border-radius: 8px;">
        ${escapeHtml(ctaLabel)}
      </a>
      ${expiryHtml}
      <p style="margin: 22px 0 0; padding-top: 16px; border-top: 1px solid #f4f4f5; font-size: 12px; color: #71717a; word-break: break-all;">
        Atau buka tautan ini langsung di browser:<br/>
        <a href="${signingUrl}" style="color: #18181b;">${signingUrl}</a>
      </p>
    </div>
  `;

  const result = await deliverEmail({
    to: params.recipientEmail,
    subject,
    html,
  });

  return {
    recipientEmail: params.recipientEmail,
    signingUrl,
    ...result,
  };
}

export async function sendDocumentCompletedEmail(params: {
  toEmail: string;
  toName: string;
  documentTitle: string;
  viewUrl: string;
}): Promise<void> {
  const html = `
    <div style="font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 540px; margin: 0 auto; padding: 28px; border: 1px solid #e4e4e7; border-radius: 12px; color: #18181b; background: #ffffff;">
      <div style="font-size: 14px; font-weight: 600; color: #18181b; margin-bottom: 18px;">SignFlow</div>
      <h2 style="margin: 0 0 10px; font-size: 18px; font-weight: 600;">Dokumen Selesai Ditandatangani</h2>
      <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.6; color: #52525b;">
        Halo ${escapeHtml(params.toName)}, seluruh pihak telah menyelesaikan dokumen <strong>${escapeHtml(
          params.documentTitle
        )}</strong>.
      </p>
      <a href="${params.viewUrl}" style="display: inline-block; background: #18181b; color: #ffffff; text-decoration: none; font-size: 13px; font-weight: 600; padding: 11px 18px; border-radius: 8px;">
        Lihat &amp; Unduh Dokumen
      </a>
    </div>
  `;

  await deliverEmail({
    to: params.toEmail,
    subject: `Selesai: ${params.documentTitle}`,
    html,
  });
}

export async function sendDocumentRejectedEmail(params: {
  toEmail: string;
  toName: string;
  rejectedByName: string;
  rejectedByEmail: string;
  reason: string;
  documentTitle: string;
  documentUrl: string;
}): Promise<void> {
  const html = `
    <div style="font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 540px; margin: 0 auto; padding: 28px; border: 1px solid #e4e4e7; border-radius: 12px; color: #18181b; background: #ffffff;">
      <div style="font-size: 14px; font-weight: 600; color: #18181b; margin-bottom: 18px;">SignFlow</div>
      <h2 style="margin: 0 0 10px; font-size: 18px; font-weight: 600; color: #dc2626;">Dokumen Ditolak</h2>
      <p style="margin: 0 0 12px; font-size: 14px; line-height: 1.6; color: #52525b;">
        Halo ${escapeHtml(params.toName)}, <strong>${escapeHtml(params.rejectedByName)}</strong> (${escapeHtml(
          params.rejectedByEmail
        )}) menolak dokumen <strong>${escapeHtml(params.documentTitle)}</strong>.
      </p>
      <div style="margin: 14px 0 18px; padding: 12px 14px; background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; font-size: 13px; color: #991b1b;">
        <strong>Alasan:</strong> ${escapeHtml(params.reason)}
      </div>
      <a href="${params.documentUrl}" style="display: inline-block; background: #18181b; color: #ffffff; text-decoration: none; font-size: 13px; font-weight: 600; padding: 11px 18px; border-radius: 8px;">
        Lihat Detail Dokumen
      </a>
    </div>
  `;

  await deliverEmail({
    to: params.toEmail,
    subject: `Ditolak: ${params.documentTitle}`,
    html,
  });
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
