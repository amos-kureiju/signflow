import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUser } from '@/lib/auth';
import { appendAuditLog, generateSigningToken } from '@/lib/crypto/audit-chain';
import { embedFieldsAppendCertificateAndSignPdf } from '@/lib/crypto/pdf-signer';
import { prisma } from '@/lib/db';
import { FieldMetaOptions } from '@/lib/format';
import { getAppBaseUrl, sendDocumentCompletedEmail, sendSigningInviteEmail } from '@/lib/mailer';
import { extractRequestMeta } from '@/lib/request-meta';
import { downloadPdfFromStorage, uploadPdfToStorage } from '@/lib/storage';

const directSubmitSchema = z.object({
  signerName: z.string().trim().min(2, 'Nama lengkap minimal 2 karakter.').max(120),
  signerEmail: z
    .string()
    .trim()
    .email('Masukkan alamat email yang valid.')
    .transform((v) => v.toLowerCase()),
  fieldValues: z.record(z.string().uuid(), z.string().max(2_000_000)).default({}),
});

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  if (!/^[a-f0-9]{24,64}$/i.test(token)) {
    return NextResponse.json({ error: 'Tautan tidak valid.' }, { status: 400 });
  }

  const [template, sessionUser] = await Promise.all([
    prisma.document.findUnique({
      where: { direct_link_token: token },
      include: {
        owner: { select: { name: true, email: true } },
        recipients: { orderBy: { signing_order: 'asc' } },
        fields: { orderBy: [{ page_number: 'asc' }, { created_at: 'asc' }] },
      },
    }),
    getCurrentUser(),
  ]);

  if (!template || !template.is_template || !template.direct_link_enabled) {
    return NextResponse.json(
      { error: 'Tautan publik ini tidak ditemukan atau telah dinonaktifkan.' },
      { status: 404 }
    );
  }

  const targetRecipient =
    template.recipients.find((r) => r.id === template.direct_link_role) ||
    template.recipients[0];

  if (!targetRecipient) {
    return NextResponse.json(
      { error: 'Template ini belum memiliki konfigurasi penerima.' },
      { status: 400 }
    );
  }

  let savedSignature: string | null = null;
  let savedInitial: string | null = null;
  if (sessionUser) {
    const profile = await prisma.user.findUnique({
      where: { id: sessionUser.id },
      select: { saved_signature: true, saved_initial: true },
    });
    savedSignature = profile?.saved_signature ?? null;
    savedInitial = profile?.saved_initial ?? null;
  }

  return NextResponse.json({
    template: {
      id: template.id,
      title: template.title,
      date_format: template.date_format,
      redirect_url: template.redirect_url,
      owner_name: template.owner.name,
      owner_email: template.owner.email,
      recipients: template.recipients.map((r) => ({
        id: r.id,
        name: r.name,
        email: r.email,
        role: r.role,
        signing_order: r.signing_order,
      })),
      fields: template.fields,
    },
    targetRecipient: {
      id: targetRecipient.id,
      placeholderName: targetRecipient.name,
      role: targetRecipient.role,
    },
    prefillUser: sessionUser
      ? {
          name: sessionUser.name,
          email: sessionUser.email,
          savedSignature,
          savedInitial,
        }
      : null,
  });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  if (!/^[a-f0-9]{24,64}$/i.test(token)) {
    return NextResponse.json({ error: 'Tautan tidak valid.' }, { status: 400 });
  }

  const body = await req.json();
  const parsed = directSubmitSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Data pengisian tidak valid.' },
      { status: 400 }
    );
  }

  const template = await prisma.document.findUnique({
    where: { direct_link_token: token },
    include: {
      owner: { select: { name: true, email: true } },
      recipients: { orderBy: { signing_order: 'asc' } },
      fields: { orderBy: [{ page_number: 'asc' }, { created_at: 'asc' }] },
    },
  });

  if (!template || !template.is_template || !template.direct_link_enabled) {
    return NextResponse.json(
      { error: 'Tautan publik ini tidak aktif.' },
      { status: 404 }
    );
  }

  const targetTemplateRec =
    template.recipients.find((r) => r.id === template.direct_link_role) ||
    template.recipients[0];

  if (!targetTemplateRec) {
    return NextResponse.json(
      { error: 'Konfigurasi penerima template tidak ditemukan.' },
      { status: 400 }
    );
  }

  const { signerName, signerEmail, fieldValues } = parsed.data;
  const targetFields = template.fields.filter(
    (f) => f.recipient_id === targetTemplateRec.id && !f.read_only
  );

  for (const field of targetFields) {
    const submitted = (fieldValues[field.id] ?? '').trim();
    if (field.required) {
      if (field.type === 'CHECKBOX') {
        if (submitted !== 'true' && submitted !== '1') {
          return NextResponse.json(
            { error: `Kotak centang wajib di halaman ${field.page_number} harus dicentang.` },
            { status: 400 }
          );
        }
      } else if (!submitted) {
        return NextResponse.json(
          { error: `Kolom wajib di halaman ${field.page_number} belum diisi.` },
          { status: 400 }
        );
      }
    }
    if (submitted && (field.type === 'SIGNATURE' || field.type === 'INITIAL')) {
      if (!/^data:image\/(png|jpeg|jpg);base64,[A-Za-z0-9+/=]+$/i.test(submitted)) {
        return NextResponse.json(
          { error: 'Format tanda tangan tidak valid.' },
          { status: 400 }
        );
      }
    }
  }

  try {
    const originalPdfBuffer = await downloadPdfFromStorage(template.file_url);
    const newDocId = crypto.randomUUID();
    const newS3Key = `documents/${newDocId}/original.pdf`;

    await uploadPdfToStorage({
      key: newS3Key,
      body: originalPdfBuffer,
      contentType: 'application/pdf',
      metadata: { 'document-id': newDocId },
    });

    const { ipAddress, userAgent } = extractRequestMeta(req);
    const now = new Date();

    const result = await prisma.$transaction(
      async (tx) => {
        const cleanTitle = `${template.title.replace(/\s*\(Template\)$/i, '')} — ${signerName}`.slice(
          0,
          180
        );

        const newDoc = await tx.document.create({
          data: {
            id: newDocId,
            owner_id: template.owner_id,
            folder_id: template.folder_id,
            title: cleanTitle,
            file_url: newS3Key,
            status: 'PENDING',
            is_template: false,
            source_template_id: template.id,
            signing_mode: template.signing_mode,
            distribution_method: template.distribution_method,
            date_format: template.date_format,
            redirect_url: template.redirect_url,
            initial_hash: template.initial_hash,
          },
        });

        const recIdMap = new Map<string, string>();
        const createdRecipients = [];
        let directSigningToken = '';

        for (const tplRec of template.recipients) {
          const isDirectTarget = tplRec.id === targetTemplateRec.id;
          const newRecToken = generateSigningToken();
          if (isDirectTarget) directSigningToken = newRecToken;

          const createdRec = await tx.recipient.create({
            data: {
              document_id: newDoc.id,
              name: isDirectTarget ? signerName : tplRec.name,
              email: isDirectTarget ? signerEmail : tplRec.email,
              role: tplRec.role,
              signing_order: tplRec.signing_order,
              signing_token: newRecToken,
              status: isDirectTarget ? 'SIGNED' : 'PENDING',
              signed_at: isDirectTarget ? now : null,
              viewed_at: isDirectTarget ? now : null,
            },
          });
          recIdMap.set(tplRec.id, createdRec.id);
          createdRecipients.push(createdRec);
        }

        const createdFields = [];
        for (const tplField of template.fields) {
          const mappedRecId = recIdMap.get(tplField.recipient_id);
          if (!mappedRecId) continue;

          const isDirectField = tplField.recipient_id === targetTemplateRec.id;
          const val = tplField.read_only
            ? tplField.value
            : isDirectField
            ? (fieldValues[tplField.id] ?? '').trim() || null
            : null;

          const fRow = await tx.field.create({
            data: {
              document_id: newDoc.id,
              recipient_id: mappedRecId,
              type: tplField.type,
              page_number: tplField.page_number,
              pos_x: tplField.pos_x,
              pos_y: tplField.pos_y,
              width: tplField.width,
              height: tplField.height,
              label: tplField.label,
              placeholder: tplField.placeholder,
              required: tplField.required,
              read_only: tplField.read_only,
              value: val,
              field_meta: tplField.field_meta ?? Prisma.JsonNull,
            },
          });
          createdFields.push(fRow);
        }

        await appendAuditLog(tx, {
          documentId: newDoc.id,
          actorEmail: signerEmail,
          action: 'DIRECT_LINK_SUBMITTED',
          ipAddress,
          userAgent,
          details: {
            template_id: template.id,
            recipient_name: signerName,
          },
        });

        const remainingActors = createdRecipients.filter(
          (r) =>
            r.role !== 'CC' &&
            r.status !== 'SIGNED' &&
            !r.email.endsWith('@template.local')
        );

        if (remainingActors.length > 0) {
          const minOrder = Math.min(...remainingActors.map((a) => a.signing_order));
          const nextWave =
            newDoc.signing_mode === 'PARALLEL'
              ? remainingActors
              : remainingActors.filter((a) => a.signing_order === minOrder);

          if (nextWave.length > 0) {
            await tx.recipient.updateMany({
              where: { id: { in: nextWave.map((n) => n.id) } },
              data: { status: 'SENT', sent_at: now },
            });
          }

          return {
            completed: false as const,
            newDoc,
            directSigningToken,
            nextWave,
          };
        }

        // Langsung selesaikan & terbitkan PDF jika tidak ada penandatangan lanjutan
        const auditLogsBeforeSeal = await tx.auditLog.findMany({
          where: { document_id: newDoc.id },
          orderBy: { created_at: 'asc' },
        });

        const recById = new Map(createdRecipients.map((r) => [r.id, r]));

        const sealed = await embedFieldsAppendCertificateAndSignPdf({
          originalPdfBuffer,
          documentId: newDoc.id,
          documentTitle: newDoc.title,
          ownerEmail: template.owner.email,
          initialHash: newDoc.initial_hash,
          completedAt: now,
          fields: createdFields.map((f) => {
            const rec = recById.get(f.recipient_id)!;
            return {
              id: f.id,
              type: f.type,
              page_number: f.page_number,
              pos_x: f.pos_x,
              pos_y: f.pos_y,
              width: f.width,
              height: f.height,
              value: f.value,
              field_meta: (f.field_meta as FieldMetaOptions | null) ?? null,
              recipient_name: rec.name,
              recipient_email: rec.email,
            };
          }),
          recipients: createdRecipients.map((r) => ({
            name: r.name,
            email: r.email,
            role: r.role,
            signing_order: r.signing_order,
            status: r.status,
            signed_at: r.signed_at,
          })),
          auditLogs: auditLogsBeforeSeal.map((a) => ({
            actor_email: a.actor_email,
            action: a.action,
            ip_address: a.ip_address,
            user_agent: a.user_agent,
            details: (a.details as Record<string, unknown> | null) ?? null,
            prev_hash: a.prev_hash,
            current_hash: a.current_hash,
            created_at: a.created_at,
          })),
        });

        const signedS3Key = `documents/${newDoc.id}/completed-signed.pdf`;
        await uploadPdfToStorage({
          key: signedS3Key,
          body: sealed.signedPdfBuffer,
          contentType: 'application/pdf',
          metadata: { 'document-id': newDoc.id },
        });

        await tx.document.update({
          where: { id: newDoc.id },
          data: {
            status: 'COMPLETED',
            signed_file_url: signedS3Key,
            final_hash: sealed.finalHash,
            completed_at: now,
          },
        });

        await appendAuditLog(tx, {
          documentId: newDoc.id,
          actorEmail: signerEmail,
          action: 'DOCUMENT_COMPLETED_AND_SEALED',
          ipAddress,
          userAgent,
          details: {
            signed_s3_key: signedS3Key,
            total_pages: sealed.pageCount,
          },
        });

        return {
          completed: true as const,
          newDoc,
          directSigningToken,
          nextWave: [],
        };
      },
      { timeout: 30_000 }
    );

    if (!result.completed && result.nextWave.length > 0) {
      await Promise.allSettled(
        result.nextWave.map((rec) =>
          sendSigningInviteEmail({
            recipientName: rec.name,
            recipientEmail: rec.email,
            recipientRole: rec.role,
            senderName: template.owner.name,
            documentTitle: result.newDoc.title,
            signingToken: rec.signing_token,
            signingOrder: rec.signing_order,
          })
        )
      );
    } else if (result.completed) {
      await sendDocumentCompletedEmail({
        toEmail: template.owner.email,
        toName: template.owner.name,
        documentTitle: result.newDoc.title,
        viewUrl: `${getAppBaseUrl()}/documents/${result.newDoc.id}`,
      }).catch(() => undefined);
    }

    return NextResponse.json({
      documentId: result.newDoc.id,
      documentStatus: result.completed ? 'COMPLETED' : 'PENDING',
      signingToken: result.directSigningToken,
      redirectUrl: template.redirect_url,
    });
  } catch (err) {
    console.error('[api/direct/[token] POST] Error:', err instanceof Error ? err.message : 'unknown');
    return NextResponse.json(
      { error: 'Gagal memproses dokumen tautan publik.' },
      { status: 500 }
    );
  }
}
