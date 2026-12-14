'use client';

import React from 'react';
import {
  Ban,
  Check,
  CheckCheck,
  Eye,
  FileUp,
  Pencil,
  Send,
  XCircle,
} from 'lucide-react';
import {
  ActivityCategory,
  describeAuditAction,
  parseUserAgentSummary,
} from '@/lib/format';

export interface AuditLogView {
  id: string;
  actor_email: string;
  action: string;
  details?: Record<string, unknown> | null;
  ip_address: string;
  user_agent: string;
  created_at: string;
}

function renderCategoryNode(category: ActivityCategory) {
  switch (category) {
    case 'completed':
      return (
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
          <CheckCheck className="h-3.5 w-3.5" />
        </span>
      );
    case 'signed':
      return (
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 ring-1 ring-emerald-200">
          <Check className="h-3.5 w-3.5" />
        </span>
      );
    case 'viewed':
      return (
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-sky-50 text-sky-600 ring-1 ring-sky-200">
          <Eye className="h-3.5 w-3.5" />
        </span>
      );
    case 'sent':
      return (
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-zinc-100 text-zinc-700">
          <Send className="h-3 w-3" />
        </span>
      );
    case 'rejected':
      return (
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-red-50 text-red-600 ring-1 ring-red-200">
          <XCircle className="h-3.5 w-3.5" />
        </span>
      );
    case 'cancelled':
      return (
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-zinc-100 text-zinc-500">
          <Ban className="h-3.5 w-3.5" />
        </span>
      );
    case 'created':
      return (
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-zinc-100 text-zinc-700">
          <FileUp className="h-3.5 w-3.5" />
        </span>
      );
    case 'edited':
    default:
      return (
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-zinc-100 text-zinc-500">
          <Pencil className="h-3 w-3" />
        </span>
      );
  }
}

export function AuditTrailCard({ logs }: { logs: AuditLogView[] }) {
  const ordered = [...logs].reverse();

  return (
    <div className="rounded-2xl border border-zinc-200/90 bg-white p-5 shadow-xs">
      <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
        <h3 className="text-sm font-semibold text-zinc-900">Riwayat Aktivitas</h3>
        <span className="text-[11px] text-zinc-400">{logs.length} aktivitas</span>
      </div>

      {ordered.length === 0 ? (
        <p className="py-6 text-center text-xs text-zinc-400">Belum ada aktivitas.</p>
      ) : (
        <div className="relative mt-4 space-y-4">
          {ordered.map((log, idx) => {
            const { label, category } = describeAuditAction(
              log.action,
              log.actor_email,
              log.details ?? null
            );
            const isLast = idx === ordered.length - 1;
            const reason =
              typeof log.details?.reason === 'string' && log.details.reason
                ? log.details.reason
                : null;

            return (
              <div key={log.id} className="relative flex gap-3">
                {!isLast && (
                  <div className="absolute left-3 top-6 -bottom-4 w-px bg-zinc-100" />
                )}
                <div className="relative z-10 shrink-0">{renderCategoryNode(category)}</div>
                <div className="min-w-0 flex-1 pt-0.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-xs font-medium text-zinc-900">{label}</p>
                    <time className="text-[11px] text-zinc-400">
                      {new Date(log.created_at).toLocaleString('id-ID', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-zinc-500">
                    {log.actor_email} • {parseUserAgentSummary(log.user_agent)}
                  </p>
                  {reason && (
                    <div className="mt-1.5 rounded-lg border border-red-100 bg-red-50/70 px-2.5 py-1.5 text-[11px] text-red-700">
                      Alasan: &ldquo;{reason}&rdquo;
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
