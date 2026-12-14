import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { downloadPdfFromStorage } from '@/lib/storage';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: 'Autentikasi diperlukan.' }, { status: 401 });
  }

  const { id } = await context.params;
  const document = await prisma.document.findUnique({
    where: { id },
    select: {
      id: true,
      owner_id: true,
      title: true,
      file_url: true,
      signed_file_url: true,
      status: true,
    },
  });

  if (!document) {
    return NextResponse.json({ error: 'Dokumen tidak ditemukan.' }, { status: 404 });
  }

  if (document.owner_id !== user.id) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }

  const version = req.nextUrl.searchParams.get('version');
  const forceDownload = req.nextUrl.searchParams.get('download') === '1';

  const targetKey =
    version === 'original'
      ? document.file_url
      : document.signed_file_url && (version === 'signed' || document.status === 'COMPLETED')
      ? document.signed_file_url
      : document.file_url;

  try {
    const pdfBytes = await downloadPdfFromStorage(targetKey);
    const safeFileName = document.title.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80) || 'document';
    const suffix = targetKey === document.signed_file_url ? '-signed' : '';

    return new NextResponse(new Uint8Array(pdfBytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Length': String(pdfBytes.length),
        'Content-Disposition': `${forceDownload ? 'attachment' : 'inline'}; filename="${safeFileName}${suffix}.pdf"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    console.error('[documents/file GET] Error:', err instanceof Error ? err.message : 'unknown');
    return NextResponse.json(
      { error: 'Gagal mengambil file PDF dari penyimpanan S3.' },
      { status: 500 }
    );
  }
}
