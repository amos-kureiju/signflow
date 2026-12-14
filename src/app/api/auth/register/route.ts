import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createSessionToken, hashPassword, SESSION_COOKIE_NAME } from '@/lib/auth';
import { prisma } from '@/lib/db';

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(100),
  email: z.string().trim().email('Format email tidak valid').transform((v) => v.toLowerCase()),
  password: z.string().min(8, 'Kata sandi minimal 8 karakter').max(128),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Input registrasi tidak valid.' },
        { status: 400 }
      );
    }

    const existing = await prisma.user.findUnique({
      where: { email: parsed.data.email },
      select: { id: true },
    });

    if (existing) {
      return NextResponse.json(
        { error: 'Email sudah terdaftar. Silakan masuk.' },
        { status: 409 }
      );
    }

    const passwordHash = await hashPassword(parsed.data.password);
    const user = await prisma.user.create({
      data: {
        name: parsed.data.name,
        email: parsed.data.email,
        password_hash: passwordHash,
      },
      select: { id: true, email: true, name: true },
    });

    const token = await createSessionToken(user);
    const res = NextResponse.json({ user }, { status: 201 });
    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });
    return res;
  } catch (err) {
    console.error('[auth/register] Error:', err instanceof Error ? err.message : 'unknown');
    return NextResponse.json(
      { error: 'Gagal memproses pendaftaran akun.' },
      { status: 500 }
    );
  }
}
