import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { PDFDocument } from 'pdf-lib';
import { getCurrentUser } from '@/lib/auth';
import { appendAuditLog, generateSigningToken, sha256Hex } from '@/lib/crypto/audit-chain';
import { prisma } from '@/lib/db';
import { isDocumentExpired } from '@/lib/format';
import { buildDirectSigningUrl } from '@/lib/mailer';
import { extractRequestMeta } from '@/lib/request-meta';
import { uploadPdfToStorage } from '@/lib/storage';

const MAX_PDF_BYTES = 25 * 1024 * 1024; // 25 MB

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: 'Autentikasi diperlukan.' }, { status: 401 });
  }

  const typeParam = req.nextUrl.searchParams.get('type') || 'document';
  const isTemplateFilter =
    typeParam === 'template' ? true : typeParam === 'all' ? undefined : false;

  const [documents, folders, pendingInboxRecipients] = await Promise.all([
    prisma.document.findMany({
      where: {
        owner_id: user.id,
        ...(isTemplateFilter !== undefined ? { is_template: isTemplateFilter } : {}),
      },
      orderBy: { created_at: 'desc' },
      include: {
        folder: {
          select: { id: true, name: true, color: true },
        },
        recipients: {
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            signing_order: true,
            signing_token: true,
            status: true,
            signed_at: true,
            rejected_at: true,
            rejection_reason: true,
          },
          orderBy: { signing_order: 'asc' },
        },
        _count: {
          select: {
            fields: true,
            audit_logs: true,
          },
        },
      },
    }),
    prisma.folder.findMany({
      where: { owner_id: user.id },
      orderBy: { name: 'asc' },
      include: {
        _count: {
          select: { documents: true },
        },
      },
    }),
    prisma.recipient.findMany({
      where: {
        email: user.email.toLowerCase(),
        role: { in: ['SIGNER', 'APPROVER', 'VIEWER'] },
        status: { notIn: ['SIGNED', 'REJECTED'] },
        document: {
          is_template: false,
          status: 'PENDING',
        },
      },
      include: {
        document: {
          select: {
            signing_mode: true,
            expires_at: true,
            status: true,
            recipients: {
              select: {
                role: true,
                signing_order: true,
                status: true,
              },
            },
          },
        },
      },
    }),
  ]);

  let inboxCount = 0;
  for (const rec of pendingInboxRecipients) {
    if (isDocumentExpired(rec.document.expires_at, rec.document.status)) continue;
    if (rec.document.signing_mode === 'SEQUENTIAL') {
      const blocked = rec.document.recipients.some(
        (other) =>
          other.role !== 'CC' &&
          other.signing_order < rec.signing_order &&
          other.status !== 'SIGNED'
      );
      if (blocked) continue;
    }
    inboxCount++;
  }

  const normalizedUserEmail = user.email.toLowerCase();
  const formattedDocs = documents.map((doc) => {
    const myRec = doc.recipients.find(
      (r) =>
        r.email.toLowerCase() === normalizedUserEmail &&
        r.role !== 'CC' &&
        r.status !== 'SIGNED' &&
        r.status !== 'REJECTED'
    );

    let myActionToken: string | null = null;
    if (myRec && doc.status === 'PENDING' && !isDocumentExpired(doc.expires_at, doc.status)) {
      const blocked =
        doc.signing_mode === 'SEQUENTIAL' &&
        doc.recipients.some(
          (other) =>
            other.role !== 'CC' &&
            other.signing_order < myRec.signing_order &&
            other.status !== 'SIGNED'
        );
      if (!blocked) {
        myActionToken = myRec.signing_token;
      }
    }

    return {
      ...doc,
      direct_signing_url: doc.direct_link_token
        ? buildDirectSigningUrl(doc.direct_link_token)
        : null,
      my_action_token: myActionToken,
      recipients: doc.recipients.map(({ signing_token: _tok, ...rest }) => rest),
    };
  });

  return NextResponse.json({
    documents: formattedDocs,
    folders,
    inboxCount,
  });
}

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: 'Autentikasi diperlukan.' }, { status: 401 });
  }

  try {
    const formData = await req.formData();
    const file = formData.get('file');
    const rawTitle = formData.get('title');
    const rawFolderId = formData.get('folder_id');
    const rawIsTemplate = formData.get('is_template');
    const isTemplate = rawIsTemplate === 'true' || rawIsTemplate === '1';

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'File PDF wajib diunggah.' }, { status: 400 });
    }

    if (file.size === 0) {
      return NextResponse.json({ error: 'File PDF kosong.' }, { status: 400 });
    }

    if (file.size > MAX_PDF_BYTES) {
      return NextResponse.json(
        { error: 'Ukuran file PDF melebihi batas maksimum 25 MB.' },
        { status: 413 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const pdfBuffer = Buffer.from(arrayBuffer);

    if (pdfBuffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      return NextResponse.json(
        { error: 'File yang diunggah bukan dokumen PDF yang valid.' },
        { status: 400 }
      );
    }

    let pageCount = 0;
    try {
      const parsedPdf = await PDFDocument.load(pdfBuffer, { ignoreEncryption: false });
      pageCount = parsedPdf.getPageCount();
      if (pageCount < 1) {
        return NextResponse.json({ error: 'Dokumen PDF tidak memiliki halaman.' }, { status: 400 });
      }
    } catch {
      return NextResponse.json(
        { error: 'PDF rusak atau diproteksi kata sandi. Unggah PDF standar yang tidak terkunci.' },
        { status: 400 }
      );
    }

    let validFolderId: string | null = null;
    if (typeof rawFolderId === 'string' && rawFolderId.trim()) {
      const foundFolder = await prisma.folder.findFirst({
        where: { id: rawFolderId.trim(), owner_id: user.id },
        select: { id: true },
      });
      if (foundFolder) validFolderId = foundFolder.id;
    }

    const initialHash = sha256Hex(pdfBuffer);
    const documentId = crypto.randomUUID();
    const s3ObjectKey = `documents/${documentId}/original.pdf`;

    const derivedTitle =
      typeof rawTitle === 'string' && rawTitle.trim().length > 0
        ? rawTitle.trim().slice(0, 180)
        : file.name.replace(/\.pdf$/i, '').trim() || 'Dokumen Tanpa Judul';

    await uploadPdfToStorage({
      key: s3ObjectKey,
      body: pdfBuffer,
      contentType: 'application/pdf',
      metadata: {
        'document-id': documentId,
      },
    });

    const { ipAddress, userAgent } = extractRequestMeta(req);

    const createdDocument = await prisma.$transaction(async (tx) => {
      const doc = await tx.document.create({
        data: {
          id: documentId,
          owner_id: user.id,
          folder_id: validFolderId,
          title: derivedTitle,
          file_url: s3ObjectKey,
          status: 'DRAFT',
          is_template: isTemplate,
          initial_hash: initialHash,
        },
      });

      if (isTemplate) {
        const placeholder = await tx.recipient.create({
          data: {
            document_id: doc.id,
            name: 'Pihak Pertama',
            email: 'pihak-1@template.local',
            role: 'SIGNER',
            signing_order: 1,
            signing_token: generateSigningToken(),
            status: 'PENDING',
          },
        });

        await tx.document.update({
          where: { id: doc.id },
          data: { direct_link_role: placeholder.id },
        });
      }

      await appendAuditLog(tx, {
        documentId: doc.id,
        actorEmail: user.email,
        action: 'DOCUMENT_UPLOADED',
        ipAddress,
        userAgent,
        details: {
          title: doc.title,
          file_size_bytes: pdfBuffer.length,
          page_count: pageCount,
          is_template: isTemplate,
        },
      });

      return doc;
    });

    return NextResponse.json(
      {
        document: createdDocument,
        pageCount,
      },
      { status: 201 }
    );
  } catch (err) {
    console.error('[api/documents POST] Error:', err instanceof Error ? err.message : 'unknown');
    return NextResponse.json(
      {
        error:
          'Gagal mengunggah dokumen ke penyimpanan. Pastikan layanan database dan storage aktif.',
      },
      { status: 500 }
    );
  }
}
