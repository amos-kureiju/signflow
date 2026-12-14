'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  Inbox,
  Loader2,
  PenLine,
  XCircle,
} from 'lucide-react';
import {
  DOCUMENT_STATUS_LABELS,
  formatDocumentDate,
  RECIPIENT_STATUS_LABELS,
  ROLE_LABELS,
} from '@/lib/format';

interface InboxItem {
  recipient_id: string;
  role: 'SIGNER' | 'APPROVER' | 'VIEWER' | 'CC';
  recipient_status: 'PENDING' | 'SENT' | 'VIEWED' | 'SIGNED' | 'REJECTED';
  signing_order: number;
  signed_at: string | null;
  signing_token: string;
  signing_url: string;
  can_act_now: boolean;
  blocked_by_order: boolean;
  expired: boolean;
  document: {
    id: string;
    title: string;
    status: 'PENDING' | 'COMPLETED' | 'REJECTED' | 'CANCELLED';
    signing_mode: 'PARALLEL' | 'SEQUENTIAL';
    expires_at: string | null;
    created_at: string;
    completed_at: string | null;
    owner_name: string;
    owner_email: string;
  };
}

export default function InboxPage() {
  const [items, setItems] = useState<InboxItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [tab, setTab] = useState<'ACTION' | 'ALL'>('ACTION');

  const fetchInbox = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/inbox');
      const data = await res.json();
      if (res.ok) {
        setItems(data.items || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchInbox();
  }, [fetchInbox]);

  const actionCount = items.filter((i) => i.can_act_now).length;
  const visible = tab === 'ACTION' ? items.filter((i) => i.can_act_now) : items;

  const getCtaLabel = (role: InboxItem['role']) => {
    if (role === 'APPROVER') return 'Setujui';
    if (role === 'VIEWER') return 'Tandai Dibaca';
    return 'Tandatangani';
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">Kotak Masuk</h1>
        <p className="mt-0.5 text-xs text-zinc-500">
          Dokumen yang dikirim ke alamat email akun Anda untuk ditandatangani atau ditinjau.
        </p>
      </div>

      <div className="inline-flex rounded-xl border border-zinc-200/80 bg-white p-1">
        <button
          type="button"
          onClick={() => setTab('ACTION')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
            tab === 'ACTION'
              ? 'bg-zinc-900 text-white'
              : 'text-zinc-600 hover:text-zinc-900'
          }`}
        >
          <span>Perlu Tindakan</span>
          <span
            className={`rounded-full px-1.5 text-[10px] ${
              tab === 'ACTION' ? 'bg-white/20 text-white' : 'bg-zinc-100 text-zinc-500'
            }`}
          >
            {actionCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setTab('ALL')}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
            tab === 'ALL'
              ? 'bg-zinc-900 text-white'
              : 'text-zinc-600 hover:text-zinc-900'
          }`}
        >
          <span>Semua Riwayat</span>
          <span
            className={`rounded-full px-1.5 text-[10px] ${
              tab === 'ALL' ? 'bg-white/20 text-white' : 'bg-zinc-100 text-zinc-500'
            }`}
          >
            {items.length}
          </span>
        </button>
      </div>

      <div className="rounded-2xl border border-zinc-200/90 bg-white shadow-xs">
        {loading ? (
          <div className="flex items-center justify-center py-20 text-xs text-zinc-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-zinc-400" />
            Memuat kotak masuk...
          </div>
        ) : visible.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-20 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-400">
              <Inbox className="h-5 w-5" />
            </div>
            <p className="mt-3 text-sm font-medium text-zinc-800">
              {tab === 'ACTION'
                ? 'Tidak ada dokumen yang menunggu tindakan Anda'
                : 'Belum ada dokumen masuk'}
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              Semua undangan dokumen ke email Anda akan otomatis muncul di sini.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-200/80 bg-zinc-50/60 text-[11px] font-medium text-zinc-500">
                <tr>
                  <th className="px-5 py-3">Tanggal</th>
                  <th className="px-4 py-3">Dokumen</th>
                  <th className="px-4 py-3">Pengirim</th>
                  <th className="px-4 py-3">Peran Anda</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {visible.map((item) => (
                  <tr key={item.recipient_id} className="transition hover:bg-zinc-50/70">
                    <td className="whitespace-nowrap px-5 py-3.5 text-zinc-500">
                      {formatDocumentDate(item.document.created_at, 'DD MMM YYYY')}
                    </td>

                    <td className="px-4 py-3.5 font-medium text-zinc-900">
                      {item.document.title}
                    </td>

                    <td className="px-4 py-3.5">
                      <div className="font-medium text-zinc-800">
                        {item.document.owner_name}
                      </div>
                      <div className="text-[11px] text-zinc-400">
                        {item.document.owner_email}
                      </div>
                    </td>

                    <td className="whitespace-nowrap px-4 py-3.5 text-zinc-600">
                      {ROLE_LABELS[item.role]}
                    </td>

                    <td className="whitespace-nowrap px-4 py-3.5">
                      {item.recipient_status === 'SIGNED' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Selesai
                        </span>
                      ) : item.recipient_status === 'REJECTED' ||
                        item.document.status === 'REJECTED' ? (
                        <span className="inline-flex items-center gap-1 text-red-600 font-medium">
                          <XCircle className="h-3.5 w-3.5" /> Ditolak
                        </span>
                      ) : item.blocked_by_order ? (
                        <span className="inline-flex items-center gap-1 text-zinc-400">
                          <Clock className="h-3.5 w-3.5" /> Menunggu giliran
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-sky-700 font-medium">
                          <Clock className="h-3.5 w-3.5" />{' '}
                          {DOCUMENT_STATUS_LABELS[item.document.status] ||
                            RECIPIENT_STATUS_LABELS[item.recipient_status]}
                        </span>
                      )}
                    </td>

                    <td className="whitespace-nowrap px-5 py-3.5 text-right">
                      {item.can_act_now ? (
                        <Link
                          href={`/sign/${item.signing_token}`}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#A2E771] px-3 py-1.5 text-xs font-semibold text-zinc-900 hover:bg-[#93dc5f]"
                        >
                          <PenLine className="h-3.5 w-3.5" />
                          <span>{getCtaLabel(item.role)}</span>
                        </Link>
                      ) : (
                        <Link
                          href={`/sign/${item.signing_token}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span>Buka</span>
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
