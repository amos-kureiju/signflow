import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { downloadPdfFromStorage } from '@/lib/storage';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  if (!/^[a-f0-9]{24,64}$/i.test(token)) {
    return NextResponse.json({ error: 'Tautan tidak valid.' }, { status: 400 });
  }

  const template = await prisma.document.findUnique({
    where: { direct_link_token: token },
    select: {
      id: true,
      title: true,
      file_url: true,
      is_template: true,
      direct_link_enabled: true,
    },
  });

  if (!template || !template.is_template || !template.direct_link_enabled) {
    return NextResponse.json({ error: 'Template tidak aktif.' }, { status: 404 });
  }

  try {
    const pdfBytes = await downloadPdfFromStorage(template.file_url);
    const safeName =
      template.title.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80) || 'template';

    return new NextResponse(new Uint8Array(pdfBytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Length': String(pdfBytes.length),
        'Content-Disposition': `inline; filename="${safeName}.pdf"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Gagal memuat file PDF.' }, { status: 500 });
  }
}
