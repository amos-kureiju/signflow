'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { FileText, Inbox, LayoutTemplate, Mail, PenLine, Settings } from 'lucide-react';
import { getInitials } from '@/lib/format';
import { LogoutButton } from './logout-button';

export function AppHeader({
  user,
  initialInboxCount = 0,
}: {
  user: { id: string; name: string; email: string };
  initialInboxCount?: number;
}) {
  const pathname = usePathname();
  const [inboxCount, setInboxCount] = useState(initialInboxCount);

  useEffect(() => {
    setInboxCount(initialInboxCount);
  }, [initialInboxCount]);

  const navItems = [
    {
      href: '/',
      label: 'Dokumen',
      icon: FileText,
      active: pathname === '/' || pathname.startsWith('/documents/'),
    },
    {
      href: '/templates',
      label: 'Template',
      icon: LayoutTemplate,
      active: pathname.startsWith('/templates'),
    },
    {
      href: '/inbox',
      label: 'Kotak Masuk',
      icon: Inbox,
      active: pathname.startsWith('/inbox'),
      badge: inboxCount,
    },
    {
      href: '/settings',
      label: 'Pengaturan',
      icon: Settings,
      active: pathname.startsWith('/settings'),
    },
  ];

  return (
    <header className="sticky top-0 z-30 h-14 border-b border-zinc-200/80 bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-full max-w-7xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-900 text-[#A2E771]">
              <PenLine className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold tracking-tight text-zinc-900">
              SignFlow
            </span>
          </Link>

          <nav className="flex items-center gap-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    item.active
                      ? 'bg-zinc-100 text-zinc-900'
                      : 'text-zinc-500 hover:bg-zinc-50 hover:text-zinc-900'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                  {typeof item.badge === 'number' && item.badge > 0 && (
                    <span className="ml-0.5 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#A2E771] px-1 text-[10px] font-semibold text-zinc-900">
                      {item.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2.5">
          <a
            href="http://localhost:8025"
            target="_blank"
            rel="noreferrer"
            className="hidden items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-600 transition hover:bg-zinc-50 hover:text-zinc-900 md:inline-flex"
            title="Buka Mailpit (kotak surat pengujian lokal)"
          >
            <Mail className="h-3.5 w-3.5 text-zinc-400" />
            <span>Email Lokal</span>
          </a>

          <Link
            href="/settings"
            className="hidden items-center gap-2 rounded-lg px-2 py-1 transition hover:bg-zinc-50 sm:flex"
          >
            <div className="flex h-7 w-7 items-center justify-center rounded-full bg-zinc-900 text-[11px] font-semibold text-white">
              {getInitials(user.name)}
            </div>
            <div className="text-left leading-tight">
              <div className="max-w-[130px] truncate text-xs font-medium text-zinc-900">
                {user.name}
              </div>
              <div className="max-w-[130px] truncate text-[11px] text-zinc-400">
                {user.email}
              </div>
            </div>
          </Link>

          <LogoutButton />
        </div>
      </div>
    </header>
  );
}
