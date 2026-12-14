import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { isDocumentExpired } from '@/lib/format';
import { buildSigningUrl } from '@/lib/mailer';

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: 'Autentikasi diperlukan.' }, { status: 401 });
  }

  const myEmail = user.email.toLowerCase();

  const recipientRows = await prisma.recipient.findMany({
    where: {
      email: myEmail,
      document: {
        is_template: false,
        status: { not: 'DRAFT' },
      },
    },
    orderBy: { created_at: 'desc' },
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
            },
            orderBy: { signing_order: 'asc' },
          },
        },
      },
    },
  });

  const items = recipientRows.map((rec) => {
    const doc = rec.document;
    const expired = isDocumentExpired(doc.expires_at, doc.status);
    const blockedByOrder =
      doc.signing_mode === 'SEQUENTIAL' &&
      doc.recipients.some(
        (other) =>
          other.role !== 'CC' &&
          other.signing_order < rec.signing_order &&
          other.status !== 'SIGNED'
      );

    const canActNow =
      doc.status === 'PENDING' &&
      !expired &&
      rec.role !== 'CC' &&
      rec.status !== 'SIGNED' &&
      rec.status !== 'REJECTED' &&
      !blockedByOrder;

    return {
      recipient_id: rec.id,
      role: rec.role,
      recipient_status: rec.status,
      signing_order: rec.signing_order,
      signed_at: rec.signed_at,
      signing_token: rec.signing_token,
      signing_url: buildSigningUrl(rec.signing_token),
      can_act_now: canActNow,
      blocked_by_order: blockedByOrder,
      expired,
      document: {
        id: doc.id,
        title: doc.title,
        status: doc.status,
        signing_mode: doc.signing_mode,
        expires_at: doc.expires_at,
        created_at: doc.created_at,
        completed_at: doc.completed_at,
        owner_name: doc.owner.name,
        owner_email: doc.owner.email,
      },
    };
  });

  return NextResponse.json({ items });
}
