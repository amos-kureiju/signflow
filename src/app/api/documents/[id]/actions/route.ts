import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUser } from '@/lib/auth';
import { appendAuditLog, generateSigningToken } from '@/lib/crypto/audit-chain';
import { prisma } from '@/lib/db';
import { sendSigningInviteEmail } from '@/lib/mailer';
import { extractRequestMeta } from '@/lib/request-meta';
import { downloadPdfFromStorage, uploadPdfToStorage } from '@/lib/storage';

const actionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('cancel'),
    reason: z.string().trim().max(400).optional(),
  }),
  z.object({
    action: z.literal('remind'),
    recipient_id: z.string().uuid().optional(),
  }),
  z.object({
    action: z.literal('duplicate'),
    title: z.string().trim().max(180).optional(),
  }),
  z.object({
    action: z.literal('save_as_template'),
    title: z.string().trim().max(180).optional(),
  }),
  z.object({
    action: z.literal('use_template'),
    title: z.string().trim().min(1).max(180).optional(),
    folder_id: z.string().uuid().nullable().optional(),
    send_immediately: z.boolean().default(false),
    distribution_method: z.enum(['EMAIL', 'LINK_ONLY']).optional(),
    email_subject: z.string().max(200).nullable().optional(),
    email_message: z.string().max(2000).nullable().optional(),
    recipient_mappings: z
      .array(
        z.object({
          template_recipient_id: z.string().uuid(),
          name: z.string().trim().min(1, 'Nama penerima wajib diisi').max(120),
          email: z
            .string()
            .trim()
            .email('Email penerima tidak valid')
            .transform((v) => v.toLowerCase()),
        })
      )
      .min(1, 'Pemetaan penerima wajib diisi'),
  }),
]);

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: 'Autentikasi diperlukan.' }, { status: 401 });
  }

  const { id } = await context.params;
  const body = await req.json();
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Permintaan aksi tidak valid.' },
      { status: 400 }
    );
  }

  const document = await prisma.document.findUnique({
    where: { id },
    include: {
      recipients: { orderBy: { signing_order: 'asc' } },
      fields: { orderBy: [{ page_number: 'asc' }, { created_at: 'asc' }] },
    },
  });

  if (!document) {
    return NextResponse.json({ error: 'Dokumen tidak ditemukan.' }, { status: 404 });
  }

  if (document.owner_id !== user.id) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }

  const { ipAddress, userAgent } = extractRequestMeta(req);
  const input = parsed.data;

  // 1. BATALKAN DOKUMEN (CANCEL)
  if (input.action === 'cancel') {
    if (document.status !== 'PENDING') {
      return NextResponse.json(
        { error: 'Hanya dokumen berstatus Menunggu yang dapat dibatalkan.' },
        { status: 409 }
      );
    }

    await prisma.$transaction(async (tx) => {
      await tx.document.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          cancelled_at: new Date(),
          cancel_reason: input.reason || null,
        },
      });

      await appendAuditLog(tx, {
        documentId: id,
        actorEmail: user.email,
        action: 'DOCUMENT_CANCELLED',
        ipAddress,
        userAgent,
        details: {
          reason: input.reason || null,
        },
      });
    });

    return NextResponse.json({ status: 'CANCELLED' });
  }

  // 2. KIRIM PENGINGAT (REMIND)
  if (input.action === 'remind') {
    if (document.status !== 'PENDING') {
      return NextResponse.json(
        { error: 'Pengingat hanya dapat dikirim untuk dokumen berstatus Menunggu.' },
        { status: 409 }
      );
    }

    const activePending = document.recipients.filter(
      (r) => r.role !== 'CC' && r.status !== 'SIGNED' && r.status !== 'REJECTED'
    );

    let targets = activePending;
    if (input.recipient_id) {
      targets = activePending.filter((r) => r.id === input.recipient_id);
    } else if (document.signing_mode === 'SEQUENTIAL' && activePending.length > 0) {
      const minOrder = Math.min(...activePending.map((r) => r.signing_order));
      targets = activePending.filter((r) => r.signing_order === minOrder);
    }

    if (targets.length === 0) {
      return NextResponse.json(
        { error: 'Tidak ada penerima aktif yang menunggu pengingat.' },
        { status: 400 }
      );
    }

    const deliveries = await Promise.all(
      targets.map((rec) =>
        sendSigningInviteEmail({
          recipientName: rec.name,
          recipientEmail: rec.email,
          recipientRole: rec.role,
          senderName: user.name,
          documentTitle: document.title,
          signingToken: rec.signing_token,
          signingOrder: rec.signing_order,
          customSubject: document.email_subject,
          customMessage: document.email_message,
          expiresAt: document.expires_at,
          isReminder: true,
        })
      )
    );

    await prisma.$transaction(async (tx) => {
      for (const rec of targets) {
        await appendAuditLog(tx, {
          documentId: id,
          actorEmail: user.email,
          action: 'REMINDER_SENT',
          ipAddress,
          userAgent,
          details: {
            recipient_email: rec.email,
            recipient_name: rec.name,
          },
        });
      }
    });

    return NextResponse.json({ remindedCount: targets.length, deliveries });
  }

  // 3. DUPLIKASI DOKUMEN ATAU SIMPAN SEBAGAI TEMPLATE
  if (input.action === 'duplicate' || input.action === 'save_as_template') {
    const asTemplate = input.action === 'save_as_template';
    const pdfBytes = await downloadPdfFromStorage(document.file_url);
    const newDocId = crypto.randomUUID();
    const newS3Key = `documents/${newDocId}/original.pdf`;

    await uploadPdfToStorage({
      key: newS3Key,
      body: pdfBytes,
      contentType: 'application/pdf',
      metadata: { 'document-id': newDocId },
    });

    const newTitle =
      input.title ||
      (asTemplate ? `${document.title} (Template)` : `${document.title} (Salinan)`);

    const created = await prisma.$transaction(async (tx) => {
      const clonedDoc = await tx.document.create({
        data: {
          id: newDocId,
          owner_id: user.id,
          folder_id: document.folder_id,
          title: newTitle.slice(0, 180),
          file_url: newS3Key,
          status: 'DRAFT',
          is_template: asTemplate,
          signing_mode: document.signing_mode,
          distribution_method: document.distribution_method,
          email_subject: document.email_subject,
          email_message: document.email_message,
          date_format: document.date_format,
          redirect_url: document.redirect_url,
          initial_hash: document.initial_hash,
        },
      });

      const recipientIdMap = new Map<string, string>();
      const sourceRecipients =
        document.recipients.length > 0
          ? document.recipients
          : asTemplate
          ? [
              {
                id: 'placeholder',
                name: 'Pihak Pertama',
                email: 'pihak-1@template.local',
                role: 'SIGNER' as const,
                signing_order: 1,
              },
            ]
          : [];

      let firstCreatedRecId: string | null = null;
      for (let i = 0; i < sourceRecipients.length; i++) {
        const srcRec = sourceRecipients[i];
        const newRec = await tx.recipient.create({
          data: {
            document_id: clonedDoc.id,
            name: asTemplate && !document.is_template ? `Pihak ${i + 1}` : srcRec.name,
            email:
              asTemplate && !document.is_template
                ? `pihak-${i + 1}@template.local`
                : srcRec.email,
            role: srcRec.role,
            signing_order: srcRec.signing_order,
            signing_token: generateSigningToken(),
            status: 'PENDING',
          },
        });
        if (!firstCreatedRecId) firstCreatedRecId = newRec.id;
        recipientIdMap.set(srcRec.id, newRec.id);
      }

      if (asTemplate && firstCreatedRecId) {
        await tx.document.update({
          where: { id: clonedDoc.id },
          data: { direct_link_role: firstCreatedRecId },
        });
      }

      for (const f of document.fields) {
        const mappedRecId = recipientIdMap.get(f.recipient_id);
        if (!mappedRecId) continue;

        await tx.field.create({
          data: {
            document_id: clonedDoc.id,
            recipient_id: mappedRecId,
            type: f.type,
            page_number: f.page_number,
            pos_x: f.pos_x,
            pos_y: f.pos_y,
            width: f.width,
            height: f.height,
            label: f.label,
            placeholder: f.placeholder,
            required: f.required,
            read_only: f.read_only,
            value: f.read_only ? f.value : null,
            field_meta: f.field_meta ?? Prisma.JsonNull,
          },
        });
      }

      await appendAuditLog(tx, {
        documentId: clonedDoc.id,
        actorEmail: user.email,
        action: asTemplate ? 'DOCUMENT_UPLOADED' : 'DOCUMENT_DUPLICATED',
        ipAddress,
        userAgent,
        details: {
          source_document_id: document.id,
          is_template: asTemplate,
        },
      });

      return clonedDoc;
    });

    return NextResponse.json({ document: created }, { status: 201 });
  }

  // 4. GUNAKAN TEMPLATE (USE TEMPLATE)
  if (!document.is_template) {
    return NextResponse.json(
      { error: 'Dokumen sumber bukan merupakan template.' },
      { status: 400 }
    );
  }

  const emailCheck = new Set<string>();
  for (const m of input.recipient_mappings) {
    if (emailCheck.has(m.email)) {
      return NextResponse.json(
        { error: `Email penerima tidak boleh sama: ${m.email}` },
        { status: 400 }
      );
    }
    emailCheck.add(m.email);
  }

  const mappingByTemplateRecId = new Map(
    input.recipient_mappings.map((m) => [m.template_recipient_id, m])
  );

  for (const tplRec of document.recipients) {
    if (!mappingByTemplateRecId.has(tplRec.id)) {
      return NextResponse.json(
        { error: `Lengkapi data penerima untuk peran "${tplRec.name}".` },
        { status: 400 }
      );
    }
    if (input.send_immediately && tplRec.role === 'SIGNER') {
      const hasSig = document.fields.some(
        (f) =>
          f.recipient_id === tplRec.id &&
          (f.type === 'SIGNATURE' || f.type === 'INITIAL')
      );
      if (!hasSig) {
        return NextResponse.json(
          { error: `Peran "${tplRec.name}" belum memiliki kolom Tanda Tangan di template. Buka editor template terlebih dahulu.` },
          { status: 400 }
        );
      }
    }
  }

  const pdfBytes = await downloadPdfFromStorage(document.file_url);
  const newDocId = crypto.randomUUID();
  const newS3Key = `documents/${newDocId}/original.pdf`;

  await uploadPdfToStorage({
    key: newS3Key,
    body: pdfBytes,
    contentType: 'application/pdf',
    metadata: { 'document-id': newDocId },
  });

  const distributionMethod = input.distribution_method ?? document.distribution_method;
  const emailSubject =
    input.email_subject !== undefined ? input.email_subject : document.email_subject;
  const emailMessage =
    input.email_message !== undefined ? input.email_message : document.email_message;

  const spawnResult = await prisma.$transaction(async (tx) => {
    const newDoc = await tx.document.create({
      data: {
        id: newDocId,
        owner_id: user.id,
        folder_id: input.folder_id !== undefined ? input.folder_id : document.folder_id,
        title: (input.title || document.title).replace(/\s*\(Template\)$/i, '').slice(0, 180),
        file_url: newS3Key,
        status: input.send_immediately ? 'PENDING' : 'DRAFT',
        is_template: false,
        source_template_id: document.id,
        signing_mode: document.signing_mode,
        distribution_method: distributionMethod,
        email_subject: emailSubject || null,
        email_message: emailMessage || null,
        date_format: document.date_format,
        redirect_url: document.redirect_url,
        initial_hash: document.initial_hash,
      },
    });

    const recIdMap = new Map<string, string>();
    const createdRecipients = [];

    for (const tplRec of document.recipients) {
      const mapped = mappingByTemplateRecId.get(tplRec.id)!;
      const rec = await tx.recipient.create({
        data: {
          document_id: newDoc.id,
          name: mapped.name,
          email: mapped.email,
          role: tplRec.role,
          signing_order: tplRec.signing_order,
          signing_token: generateSigningToken(),
          status: 'PENDING',
        },
      });
      recIdMap.set(tplRec.id, rec.id);
      createdRecipients.push(rec);
    }

    for (const f of document.fields) {
      const targetRecId = recIdMap.get(f.recipient_id);
      if (!targetRecId) continue;

      await tx.field.create({
        data: {
          document_id: newDoc.id,
          recipient_id: targetRecId,
          type: f.type,
          page_number: f.page_number,
          pos_x: f.pos_x,
          pos_y: f.pos_y,
          width: f.width,
          height: f.height,
          label: f.label,
          placeholder: f.placeholder,
          required: f.required,
          read_only: f.read_only,
          value: f.read_only ? f.value : null,
          field_meta: f.field_meta ?? Prisma.JsonNull,
        },
      });
    }

    await appendAuditLog(tx, {
      documentId: newDoc.id,
      actorEmail: user.email,
      action: 'DOCUMENT_CREATED_FROM_TEMPLATE',
      ipAddress,
      userAgent,
      details: {
        template_id: document.id,
        template_title: document.title,
      },
    });

    let waveToNotify: typeof createdRecipients = [];
    if (input.send_immediately) {
      const activeActors = createdRecipients.filter((r) => r.role !== 'CC');
      const minOrder = Math.min(...activeActors.map((a) => a.signing_order));
      waveToNotify =
        newDoc.signing_mode === 'PARALLEL'
          ? activeActors
          : activeActors.filter((a) => a.signing_order === minOrder);

      if (waveToNotify.length > 0) {
        await tx.recipient.updateMany({
          where: { id: { in: waveToNotify.map((r) => r.id) } },
          data: { status: 'SENT', sent_at: new Date() },
        });
      }

      await appendAuditLog(tx, {
        documentId: newDoc.id,
        actorEmail: user.email,
        action: 'DOCUMENT_SENT',
        ipAddress,
        userAgent,
        details: {
          signing_mode: newDoc.signing_mode,
          distribution_method: distributionMethod,
          notified_recipients: waveToNotify.map((r) => r.email),
        },
      });
    }

    return { newDoc, waveToNotify };
  });

  if (input.send_immediately && distributionMethod === 'EMAIL' && spawnResult.waveToNotify.length > 0) {
    await Promise.all(
      spawnResult.waveToNotify.map((rec) =>
        sendSigningInviteEmail({
          recipientName: rec.name,
          recipientEmail: rec.email,
          recipientRole: rec.role,
          senderName: user.name,
          documentTitle: spawnResult.newDoc.title,
          signingToken: rec.signing_token,
          signingOrder: rec.signing_order,
          customSubject: emailSubject,
          customMessage: emailMessage,
        })
      )
    );
  }

  return NextResponse.json({ document: spawnResult.newDoc }, { status: 201 });
}
