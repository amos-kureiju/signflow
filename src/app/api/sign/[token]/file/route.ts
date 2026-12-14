import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { downloadPdfFromStorage } from '@/lib/storage';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  if (!/^[a-f0-9]{64}$/i.test(token)) {
    return NextResponse.json({ error: 'Tautan tidak valid.' }, { status: 400 });
  }

  const recipient = await prisma.recipient.findUnique({
    where: { signing_token: token },
    include: {
      document: {
        include: {
          recipients: {
            select: {
              id: true,
              role: true,
              signing_order: true,
              status: true,
            },
          },
        },
      },
    },
  });

  if (!recipient) {
    return NextResponse.json({ error: 'Tautan tidak ditemukan.' }, { status: 404 });
  }

  const { document } = recipient;
  if (document.status === 'DRAFT' || document.is_template) {
    return NextResponse.json(
      { error: 'Dokumen belum dikirim untuk ditandatangani.' },
      { status: 403 }
    );
  }

  const blockedByOrder =
    document.signing_mode === 'SEQUENTIAL' &&
    recipient.role !== 'CC' &&
    document.recipients.some(
      (r) =>
        r.role !== 'CC' &&
        r.signing_order < recipient.signing_order &&
        r.status !== 'SIGNED'
    );

  if (blockedByOrder && document.status === 'PENDING') {
    return NextResponse.json(
      { error: 'Dokumen menunggu giliran penerima urutan sebelumnya.' },
      { status: 403 }
    );
  }

  const targetKey =
    document.status === 'COMPLETED' && document.signed_file_url
      ? document.signed_file_url
      : document.file_url;

  const forceDownload = req.nextUrl.searchParams.get('download') === '1';

  try {
    const pdfBytes = await downloadPdfFromStorage(targetKey);
    const safeName =
      document.title.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80) || 'document';
    const suffix = document.status === 'COMPLETED' ? '-signed' : '';

    return new NextResponse(new Uint8Array(pdfBytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Length': String(pdfBytes.length),
        'Content-Disposition': `${forceDownload ? 'attachment' : 'inline'}; filename="${safeName}${suffix}.pdf"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    console.error('[sign/[token]/file GET] Error:', err instanceof Error ? err.message : 'unknown');
    return NextResponse.json(
      { error: 'Gagal memuat dokumen PDF dari penyimpanan.' },
      { status: 500 }
    );
  }
}
