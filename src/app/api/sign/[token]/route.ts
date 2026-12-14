import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUser } from '@/lib/auth';
import { appendAuditLog, sha256Hex } from '@/lib/crypto/audit-chain';
import { embedFieldsAppendCertificateAndSignPdf } from '@/lib/crypto/pdf-signer';
import { prisma } from '@/lib/db';
import { FieldMetaOptions, isDocumentExpired } from '@/lib/format';
import {
  buildSigningUrl,
  getAppBaseUrl,
  sendDocumentCompletedEmail,
  sendDocumentRejectedEmail,
  sendSigningInviteEmail,
} from '@/lib/mailer';
import { extractRequestMeta } from '@/lib/request-meta';
import { downloadPdfFromStorage, uploadPdfToStorage } from '@/lib/storage';

const submitSignBodySchema = z.union([
  z.object({
    action: z.literal('reject'),
    reason: z
      .string()
      .trim()
      .min(2, 'Tuliskan alasan penolakan singkat.')
      .max(500, 'Alasan penolakan maksimal 500 karakter.'),
  }),
  z.object({
    action: z.literal('complete').optional(),
    signerName: z.string().trim().min(1).max(120).optional(),
    fieldValues: z.record(z.string().uuid(), z.string().max(2_000_000)).default({}),
  }),
]);

