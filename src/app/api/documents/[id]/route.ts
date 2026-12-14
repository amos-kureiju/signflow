import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUser } from '@/lib/auth';
import { appendAuditLog, generateSigningToken, verifyAuditChain } from '@/lib/crypto/audit-chain';
import { prisma } from '@/lib/db';
import { buildDirectSigningUrl, buildSigningUrl } from '@/lib/mailer';
import { extractRequestMeta } from '@/lib/request-meta';

const patchDocumentSchema = z.object({
  title: z.string().trim().min(1, 'Judul wajib diisi').max(180).optional(),
  folder_id: z.string().uuid().nullable().optional(),
  signing_mode: z.enum(['PARALLEL', 'SEQUENTIAL']).optional(),
  distribution_method: z.enum(['EMAIL', 'LINK_ONLY']).optional(),
  email_subject: z.string().max(200).nullable().optional(),
  email_message: z.string().max(2000).nullable().optional(),
  date_format: z.enum(['DD MMM YYYY', 'YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY']).optional(),
  redirect_url: z
    .string()
    .trim()
    .max(500)
    .refine((v) => !v || /^https?:\/\//i.test(v), 'URL pengalihan harus diawali http:// atau https://')
    .nullable()
    .optional(),
  expires_at: z.string().datetime().nullable().optional(),
  direct_link_enabled: z.boolean().optional(),
  direct_link_role: z.string().uuid().nullable().optional(),
});

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: 'Autentikasi diperlukan.' }, { status: 401 });
  }

  const { id } = await context.params;

  const document = await prisma.document.findUnique({
    where: { id },
    include: {
      folder: { select: { id: true, name: true, color: true } },
      recipients: {
        orderBy: [{ signing_order: 'asc' }, { created_at: 'asc' }],
      },
      fields: {
        orderBy: [{ page_number: 'asc' }, { created_at: 'asc' }],
      },
      audit_logs: {
        orderBy: [{ created_at: 'asc' }],
      },
    },
  });

  if (!document) {
    return NextResponse.json({ error: 'Dokumen tidak ditemukan.' }, { status: 404 });
  }

  if (document.owner_id !== user.id) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }

  const auditVerification = verifyAuditChain(document.audit_logs);

  const recipientsWithLinks = document.recipients.map((r) => ({
    ...r,
    signing_url: buildSigningUrl(r.signing_token),
  }));

  return NextResponse.json({
    document: {
      ...document,
      direct_signing_url: document.direct_link_token
        ? buildDirectSigningUrl(document.direct_link_token)
        : null,
      recipients: recipientsWithLinks,
    },
    currentUser: {
      id: user.id,
      name: user.name,
      email: user.email,
    },
    auditVerification,
  });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: 'Autentikasi diperlukan.' }, { status: 401 });
  }

  const { id } = await context.params;
  const body = await req.json();
  const parsed = patchDocumentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Pengaturan dokumen tidak valid.' },
      { status: 400 }
    );
  }

  const existing = await prisma.document.findUnique({
    where: { id },
    include: { recipients: true, fields: true },
  });

  if (!existing) {
    return NextResponse.json({ error: 'Dokumen tidak ditemukan.' }, { status: 404 });
  }

  if (existing.owner_id !== user.id) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }

  const data = parsed.data;
  const isEditableDraftOrTemplate = existing.status === 'DRAFT' || existing.is_template;

  // Validasi folder milik sendiri
  let nextFolderId = existing.folder_id;
  if (data.folder_id !== undefined) {
    if (data.folder_id === null) {
      nextFolderId = null;
    } else {
      const folder = await prisma.folder.findFirst({
        where: { id: data.folder_id, owner_id: user.id },
      });
      if (!folder) {
        return NextResponse.json({ error: 'Folder tidak ditemukan.' }, { status: 404 });
      }
      nextFolderId = folder.id;
    }
  }

  // Pengaturan tautan publik langsung pada Template
  let nextDirectToken = existing.direct_link_token;
  let nextDirectEnabled = existing.direct_link_enabled;
  let nextDirectRole = existing.direct_link_role;

  if (existing.is_template) {
    if (data.direct_link_role !== undefined) {
      nextDirectRole = data.direct_link_role;
    }
    if (data.direct_link_enabled !== undefined) {
      if (data.direct_link_enabled) {
        const targetRecId = nextDirectRole || existing.recipients[0]?.id || null;
        const targetRec = existing.recipients.find((r) => r.id === targetRecId);
        if (!targetRec) {
          return NextResponse.json(
            { error: 'Tambahkan minimal satu peran penerima pada template sebelum mengaktifkan tautan publik.' },
            { status: 400 }
          );
        }
        if (targetRec.role === 'SIGNER') {
          const hasSigField = existing.fields.some(
            (f) =>
              f.recipient_id === targetRec.id &&
              (f.type === 'SIGNATURE' || f.type === 'INITIAL')
          );
          if (!hasSigField) {
            return NextResponse.json(
              { error: `Tempatkan minimal satu kolom Tanda Tangan atau Paraf untuk "${targetRec.name}" terlebih dahulu.` },
              { status: 400 }
            );
          }
        }
        nextDirectRole = targetRec.id;
        if (!nextDirectToken) {
          nextDirectToken = generateSigningToken().slice(0, 32);
        }
      }
      nextDirectEnabled = data.direct_link_enabled;
    }
  }

  const { ipAddress, userAgent } = extractRequestMeta(req);

  const updated = await prisma.$transaction(async (tx) => {
    const doc = await tx.document.update({
      where: { id },
      data: {
        ...(data.title !== undefined ? { title: data.title } : {}),
        folder_id: nextFolderId,
        ...(isEditableDraftOrTemplate && data.signing_mode !== undefined
          ? { signing_mode: data.signing_mode }
          : {}),
        ...(isEditableDraftOrTemplate && data.distribution_method !== undefined
          ? { distribution_method: data.distribution_method }
          : {}),
        ...(isEditableDraftOrTemplate && data.email_subject !== undefined
          ? { email_subject: data.email_subject || null }
          : {}),
        ...(isEditableDraftOrTemplate && data.email_message !== undefined
          ? { email_message: data.email_message || null }
          : {}),
        ...(isEditableDraftOrTemplate && data.date_format !== undefined
          ? { date_format: data.date_format }
          : {}),
        ...(isEditableDraftOrTemplate && data.redirect_url !== undefined
          ? { redirect_url: data.redirect_url || null }
          : {}),
        ...(isEditableDraftOrTemplate && data.expires_at !== undefined
          ? { expires_at: data.expires_at ? new Date(data.expires_at) : null }
          : {}),
        ...(existing.is_template
          ? {
              direct_link_token: nextDirectToken,
              direct_link_enabled: nextDirectEnabled,
              direct_link_role: nextDirectRole,
            }
          : {}),
      },
    });

    await appendAuditLog(tx, {
      documentId: id,
      actorEmail: user.email,
      action: 'DOCUMENT_UPDATED',
      ipAddress,
      userAgent,
      details: {
        title: doc.title,
        signing_mode: doc.signing_mode,
        direct_link_enabled: doc.direct_link_enabled,
      },
    });

    return doc;
  });

  return NextResponse.json({
    document: {
      ...updated,
      direct_signing_url: updated.direct_link_token
        ? buildDirectSigningUrl(updated.direct_link_token)
        : null,
    },
  });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: 'Autentikasi diperlukan.' }, { status: 401 });
  }

  const { id } = await context.params;
  const document = await prisma.document.findUnique({
    where: { id },
    select: { id: true, owner_id: true },
  });

  if (!document) {
    return NextResponse.json({ error: 'Dokumen tidak ditemukan.' }, { status: 404 });
  }

  if (document.owner_id !== user.id) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }

  await prisma.document.delete({ where: { id } });
  return NextResponse.json({ deleted: true });
}
