import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUser } from '@/lib/auth';
import { prisma } from '@/lib/db';

const createFolderSchema = z.object({
  name: z.string().trim().min(1, 'Nama folder wajib diisi').max(60),
  color: z.string().trim().max(24).default('zinc'),
});

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: 'Autentikasi diperlukan.' }, { status: 401 });
  }

  const folders = await prisma.folder.findMany({
    where: { owner_id: user.id },
    orderBy: { name: 'asc' },
    include: {
      _count: { select: { documents: true } },
    },
  });

  return NextResponse.json({ folders });
}

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: 'Autentikasi diperlukan.' }, { status: 401 });
  }

  const body = await req.json();
  const parsed = createFolderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Nama folder tidak valid.' },
      { status: 400 }
    );
  }

  const existing = await prisma.folder.findUnique({
    where: {
      owner_id_name: {
        owner_id: user.id,
        name: parsed.data.name,
      },
    },
  });

  if (existing) {
    return NextResponse.json({ error: 'Folder dengan nama tersebut sudah ada.' }, { status: 409 });
  }

  const folder = await prisma.folder.create({
    data: {
      owner_id: user.id,
      name: parsed.data.name,
      color: parsed.data.color,
    },
    include: {
      _count: { select: { documents: true } },
    },
  });

  return NextResponse.json({ folder }, { status: 201 });
}
