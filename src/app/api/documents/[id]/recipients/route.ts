import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUser } from '@/lib/auth';
import { appendAuditLog, generateSigningToken } from '@/lib/crypto/audit-chain';
import { prisma } from '@/lib/db';
import { buildSigningUrl } from '@/lib/mailer';
import { extractRequestMeta } from '@/lib/request-meta';

const recipientItemSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1, 'Nama penerima wajib diisi').max(120),
  email: z.string().trim().email('Email penerima tidak valid').transform((v) => v.toLowerCase()),
  role: z.enum(['SIGNER', 'APPROVER', 'VIEWER', 'CC']).default('SIGNER'),
  signing_order: z.number().int().min(1).max(50).default(1),
});

const putRecipientsSchema = z.object({
  recipients: z.array(recipientItemSchema).min(1, 'Minimal satu penerima diperlukan').max(30),
});

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: 'Autentikasi diperlukan.' }, { status: 401 });
  }

  const { id: documentId } = await context.params;
  const body = await req.json();
  const parsed = putRecipientsSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Daftar penerima tidak valid.' },
      { status: 400 }
    );
  }

  const emailSet = new Set<string>();
  for (const r of parsed.data.recipients) {
    if (emailSet.has(r.email)) {
      return NextResponse.json(
        { error: `Email penerima tidak boleh duplikat pada dokumen yang sama: ${r.email}` },
        { status: 400 }
      );
    }
    emailSet.add(r.email);
  }

  const document = await prisma.document.findUnique({
    where: { id: documentId },
    include: { recipients: true },
  });

  if (!document) {
    return NextResponse.json({ error: 'Dokumen tidak ditemukan.' }, { status: 404 });
  }

  if (document.owner_id !== user.id) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }

  if (document.status !== 'DRAFT' && !document.is_template) {
    return NextResponse.json(
      { error: 'Daftar penerima hanya dapat diubah saat dokumen masih berstatus Draf.' },
      { status: 409 }
    );
  }

  const { ipAddress, userAgent } = extractRequestMeta(req);

  const updatedRecipients = await prisma.$transaction(async (tx) => {
    const existingIds = new Set(document.recipients.map((r) => r.id));
    const incomingIds = new Set(
      parsed.data.recipients
        .map((r) => r.id)
        .filter((rid): rid is string => Boolean(rid && existingIds.has(rid)))
    );

    const idsToDelete = [...existingIds].filter((eid) => !incomingIds.has(eid));
    if (idsToDelete.length > 0) {
      await tx.recipient.deleteMany({
        where: { id: { in: idsToDelete }, document_id: documentId },
      });
    }

    const saved = [];
    for (const item of parsed.data.recipients) {
      if (item.id && existingIds.has(item.id)) {
        const updated = await tx.recipient.update({
          where: { id: item.id },
          data: {
            name: item.name,
            email: item.email,
            role: item.role,
            signing_order: item.signing_order,
          },
        });
        saved.push(updated);
      } else {
        const created = await tx.recipient.create({
          data: {
            document_id: documentId,
            name: item.name,
            email: item.email,
            role: item.role,
            signing_order: item.signing_order,
            signing_token: generateSigningToken(),
            status: 'PENDING',
          },
        });
        saved.push(created);
      }
    }

    if (document.is_template) {
      const hasValidDirectRole = saved.some((r) => r.id === document.direct_link_role);
      if (!hasValidDirectRole && saved[0]) {
        await tx.document.update({
          where: { id: documentId },
          data: { direct_link_role: saved[0].id },
        });
      }
    }

    await appendAuditLog(tx, {
      documentId,
      actorEmail: user.email,
      action: 'RECIPIENTS_CONFIGURED',
      ipAddress,
      userAgent,
      details: {
        recipient_count: saved.length,
        recipients: saved.map((r) => ({
          email: r.email,
          role: r.role,
          signing_order: r.signing_order,
        })),
      },
    });

    return saved.sort((a, b) => a.signing_order - b.signing_order);
  });

  return NextResponse.json({
    recipients: updatedRecipients.map((r) => ({
      ...r,
      signing_url: buildSigningUrl(r.signing_token),
    })),
  });
}