function validateTokenFormat(token: string): boolean {
  return /^[a-f0-9]{64}$/i.test(token);
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  if (!validateTokenFormat(token)) {
    return NextResponse.json({ error: 'Format tautan tidak valid.' }, { status: 400 });
  }

  const [recipient, sessionUser] = await Promise.all([
    prisma.recipient.findUnique({
      where: { signing_token: token },
      include: {
        document: {
          include: {
            owner: { select: { name: true, email: true } },
            recipients: {
              select: {
                id: true,
                name: true,
                email: true,
                role: true,
                signing_order: true,
                status: true,
                signed_at: true,
                rejected_at: true,
                rejection_reason: true,
              },
              orderBy: { signing_order: 'asc' },
            },
            fields: {
              orderBy: [{ page_number: 'asc' }, { created_at: 'asc' }],
            },
          },
        },
      },
    }),
    getCurrentUser(),
  ]);

  if (!recipient) {
    return NextResponse.json({ error: 'Tautan dokumen tidak ditemukan.' }, { status: 404 });
  }

  const { document } = recipient;
  if (document.status === 'DRAFT' || document.is_template) {
    return NextResponse.json(
      { error: 'Dokumen ini masih berupa draf dan belum dikirim.' },
      { status: 403 }
    );
  }

  const expired = isDocumentExpired(document.expires_at, document.status);

  const blockingEarlierSigners =
    document.signing_mode === 'SEQUENTIAL'
      ? document.recipients.filter(
          (r) =>
            r.role !== 'CC' &&
            r.signing_order < recipient.signing_order &&
            r.status !== 'SIGNED'
        )
      : [];

  const lockedByOrder = blockingEarlierSigners.length > 0;
  const canSignNow =
    document.status === 'PENDING' &&
    !expired &&
    recipient.status !== 'SIGNED' &&
    recipient.status !== 'REJECTED' &&
    recipient.role !== 'CC' &&
    !lockedByOrder;

  if (canSignNow && (recipient.status === 'PENDING' || recipient.status === 'SENT')) {
    const { ipAddress, userAgent } = extractRequestMeta(req);
    const viewedAt = new Date();
    await prisma.$transaction(async (tx) => {
      await tx.recipient.update({
        where: { id: recipient.id },
        data: { status: 'VIEWED', viewed_at: viewedAt },
      });
      await appendAuditLog(tx, {
        documentId: document.id,
        actorEmail: recipient.email,
        action: 'DOCUMENT_VIEWED',
        ipAddress,
        userAgent,
        details: {
          recipient_id: recipient.id,
          recipient_name: recipient.name,
          signing_order: recipient.signing_order,
        },
      });
    });
    recipient.status = 'VIEWED';
    recipient.viewed_at = viewedAt;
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

  const rejectedBy = document.recipients.find((r) => r.status === 'REJECTED') ?? null;

  return NextResponse.json({
    recipient: {
      id: recipient.id,
      name: recipient.name,
      email: recipient.email,
      role: recipient.role,
      signing_order: recipient.signing_order,
      status: recipient.status,
      signed_at: recipient.signed_at,
      rejected_at: recipient.rejected_at,
      rejection_reason: recipient.rejection_reason,
    },
    document: {
      id: document.id,
      title: document.title,
      status: document.status,
      signing_mode: document.signing_mode,
      date_format: document.date_format,
      redirect_url: document.redirect_url,
      expires_at: document.expires_at,
      completed_at: document.completed_at,
      rejected_at: document.rejected_at,
      cancelled_at: document.cancelled_at,
      cancel_reason: document.cancel_reason,
      owner_name: document.owner.name,
      owner_email: document.owner.email,
      recipients: document.recipients,
      fields: document.fields,
    },
    rejectedBy: rejectedBy
      ? {
          name: rejectedBy.name,
          email: rejectedBy.email,
          reason: rejectedBy.rejection_reason,
        }
      : null,
    savedSignature,
    savedInitial,
    expired,
    canSignNow,
    lockedByOrder,
    waitingOnOrders: blockingEarlierSigners.map((r) => ({
      name: r.name,
      signing_order: r.signing_order,
    })),
  });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  if (!validateTokenFormat(token)) {
    return NextResponse.json({ error: 'Format tautan tidak valid.' }, { status: 400 });
  }

  const body = await req.json();
  const parsed = submitSignBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Permintaan tidak valid.' },
      { status: 400 }
    );
  }

  const input = parsed.data;
  const { ipAddress, userAgent } = extractRequestMeta(req);

  try {
    const outcome = await prisma.$transaction(
      async (tx) => {
        const recipient = await tx.recipient.findUnique({
          where: { signing_token: token },
        });

        if (!recipient) {
          return { httpStatus: 404, payload: { error: 'Tautan tidak ditemukan.' } };
        }

        await tx.$queryRaw`SELECT id FROM documents WHERE id = ${recipient.document_id} FOR UPDATE`;

        const document = await tx.document.findUnique({
          where: { id: recipient.document_id },
          include: {
            owner: { select: { name: true, email: true } },
            recipients: { orderBy: { signing_order: 'asc' } },
            fields: { orderBy: [{ page_number: 'asc' }, { created_at: 'asc' }] },
          },
        });

        if (!document) {
          return { httpStatus: 404, payload: { error: 'Dokumen tidak ditemukan.' } };
        }

        if (document.status !== 'PENDING') {
          return {
            httpStatus: 409,
            payload: {
              error: 'Dokumen ini sudah tidak menerima tanda tangan baru.',
            },
          };
        }

        if (isDocumentExpired(document.expires_at, document.status)) {
          return {
            httpStatus: 410,
            payload: {
              error: 'Masa berlaku dokumen ini telah berakhir.',
            },
          };
        }

        const currentRecipient = document.recipients.find((r) => r.id === recipient.id)!;
        if (currentRecipient.status === 'SIGNED' || currentRecipient.status === 'REJECTED') {
          return {
            httpStatus: 409,
            payload: { error: 'Tindakan Anda pada dokumen ini sudah tercatat sebelumnya.' },
          };
        }

        if (currentRecipient.role === 'CC') {
          return {
            httpStatus: 403,
            payload: { error: 'Penerima tembusan (CC) hanya dapat melihat dokumen.' },
          };
        }

        const blockingEarlier =
          document.signing_mode === 'SEQUENTIAL'
            ? document.recipients.filter(
                (r) =>
                  r.role !== 'CC' &&
                  r.signing_order < currentRecipient.signing_order &&
                  r.status !== 'SIGNED'
              )
            : [];

        if (blockingEarlier.length > 0) {
          return {
            httpStatus: 403,
            payload: {
              error: `Menunggu giliran penerima sebelumnya (${blockingEarlier[0].name}).`,
            },
          };
        }

        // === AKSI PENOLAKAN DOKUMEN (REJECT) ===
        if ('action' in input && input.action === 'reject') {
          const rejectedAt = new Date();
          await tx.recipient.update({
            where: { id: currentRecipient.id },
            data: {
              status: 'REJECTED',
              rejected_at: rejectedAt,
              rejection_reason: input.reason,
            },
          });

          await tx.document.update({
            where: { id: document.id },
            data: {
              status: 'REJECTED',
              rejected_at: rejectedAt,
            },
          });

          await appendAuditLog(tx, {
            documentId: document.id,
            actorEmail: currentRecipient.email,
            action: 'RECIPIENT_REJECTED',
            ipAddress,
            userAgent,
            details: {
              recipient_id: currentRecipient.id,
              recipient_name: currentRecipient.name,
              reason: input.reason,
            },
          });

          return {
            httpStatus: 200,
            rejectedInfo: {
              ownerEmail: document.owner.email,
              ownerName: document.owner.name,
              rejectedByName: currentRecipient.name,
              rejectedByEmail: currentRecipient.email,
              reason: input.reason,
              documentId: document.id,
              documentTitle: document.title,
            },
            payload: {
              documentStatus: 'REJECTED' as const,
              rejectedAt: rejectedAt.toISOString(),
            },
          };
        }

        // === AKSI PENYELESAIAN (SIGNER / APPROVER / VIEWER) ===
        const fieldValues = input.fieldValues || {};
        const effectiveName = input.signerName?.trim() || currentRecipient.name;
        const myEditableFields = document.fields.filter(
          (f) => f.recipient_id === currentRecipient.id && !f.read_only
        );

        for (const field of myEditableFields) {
          const rawVal = fieldValues[field.id] ?? field.value ?? '';
          const submitted = rawVal.trim();

          if (field.required) {
            if (field.type === 'CHECKBOX') {
              if (submitted !== 'true' && submitted !== '1') {
                return {
                  httpStatus: 400,
                  payload: {
                    error: `Kotak centang wajib di halaman ${field.page_number} harus dicentang.`,
                  },
                };
              }
            } else if (!submitted) {
              return {
                httpStatus: 400,
                payload: {
                  error: `Kolom wajib di halaman ${field.page_number} belum diisi.`,
                },
              };
            }
          }

          if (submitted && (field.type === 'SIGNATURE' || field.type === 'INITIAL')) {
            if (!/^data:image\/(png|jpeg|jpg);base64,[A-Za-z0-9+/=]+$/i.test(submitted)) {
              return {
                httpStatus: 400,
                payload: {
                  error: 'Format tanda tangan tidak valid.',
                },
              };
            }
          }
        }

        for (const field of myEditableFields) {
          const rawVal = fieldValues[field.id];
          if (rawVal !== undefined) {
            await tx.field.update({
              where: { id: field.id },
              data: { value: rawVal.trim() },
            });
          }
        }

        const signedAt = new Date();
        await tx.recipient.update({
          where: { id: currentRecipient.id },
          data: {
            name: effectiveName,
            status: 'SIGNED',
            signed_at: signedAt,
          },
        });

        const auditAction =
          currentRecipient.role === 'APPROVER'
            ? 'RECIPIENT_APPROVED'
            : currentRecipient.role === 'VIEWER'
            ? 'RECIPIENT_VIEWED_CONFIRMED'
            : 'RECIPIENT_SIGNED';

        await appendAuditLog(tx, {
          documentId: document.id,
          actorEmail: currentRecipient.email,
          action: auditAction,
          ipAddress,
          userAgent,
          details: {
            recipient_id: currentRecipient.id,
            recipient_name: effectiveName,
            role: currentRecipient.role,
            signing_order: currentRecipient.signing_order,
            fields_completed: myEditableFields.length,
          },
        });

        const updatedRecipients = await tx.recipient.findMany({
          where: { document_id: document.id },
          orderBy: { signing_order: 'asc' },
        });

        const remainingActiveActors = updatedRecipients.filter(
          (r) => r.role !== 'CC' && r.status !== 'SIGNED'
        );

        if (remainingActiveActors.length > 0) {
          let nextWaveToNotify: typeof remainingActiveActors = [];
          if (document.signing_mode === 'SEQUENTIAL') {
            const nextOrder = Math.min(...remainingActiveActors.map((r) => r.signing_order));
            nextWaveToNotify = remainingActiveActors.filter(
              (r) => r.signing_order === nextOrder && r.status === 'PENDING'
            );

            if (nextWaveToNotify.length > 0) {
              await tx.recipient.updateMany({
                where: { id: { in: nextWaveToNotify.map((r) => r.id) } },
                data: { status: 'SENT', sent_at: new Date() },
              });
            }
          }

          return {
            httpStatus: 200,
            nextWaveToNotify,
            senderName: document.owner.name,
            documentTitle: document.title,
            emailSubject: document.email_subject,
            emailMessage: document.email_message,
            expiresAt: document.expires_at,
            distributionMethod: document.distribution_method,
            payload: {
              documentStatus: 'PENDING' as const,
              signedAt: signedAt.toISOString(),
              remainingSignersCount: remainingActiveActors.length,
              redirectUrl: document.redirect_url,
              finalHash: null,
            },
          };
        }

        // === SEMUA PIHAK SELESAI -> TERBITKAN PDF FINAL ===
        const originalPdfBuffer = await downloadPdfFromStorage(document.file_url);
        const verifiedInitialHash = sha256Hex(originalPdfBuffer);

        if (verifiedInitialHash !== document.initial_hash) {
          throw new Error('Verifikasi keutuhan berkas dokumen asli gagal.');
        }

        const allUpdatedFields = await tx.field.findMany({
          where: { document_id: document.id },
          include: {
            recipient: { select: { name: true, email: true } },
          },
          orderBy: [{ page_number: 'asc' }, { created_at: 'asc' }],
        });

        const auditLogsBeforeSeal = await tx.auditLog.findMany({
          where: { document_id: document.id },
          orderBy: { created_at: 'asc' },
        });

        const completedAt = new Date();
        const sealed = await embedFieldsAppendCertificateAndSignPdf({
          originalPdfBuffer,
          documentId: document.id,
          documentTitle: document.title,
          ownerEmail: document.owner.email,
          initialHash: document.initial_hash,
          completedAt,
          fields: allUpdatedFields.map((f) => ({
            id: f.id,
            type: f.type,
            page_number: f.page_number,
            pos_x: f.pos_x,
            pos_y: f.pos_y,
            width: f.width,
            height: f.height,
            value: f.value,
            field_meta: (f.field_meta as FieldMetaOptions | null) ?? null,
            recipient_name: f.recipient.name,
            recipient_email: f.recipient.email,
          })),
          recipients: updatedRecipients.map((r) => ({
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

        const signedS3Key = `documents/${document.id}/completed-signed.pdf`;
        await uploadPdfToStorage({
          key: signedS3Key,
          body: sealed.signedPdfBuffer,
          contentType: 'application/pdf',
          metadata: {
            'document-id': document.id,
          },
        });

        await tx.document.update({
          where: { id: document.id },
          data: {
            status: 'COMPLETED',
            signed_file_url: signedS3Key,
            final_hash: sealed.finalHash,
            completed_at: completedAt,
          },
        });

        await appendAuditLog(tx, {
          documentId: document.id,
          actorEmail: currentRecipient.email,
          action: 'DOCUMENT_COMPLETED_AND_SEALED',
          ipAddress,
          userAgent,
          details: {
            signed_s3_key: signedS3Key,
            total_pages: sealed.pageCount,
          },
        });

        return {
          httpStatus: 200,
          completedInfo: {
            documentId: document.id,
            documentTitle: document.title,
            ownerName: document.owner.name,
            ownerEmail: document.owner.email,
            ccRecipients: updatedRecipients.filter((r) => r.role === 'CC'),
          },
          payload: {
            documentStatus: 'COMPLETED' as const,
            signedAt: signedAt.toISOString(),
            remainingSignersCount: 0,
            redirectUrl: document.redirect_url,
            finalHash: sealed.finalHash,
          },
        };
      },
      { timeout: 30_000 }
    );

    if (outcome.httpStatus !== 200) {
      return NextResponse.json(outcome.payload, { status: outcome.httpStatus });
    }

    if ('rejectedInfo' in outcome && outcome.rejectedInfo) {
      const info = outcome.rejectedInfo;
      await sendDocumentRejectedEmail({
        toEmail: info.ownerEmail,
        toName: info.ownerName,
        rejectedByName: info.rejectedByName,
        rejectedByEmail: info.rejectedByEmail,
        reason: info.reason,
        documentTitle: info.documentTitle,
        documentUrl: `${getAppBaseUrl()}/documents/${info.documentId}`,
      }).catch(() => undefined);

      return NextResponse.json(outcome.payload);
    }

    if (
      'nextWaveToNotify' in outcome &&
      outcome.nextWaveToNotify &&
      outcome.nextWaveToNotify.length > 0 &&
      outcome.distributionMethod !== 'LINK_ONLY'
    ) {
      const deliveries = await Promise.all(
        outcome.nextWaveToNotify.map((nextRecipient) =>
          sendSigningInviteEmail({
            recipientName: nextRecipient.name,
            recipientEmail: nextRecipient.email,
            recipientRole: nextRecipient.role,
            senderName: outcome.senderName,
            documentTitle: outcome.documentTitle,
            signingToken: nextRecipient.signing_token,
            signingOrder: nextRecipient.signing_order,
            customSubject: outcome.emailSubject,
            customMessage: outcome.emailMessage,
            expiresAt: outcome.expiresAt,
          })
        )
      );

      return NextResponse.json({
        ...outcome.payload,
        nextWaveDeliveries: deliveries,
      });
    }

    if ('completedInfo' in outcome && outcome.completedInfo) {
      const info = outcome.completedInfo;
      await Promise.allSettled([
        sendDocumentCompletedEmail({
          toEmail: info.ownerEmail,
          toName: info.ownerName,
          documentTitle: info.documentTitle,
          viewUrl: `${getAppBaseUrl()}/documents/${info.documentId}`,
        }),
        ...info.ccRecipients.map((cc) =>
          sendDocumentCompletedEmail({
            toEmail: cc.email,
            toName: cc.name,
            documentTitle: info.documentTitle,
            viewUrl: buildSigningUrl(cc.signing_token),
          })
        ),
      ]);
    }

    return NextResponse.json(outcome.payload);
  } catch (err) {
    console.error('[api/sign/[token] POST] Error:', err instanceof Error ? err.message : 'unknown');
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : 'Terjadi kegagalan saat memproses penyelesaian dokumen.',
      },
      { status: 500 }
    );
  }
}
