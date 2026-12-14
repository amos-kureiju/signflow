import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUser } from '@/lib/auth';
import { clampNormalizedBox, isValidNormalizedBox } from '@/lib/coordinates';
import { appendAuditLog } from '@/lib/crypto/audit-chain';
import { prisma } from '@/lib/db';
import { extractRequestMeta } from '@/lib/request-meta';

const fieldMetaSchema = z
  .object({
    options: z.array(z.string().trim().min(1).max(120)).max(40).optional(),
    fontSize: z.number().min(8).max(32).optional(),
    textAlign: z.enum(['left', 'center', 'right']).optional(),
    defaultChecked: z.boolean().optional(),
  })
  .nullable()
  .optional();

const fieldItemSchema = z.object({
  id: z.string().uuid().optional(),
  recipient_id: z.string().uuid('Penerima kolom tidak valid'),
  type: z.enum([
    'SIGNATURE',
    'INITIAL',
    'NAME',
    'EMAIL',
    'DATE',
    'TEXT',
    'CHECKBOX',
    'DROPDOWN',
  ]),
  page_number: z.number().int().min(1, 'Nomor halaman minimal 1').max(2000),
  pos_x: z.number().min(0).max(100),
  pos_y: z.number().min(0).max(100),
  width: z.number().gt(0).max(100),
  height: z.number().gt(0).max(100),
  label: z.string().max(120).nullable().optional(),
  placeholder: z.string().max(160).nullable().optional(),
  required: z.boolean().optional().default(true),
  read_only: z.boolean().optional().default(false),
  value: z.string().max(2_000_000).nullable().optional(),
  field_meta: fieldMetaSchema,
});

const putFieldsSchema = z.object({
  document_id: z.string().uuid('ID dokumen tidak valid'),
  fields: z.array(fieldItemSchema).max(500),
});

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: 'Autentikasi diperlukan.' }, { status: 401 });
  }

  const documentId = req.nextUrl.searchParams.get('documentId');
  if (!documentId) {
    return NextResponse.json({ error: 'Parameter documentId wajib diisi.' }, { status: 400 });
  }

  const document = await prisma.document.findUnique({
    where: { id: documentId },
    select: { id: true, owner_id: true },
  });

  if (!document) {
    return NextResponse.json({ error: 'Dokumen tidak ditemukan.' }, { status: 404 });
  }

  if (document.owner_id !== user.id) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }

  const fields = await prisma.field.findMany({
    where: { document_id: documentId },
    orderBy: [{ page_number: 'asc' }, { created_at: 'asc' }],
  });

  return NextResponse.json({ fields });
}

export async function PUT(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: 'Autentikasi diperlukan.' }, { status: 401 });
  }

  const body = await req.json();
  const parsed = putFieldsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Data kolom tidak valid.' },
      { status: 400 }
    );
  }

  const { document_id: documentId, fields } = parsed.data;

  for (const field of fields) {
    if (
      !isValidNormalizedBox({
        pos_x: field.pos_x,
        pos_y: field.pos_y,
        width: field.width,
        height: field.height,
      })
    ) {
      return NextResponse.json(
        {
          error: `Posisi kolom di halaman ${field.page_number} berada di luar batas halaman.`,
        },
        { status: 400 }
      );
    }
  }

  const document = await prisma.document.findUnique({
    where: { id: documentId },
    include: {
      recipients: { select: { id: true } },
    },
  });

  if (!document) {
    return NextResponse.json({ error: 'Dokumen tidak ditemukan.' }, { status: 404 });
  }

  if (document.owner_id !== user.id) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }

  if (document.status !== 'DRAFT' && !document.is_template) {
    return NextResponse.json(
      { error: 'Tata letak kolom tidak dapat diubah setelah dokumen dikirim.' },
      { status: 409 }
    );
  }

  const validRecipientIds = new Set(document.recipients.map((r) => r.id));
  for (const field of fields) {
    if (!validRecipientIds.has(field.recipient_id)) {
      return NextResponse.json(
        { error: 'Terdapat kolom dengan penerima yang tidak terdaftar pada dokumen ini.' },
        { status: 400 }
      );
    }
  }

  const { ipAddress, userAgent } = extractRequestMeta(req);

  const savedFields = await prisma.$transaction(async (tx) => {
    await tx.field.deleteMany({
      where: { document_id: documentId },
    });

    const created = [];
    for (const item of fields) {
      const normalized = clampNormalizedBox({
        pos_x: item.pos_x,
        pos_y: item.pos_y,
        width: item.width,
        height: item.height,
      });

      const row = await tx.field.create({
        data: {
          ...(item.id ? { id: item.id } : {}),
          document_id: documentId,
          recipient_id: item.recipient_id,
          type: item.type,
          page_number: item.page_number,
          pos_x: normalized.pos_x,
          pos_y: normalized.pos_y,
          width: normalized.width,
          height: normalized.height,
          label: item.label ?? null,
          placeholder: item.placeholder ?? null,
          required: item.read_only ? false : item.required ?? true,
          read_only: item.read_only ?? false,
          value: item.value ?? null,
          field_meta: item.field_meta ? (item.field_meta as Prisma.InputJsonValue) : Prisma.JsonNull,
        },
      });
      created.push(row);
    }

    await appendAuditLog(tx, {
      documentId,
      actorEmail: user.email,
      action: 'FIELDS_SAVED',
      ipAddress,
      userAgent,
      details: {
        field_count: created.length,
      },
    });

    return created;
  });

  return NextResponse.json({ fields: savedFields });
}
