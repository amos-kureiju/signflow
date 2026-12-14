import React from 'react';
import { redirect } from 'next/navigation';
import { AppHeader } from '@/components/app-header';
import { getCurrentUser } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { isDocumentExpired } from '@/lib/format';

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/login');
  }

  const pendingRecs = await prisma.recipient.findMany({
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
  });

  let inboxCount = 0;
  for (const rec of pendingRecs) {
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

  return (
    <div className="min-h-screen bg-[#FAFAFA]">
      <AppHeader user={user} initialInboxCount={inboxCount} />
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}
