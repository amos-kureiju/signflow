import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUser } from '@/lib/auth';
import { prisma } from '@/lib/db';

const patchFolderSchema = z.object({
  name: z.string().trim().min(1, 'Nama folder wajib diisi').max(60),
});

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
  const parsed = patchFolderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Nama folder tidak valid.' },
      { status: 400 }
    );
  }

  const folder = await prisma.folder.findFirst({
    where: { id, owner_id: user.id },
  });

  if (!folder) {
    return NextResponse.json({ error: 'Folder tidak ditemukan.' }, { status: 404 });
  }

  const updated = await prisma.folder.update({
    where: { id },
    data: { name: parsed.data.name },
    include: { _count: { select: { documents: true } } },
  });

  return NextResponse.json({ folder: updated });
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
  const folder = await prisma.folder.findFirst({
    where: { id, owner_id: user.id },
  });

  if (!folder) {
    return NextResponse.json({ error: 'Folder tidak ditemukan.' }, { status: 404 });
  }

  await prisma.folder.delete({ where: { id } });
  return NextResponse.json({ deleted: true });
}
