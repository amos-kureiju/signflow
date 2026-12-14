import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUser } from '@/lib/auth';
import { appendAuditLog } from '@/lib/crypto/audit-chain';
import { prisma } from '@/lib/db';
import { sendSigningInviteEmail } from '@/lib/mailer';
import { extractRequestMeta } from '@/lib/request-meta';

const sendBodySchema = z
  .object({
    distribution_method: z.enum(['EMAIL', 'LINK_ONLY']).optional(),
    email_subject: z.string().max(200).nullable().optional(),
    email_message: z.string().max(2000).nullable().optional(),
    signing_mode: z.enum(['PARALLEL', 'SEQUENTIAL']).optional(),
  })
  .optional();

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: 'Autentikasi diperlukan.' }, { status: 401 });
  }

  const { id: documentId } = await context.params;
  let overrides: z.infer<typeof sendBodySchema>;
  try {
    const text = await req.text();
    if (text.trim()) {
      const parsed = sendBodySchema.safeParse(JSON.parse(text));
      if (parsed.success) overrides = parsed.data;
    }
  } catch {
    // body kosong tetap valid
  }

  const document = await prisma.document.findUnique({
    where: { id: documentId },
    include: {
      recipients: {
        orderBy: { signing_order: 'asc' },
      },
      fields: true,
    },
  });

  if (!document) {
    return NextResponse.json({ error: 'Dokumen tidak ditemukan.' }, { status: 404 });
  }

  if (document.owner_id !== user.id) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }

  if (document.is_template) {
    return NextResponse.json(
      { error: 'Template tidak dikirim langsung. Klik "Gunakan Template" atau aktifkan Tautan Langsung.' },
      { status: 400 }
    );
  }

  if (document.status !== 'DRAFT') {
    return NextResponse.json(
      { error: 'Dokumen ini sudah dikirim sebelumnya.' },
      { status: 409 }
    );
  }

  const activeActors = document.recipients.filter((r) => r.role !== 'CC');

  if (activeActors.length === 0) {
    return NextResponse.json(
      { error: 'Tambahkan minimal satu penerima aktif (Penandatangan, Penyetuju, atau Pembaca).' },
      { status: 400 }
    );
  }

  for (const actor of activeActors) {
    if (actor.role === 'SIGNER') {
      const hasSigField = document.fields.some(
        (f) =>
          f.recipient_id === actor.id &&
          (f.type === 'SIGNATURE' || f.type === 'INITIAL')
      );
      if (!hasSigField) {
        return NextResponse.json(
          {
            error: `Penandatangan "${actor.name}" (${actor.email}) belum memiliki kolom Tanda Tangan atau Paraf pada dokumen.`,
          },
          { status: 400 }
        );
      }
    }
  }

  const effectiveSigningMode = overrides?.signing_mode ?? document.signing_mode;
  const effectiveDistribution = overrides?.distribution_method ?? document.distribution_method;
  const effectiveSubject =
    overrides?.email_subject !== undefined ? overrides.email_subject : document.email_subject;
  const effectiveMessage =
    overrides?.email_message !== undefined ? overrides.email_message : document.email_message;

  const firstOrder = Math.min(...activeActors.map((s) => s.signing_order));
  const waveRecipients =
    effectiveSigningMode === 'PARALLEL'
      ? activeActors
      : activeActors.filter((s) => s.signing_order === firstOrder);

  const now = new Date();
  const { ipAddress, userAgent } = extractRequestMeta(req);

  await prisma.$transaction(async (tx) => {
    await tx.document.update({
      where: { id: documentId },
      data: {
        status: 'PENDING',
        signing_mode: effectiveSigningMode,
        distribution_method: effectiveDistribution,
        email_subject: effectiveSubject || null,
        email_message: effectiveMessage || null,
      },
    });

    await tx.recipient.updateMany({
      where: {
        id: { in: waveRecipients.map((r) => r.id) },
      },
      data: { status: 'SENT', sent_at: now },
    });

    await appendAuditLog(tx, {
      documentId,
      actorEmail: user.email,
      action: 'DOCUMENT_SENT',
      ipAddress,
      userAgent,
      details: {
        signing_mode: effectiveSigningMode,
        distribution_method: effectiveDistribution,
        notified_recipients: waveRecipients.map((r) => r.email),
        total_recipients: document.recipients.length,
        total_fields: document.fields.length,
      },
    });
  });

  if (effectiveDistribution === 'LINK_ONLY') {
    return NextResponse.json({
      status: 'PENDING',
      distributionMethod: 'LINK_ONLY',
      activeSigningOrder: firstOrder,
      deliveries: [],
    });
  }

  const deliveries = await Promise.all(
    waveRecipients.map((recipient) =>
      sendSigningInviteEmail({
        recipientName: recipient.name,
        recipientEmail: recipient.email,
        recipientRole: recipient.role,
        senderName: user.name,
        documentTitle: document.title,
        signingToken: recipient.signing_token,
        signingOrder: recipient.signing_order,
        customSubject: effectiveSubject,
        customMessage: effectiveMessage,
        expiresAt: document.expires_at,
      })
    )
  );

  return NextResponse.json({
    status: 'PENDING',
    distributionMethod: 'EMAIL',
    activeSigningOrder: firstOrder,
    deliveries,
  });
}
