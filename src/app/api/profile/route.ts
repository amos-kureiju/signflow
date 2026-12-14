import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  createSessionToken,
  getCurrentUser,
  hashPassword,
  SESSION_COOKIE_NAME,
  verifyPassword,
} from '@/lib/auth';
import { prisma } from '@/lib/db';

const dataUrlSchema = z
  .string()
  .max(2_000_000)
  .refine(
    (v) => /^data:image\/(png|jpeg|jpg);base64,[A-Za-z0-9+/=]+$/i.test(v),
    'Format gambar tanda tangan harus PNG atau JPEG.'
  );

const patchProfileSchema = z.object({
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(120).optional(),
  saved_signature: dataUrlSchema.nullable().optional(),
  saved_initial: dataUrlSchema.nullable().optional(),
  current_password: z.string().optional(),
  new_password: z.string().min(8, 'Kata sandi baru minimal 8 karakter').max(100).optional(),
});

export async function GET() {
  const sessionUser = await getCurrentUser();
  if (!sessionUser) {
    return NextResponse.json({ error: 'Autentikasi diperlukan.' }, { status: 401 });
  }

  const user = await prisma.user.findUnique({
    where: { id: sessionUser.id },
    select: {
      id: true,
      name: true,
      email: true,
      saved_signature: true,
      saved_initial: true,
      created_at: true,
    },
  });

  return NextResponse.json({ user });
}

export async function PATCH(req: NextRequest) {
  const sessionUser = await getCurrentUser();
  if (!sessionUser) {
    return NextResponse.json({ error: 'Autentikasi diperlukan.' }, { status: 401 });
  }

  const body = await req.json();
  const parsed = patchProfileSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Data profil tidak valid.' },
      { status: 400 }
    );
  }

  const input = parsed.data;
  const fullUser = await prisma.user.findUnique({
    where: { id: sessionUser.id },
  });

  if (!fullUser) {
    return NextResponse.json({ error: 'Pengguna tidak ditemukan.' }, { status: 404 });
  }

  let nextPasswordHash: string | undefined;
  if (input.new_password) {
    if (!input.current_password) {
      return NextResponse.json(
        { error: 'Masukkan kata sandi saat ini untuk mengganti kata sandi.' },
        { status: 400 }
      );
    }
    const ok = await verifyPassword(input.current_password, fullUser.password_hash);
    if (!ok) {
      return NextResponse.json({ error: 'Kata sandi saat ini tidak sesuai.' }, { status: 400 });
    }
    nextPasswordHash = await hashPassword(input.new_password);
  }

  const updated = await prisma.user.update({
    where: { id: sessionUser.id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.saved_signature !== undefined ? { saved_signature: input.saved_signature } : {}),
      ...(input.saved_initial !== undefined ? { saved_initial: input.saved_initial } : {}),
      ...(nextPasswordHash ? { password_hash: nextPasswordHash } : {}),
    },
    select: {
      id: true,
      name: true,
      email: true,
      saved_signature: true,
      saved_initial: true,
      created_at: true,
    },
  });

  const res = NextResponse.json({ user: updated });

  if (input.name && input.name !== sessionUser.name) {
    const newToken = await createSessionToken({
      id: updated.id,
      email: updated.email,
      name: updated.name,
    });
    res.cookies.set(SESSION_COOKIE_NAME, newToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });
  }

  return res;
}
