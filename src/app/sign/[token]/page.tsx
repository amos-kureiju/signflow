'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowDown,
  Ban,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Loader2,
  Lock,
  PenLine,
  PenTool,
  Stamp,
  TimerOff,
  X,
  XCircle,
} from 'lucide-react';
import {
  FieldOverlay,
  OverlayFieldItem,
  OverlayRecipientInfo,
} from '@/components/field-overlay';
import { PdfViewer } from '@/components/pdf-viewer';
import { SignaturePadModal } from '@/components/signature-pad-modal';
import { formatDocumentDate, ROLE_LABELS } from '@/lib/format';

interface PublicSignPayload {
  recipient: {
    id: string;
    name: string;
    email: string;
    role: 'SIGNER' | 'APPROVER' | 'VIEWER' | 'CC';
    signing_order: number;
    status: 'PENDING' | 'SENT' | 'VIEWED' | 'SIGNED' | 'REJECTED';
    signed_at: string | null;
    rejected_at: string | null;
    rejection_reason: string | null;
  };
  document: {
    id: string;
    title: string;
    status: 'DRAFT' | 'PENDING' | 'COMPLETED' | 'REJECTED' | 'CANCELLED';
    signing_mode: 'PARALLEL' | 'SEQUENTIAL';
    date_format: string;
    redirect_url: string | null;
    expires_at: string | null;
    completed_at: string | null;
    cancel_reason: string | null;
    owner_name: string;
    owner_email: string;
    recipients: Array<{
      id: string;
      name: string;
      email: string;
      role: string;
      signing_order: number;
      status: string;
      signed_at: string | null;
    }>;
    fields: OverlayFieldItem[];
  };
  rejectedBy: {
    name: string;
    email: string;
    reason: string | null;
  } | null;
  savedSignature: string | null;
  savedInitial: string | null;
  expired: boolean;
  canSignNow: boolean;
  lockedByOrder: boolean;
  waitingOnOrders: Array<{ name: string; signing_order: number }>;
}

export default function PublicTokenSigningPage() {
  const params = useParams<{ token: string }>();
  const token = params.token;

  const [sessionData, setSessionData] = useState<PublicSignPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Signer inputs & prepared graphics
  const [signerName, setSignerName] = useState<string>('');
  const [preparedSig, setPreparedSig] = useState<string | null>(null);
  const [preparedInitial, setPreparedInitial] = useState<string | null>(null);
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});

  // Interactive modals & guided navigation
  const [highlightedFieldId, setHighlightedFieldId] = useState<string | null>(null);
  const [sigModalTarget, setSigModalTarget] = useState<{
    mode: 'SIGNATURE' | 'INITIAL';
    fieldId?: string;
  } | null>(null);
  const [confirmCompleteOpen, setConfirmCompleteOpen] = useState<boolean>(false);
  const [rejectModalOpen, setRejectModalOpen] = useState<boolean>(false);
  const [rejectReason, setRejectReason] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [justFinished, setJustFinished] = useState<boolean>(false);

  const fetchSession = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/sign/${token}`);
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Tautan dokumen tidak valid.');
        setLoading(false);
        return;
      }

      const payload = data as PublicSignPayload;
      setSessionData(payload);
      setSignerName(payload.recipient.name);
      if (payload.savedSignature) setPreparedSig(payload.savedSignature);
      if (payload.savedInitial) setPreparedInitial(payload.savedInitial);

      const formattedToday = formatDocumentDate(
        new Date(),
        payload.document.date_format || 'DD MMM YYYY'
      );

      const initialMap: Record<string, string> = {};
      for (const f of payload.document.fields) {
        if (f.value) {
          initialMap[f.id] = f.value;
        } else if (f.recipient_id === payload.recipient.id && !f.read_only) {
          if (f.type === 'DATE') initialMap[f.id] = formattedToday;
          else if (f.type === 'NAME') initialMap[f.id] = payload.recipient.name;
          else if (f.type === 'EMAIL') initialMap[f.id] = payload.recipient.email;
        }
      }
      setFieldValues(initialMap);
    } catch {
      setErrorMsg('Gagal menghubungi server.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    fetchSession();
  }, [fetchSession]);

  const recipientsMap = useMemo(() => {
    const map = new Map<string, OverlayRecipientInfo>();
    sessionData?.document.recipients.forEach((r, idx) => {
      map.set(r.id, {
        id: r.id,
        name: r.name,
        email: r.email,
        signing_order: r.signing_order,
        colorIndex: idx,
      });
    });
    return map;
  }, [sessionData?.document.recipients]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAFAFA] text-xs text-zinc-500">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-zinc-400" />
        Memuat dokumen...
      </div>
    );
  }

  if (!sessionData) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAFAFA] p-4">
        <div className="max-w-sm rounded-2xl border border-zinc-200 bg-white p-6 text-center shadow-xs">
          <AlertTriangle className="mx-auto h-8 w-8 text-amber-500" />
          <h1 className="mt-3 text-sm font-semibold text-zinc-900">Dokumen Tidak Dapat Diakses</h1>
          <p className="mt-1 text-xs text-zinc-500">{errorMsg}</p>
        </div>
      </div>
    );
  }

  const {
    recipient,
    document: doc,
    rejectedBy,
    expired,
    canSignNow,
    lockedByOrder,
    waitingOnOrders,
  } = sessionData;

  const myEditableFields = doc.fields.filter(
    (f) => f.recipient_id === recipient.id && !f.read_only
  );
  const mySigFields = myEditableFields.filter((f) => f.type === 'SIGNATURE');
  const myInitFields = myEditableFields.filter((f) => f.type === 'INITIAL');

  const isFieldSatisfied = (f: OverlayFieldItem): boolean => {
    if (!f.required) return true;
    const val = (fieldValues[f.id] ?? '').trim();
    if (f.type === 'CHECKBOX') return val === 'true' || val === '1';
    return Boolean(val);
  };

  const myRequiredFields = myEditableFields.filter((f) => f.required);
  const incompleteRequiredFields = myRequiredFields.filter((f) => !isFieldSatisfied(f));
  const completedRequiredCount = myRequiredFields.length - incompleteRequiredFields.length;
  const allRequiredFilled = incompleteRequiredFields.length === 0;
  const progressPercent =
    myRequiredFields.length === 0
      ? 100
      : Math.round((completedRequiredCount / myRequiredFields.length) * 100);

  const primaryActionLabel =
    recipient.role === 'APPROVER'
      ? 'Setujui Dokumen'
      : recipient.role === 'VIEWER'
      ? 'Tandai Telah Dibaca'
      : 'Selesaikan';

  const scrollToNextIncompleteField = () => {
    const nextField = incompleteRequiredFields[0];
    if (!nextField) return;
    setHighlightedFieldId(nextField.id);
    const el = window.document.querySelector(`[data-field-id="${nextField.id}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    setTimeout(() => {
      setHighlightedFieldId((curr) => (curr === nextField.id ? null : curr));
    }, 2200);
  };

  const handlePdfSignatureFieldClick = (field: OverlayFieldItem) => {
    const isInitial = field.type === 'INITIAL';
    const existing = fieldValues[field.id];
    const prepared = isInitial ? preparedInitial : preparedSig;

    // Jika tanda tangan sudah disiapkan di panel kiri & kotak masih kosong -> tempel 1 klik!
    if (!existing && prepared) {
      setFieldValues((prev) => ({ ...prev, [field.id]: prepared }));
      return;
    }

    setSigModalTarget({
      mode: isInitial ? 'INITIAL' : 'SIGNATURE',
      fieldId: field.id,
    });
  };

  const applyPreparedToAll = (kind: 'SIGNATURE' | 'INITIAL', dataUrl: string) => {
    const targets = kind === 'INITIAL' ? myInitFields : mySigFields;
    if (targets.length === 0) return;
    setFieldValues((prev) => {
      const next = { ...prev };
      for (const f of targets) {
        if (!next[f.id]) next[f.id] = dataUrl;
      }
      return next;
    });
  };

  const handleSignerNameChange = (nextName: string) => {
    setSignerName(nextName);
    const nameFields = myEditableFields.filter((f) => f.type === 'NAME');
    if (nameFields.length > 0) {
      setFieldValues((prev) => {
        const next = { ...prev };
        for (const f of nameFields) {
          next[f.id] = nextName;
        }
        return next;
      });
    }
  };

  const handleSubmitCompletion = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const submission: Record<string, string> = {};
      for (const f of myEditableFields) {
        if (fieldValues[f.id] !== undefined) {
          submission[f.id] = fieldValues[f.id];
        }
      }

      const res = await fetch(`/api/sign/${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'complete',
          signerName: signerName.trim() || recipient.name,
          fieldValues: submission,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal menyelesaikan dokumen.');
        setConfirmCompleteOpen(false);
        return;
      }

      setConfirmCompleteOpen(false);
      setJustFinished(true);

      if (data.redirectUrl) {
        setTimeout(() => {
          window.location.href = data.redirectUrl;
        }, 1800);
      }

      await fetchSession();
    } catch {
      setErrorMsg('Gagal menghubungi server.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitRejection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rejectReason.trim().length < 2) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/sign/${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reject',
          reason: rejectReason.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal menolak dokumen.');
        return;
      }
      setRejectModalOpen(false);
      await fetchSession();
    } catch {
      setErrorMsg('Gagal menghubungi server.');
    } finally {
      setSubmitting(false);
    }
  };

  const displaySignaturePreview =
    preparedSig ||
    mySigFields.map((f) => fieldValues[f.id]).find(Boolean) ||
    null;

  return (
    <div className="min-h-screen bg-[#FAFAFA]">
      {/* Top Sticky Signer Header */}
      <header className="sticky top-0 z-30 border-b border-zinc-200/80 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Link href="/" className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-900 text-[#A2E771]">
                <PenLine className="h-4 w-4" />
              </div>
              <span className="hidden text-sm font-semibold text-zinc-900 sm:inline">
                SignFlow
              </span>
            </Link>
            <div className="h-4 w-px bg-zinc-200" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-sm font-semibold text-zinc-900">
                  {doc.title}
                </h1>
                <span className="shrink-0 rounded-md bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-700">
                  {ROLE_LABELS[recipient.role]}
                </span>
              </div>
              <p className="truncate text-[11px] text-zinc-400">
                Dari {doc.owner_name} ({doc.owner_email})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {canSignNow && (
              <>
                {myRequiredFields.length > 0 && (
                  <span className="hidden text-xs text-zinc-500 sm:inline">
                    {incompleteRequiredFields.length === 0
                      ? 'Semua kolom wajib terisi'
                      : `${incompleteRequiredFields.length} kolom tersisa`}
                  </span>
                )}

                <button
                  type="button"
                  onClick={() => setRejectModalOpen(true)}
                  className="rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-600 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                >
                  Tolak
                </button>

                {!allRequiredFilled ? (
                  <button
                    type="button"
                    onClick={scrollToNextIncompleteField}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-zinc-800"
                  >
                    <span>Kolom Berikutnya</span>
                    <ArrowDown className="h-3.5 w-3.5 text-[#A2E771]" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmCompleteOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#A2E771] px-4 py-1.5 text-xs font-semibold text-zinc-900 shadow-2xs transition hover:bg-[#93dc5f]"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>{primaryActionLabel}</span>
                  </button>
                )}
              </>
            )}

            {doc.status === 'COMPLETED' && (
              <a
                href={`/api/sign/${token}/file?download=1`}
                className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-zinc-800"
              >
                <Download className="h-3.5 w-3.5 text-[#A2E771]" />
                <span>Unduh Dokumen</span>
              </a>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {errorMsg && (
          <div className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
            {errorMsg}
          </div>
        )}

        {/* STATUS KHUSUS: DITOLAK / DIBATALKAN / KEDALUWARSA / MENUNGGU GILIRAN */}
        {doc.status === 'REJECTED' ? (
          <div className="mx-auto max-w-md rounded-2xl border border-zinc-200 bg-white p-8 text-center shadow-xs">
            <XCircle className="mx-auto h-9 w-9 text-red-500" />
            <h2 className="mt-3 text-base font-semibold text-zinc-900">Dokumen Ditolak</h2>
            <p className="mt-1 text-xs text-zinc-500">
              {rejectedBy
                ? `${rejectedBy.name} menolak untuk menandatangani dokumen ini.`
                : 'Dokumen ini telah ditolak.'}
            </p>
            {rejectedBy?.reason && (
              <div className="mt-4 rounded-xl border border-red-100 bg-red-50/70 p-3 text-xs text-red-700">
                &ldquo;{rejectedBy.reason}&rdquo;
              </div>
            )}
          </div>
        ) : doc.status === 'CANCELLED' ? (
          <div className="mx-auto max-w-md rounded-2xl border border-zinc-200 bg-white p-8 text-center shadow-xs">
            <Ban className="mx-auto h-9 w-9 text-zinc-400" />
            <h2 className="mt-3 text-base font-semibold text-zinc-900">Dokumen Dibatalkan</h2>
            <p className="mt-1 text-xs text-zinc-500">
              Pengirim telah membatalkan permintaan tanda tangan untuk dokumen ini.
            </p>
          </div>
        ) : expired && doc.status === 'PENDING' ? (
          <div className="mx-auto max-w-md rounded-2xl border border-zinc-200 bg-white p-8 text-center shadow-xs">
            <TimerOff className="mx-auto h-9 w-9 text-orange-500" />
            <h2 className="mt-3 text-base font-semibold text-zinc-900">
              Masa Berlaku Berakhir
            </h2>
            <p className="mt-1 text-xs text-zinc-500">
              Batas waktu penandatanganan dokumen ini telah terlewati. Hubungi pengirim (
              {doc.owner_email}) untuk pembaruan dokumen.
            </p>
          </div>
        ) : lockedByOrder && doc.status === 'PENDING' ? (
          <div className="mx-auto max-w-md rounded-2xl border border-zinc-200 bg-white p-8 text-center shadow-xs">
            <Lock className="mx-auto h-9 w-9 text-zinc-400" />
            <h2 className="mt-3 text-base font-semibold text-zinc-900">
              Menunggu Giliran Sebelumnya
            </h2>
            <p className="mt-1 text-xs text-zinc-500">
              Dokumen ini menggunakan alur berurutan dan akan terbuka otomatis setelah pihak
              berikut menyelesaikan gilirannya:
            </p>
            <div className="mt-4 inline-flex flex-col gap-1 rounded-xl bg-zinc-50 px-4 py-3 text-xs font-medium text-zinc-700">
              {waitingOnOrders.map((w, idx) => (
                <span key={idx}>
                  Giliran #{w.signing_order}: {w.name}
                </span>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Banner Status Selesai / Sudah Menandatangani */}
            {(doc.status === 'COMPLETED' || recipient.status === 'SIGNED' || justFinished) && (
              <div className="mx-auto max-w-3xl rounded-2xl border border-zinc-200/90 bg-white p-6 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    {doc.status === 'COMPLETED' ? (
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                        <CheckCircle2 className="h-5 w-5" />
                      </span>
                    ) : (
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-600">
                        <Clock className="h-5 w-5" />
                      </span>
                    )}
                    <div>
                      <h2 className="text-sm font-semibold text-zinc-900">
                        {doc.status === 'COMPLETED'
                          ? 'Dokumen Selesai Ditandatangani'
                          : 'Tindakan Anda Telah Tercatat'}
                      </h2>
                      <p className="mt-0.5 text-xs text-zinc-500">
                        {doc.status === 'COMPLETED'
                          ? 'Seluruh pihak telah menyelesaikan dokumen ini. Anda dapat mengunduh salinan resminya sekarang.'
                          : 'Menunggu pihak penerima lainnya untuk menyelesaikan dokumen ini.'}
                      </p>
                    </div>
                  </div>

                  {doc.status === 'COMPLETED' && (
                    <a
                      href={`/api/sign/${token}/file?download=1`}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-zinc-800"
                    >
                      <Download className="h-3.5 w-3.5 text-[#A2E771]" />
                      <span>Unduh PDF</span>
                    </a>
                  )}
                </div>

                {displaySignaturePreview && (
                  <div className="mt-4 flex h-20 items-center justify-center rounded-xl border border-zinc-100 bg-zinc-50/70 p-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={displaySignaturePreview}
                      alt="Tanda tangan"
                      className="max-h-full object-contain"
                    />
                  </div>
                )}
              </div>
            )}

            {/* Main Split Layout: Left Signer Assistant (when signing) + PDF Canvas */}
            <div className="grid gap-6 lg:grid-cols-12">
              {canSignNow && (
                <div className="lg:col-span-4">
                  <div className="sticky top-20 space-y-4 rounded-2xl border border-zinc-200/90 bg-white p-5 shadow-xs">
                    <div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-zinc-900">
                          {ROLE_LABELS[recipient.role]}
                        </span>
                        <span className="text-zinc-500">{progressPercent}% selesai</span>
                      </div>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-zinc-100">
                        <div
                          className="h-full rounded-full bg-[#A2E771] transition-all duration-300"
                          style={{ width: `${progressPercent}%` }}
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-zinc-700">
                        Nama Lengkap
                      </label>
                      <input
                        type="text"
                        value={signerName}
                        onChange={(e) => handleSignerNameChange(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                      />
                      <p className="mt-1 text-[11px] text-zinc-400">{recipient.email}</p>
                    </div>

                    {mySigFields.length > 0 && (
                      <div>
                        <div className="flex items-center justify-between">
                          <label className="text-xs font-medium text-zinc-700">
                            Tanda Tangan Anda
                          </label>
                          {preparedSig && (
                            <button
                              type="button"
                              onClick={() => applyPreparedToAll('SIGNATURE', preparedSig)}
                              className="text-[11px] font-medium text-zinc-900 hover:underline"
                            >
                              Tempel ke semua
                            </button>
                          )}
                        </div>
                        <div
                          onClick={() => setSigModalTarget({ mode: 'SIGNATURE' })}
                          className="mt-1.5 flex h-24 cursor-pointer items-center justify-center rounded-xl border border-dashed border-zinc-300 bg-zinc-50/70 p-2 transition hover:border-zinc-900"
                        >
                          {preparedSig ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={preparedSig}
                              alt="Tanda tangan"
                              className="max-h-full max-w-full object-contain"
                            />
                          ) : (
                            <div className="flex flex-col items-center text-zinc-400">
                              <PenTool className="h-4 w-4" />
                              <span className="mt-1 text-[11px] font-medium">
                                Klik untuk menyiapkan tanda tangan
                              </span>
                            </div>
                          )}
                        </div>
                        <p className="mt-1 text-[11px] text-zinc-400">
                          Setelah disiapkan, cukup klik kotak tanda tangan pada dokumen untuk
                          menempel.
                        </p>
                      </div>
                    )}

                    {myInitFields.length > 0 && (
                      <div>
                        <div className="flex items-center justify-between">
                          <label className="text-xs font-medium text-zinc-700">Paraf Anda</label>
                          {preparedInitial && (
                            <button
                              type="button"
                              onClick={() => applyPreparedToAll('INITIAL', preparedInitial)}
                              className="text-[11px] font-medium text-zinc-900 hover:underline"
                            >
                              Tempel ke semua
                            </button>
                          )}
                        </div>
                        <div
                          onClick={() => setSigModalTarget({ mode: 'INITIAL' })}
                          className="mt-1.5 flex h-20 cursor-pointer items-center justify-center rounded-xl border border-dashed border-zinc-300 bg-zinc-50/70 p-2 transition hover:border-zinc-900"
                        >
                          {preparedInitial ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={preparedInitial}
                              alt="Paraf"
                              className="max-h-full max-w-full object-contain"
                            />
                          ) : (
                            <div className="flex items-center gap-1.5 text-zinc-400">
                              <Stamp className="h-3.5 w-3.5" />
                              <span className="text-[11px] font-medium">Siapkan paraf</span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="border-t border-zinc-100 pt-3 space-y-2">
                      {!allRequiredFilled ? (
                        <button
                          type="button"
                          onClick={scrollToNextIncompleteField}
                          className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-zinc-800"
                        >
                          <span>Lanjut ke Kolom Berikutnya</span>
                          <ArrowDown className="h-3.5 w-3.5 text-[#A2E771]" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmCompleteOpen(true)}
                          className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#A2E771] px-4 py-2.5 text-xs font-semibold text-zinc-900 hover:bg-[#93dc5f]"
                        >
                          <Check className="h-4 w-4" />
                          <span>{primaryActionLabel}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* PDF Document Canvas */}
              <div
                className={`rounded-2xl border border-zinc-200/90 bg-zinc-100/70 p-4 ${
                  canSignNow ? 'lg:col-span-8' : 'lg:col-span-12'
                }`}
              >
                <PdfViewer
                  pdfUrl={`/api/sign/${token}/file`}
                  renderPageOverlay={(pageNum, dims) =>
                    doc.status === 'COMPLETED' ? null : (
                      <FieldOverlay
                        mode={canSignNow ? 'signing' : 'readonly'}
                        pageNumber={pageNum}
                        pageDimensions={dims}
                        fields={doc.fields}
                        recipientsMap={recipientsMap}
                        highlightedFieldId={highlightedFieldId}
                        activeRecipientId={recipient.id}
                        signingValues={fieldValues}
                        onSignFieldClick={handlePdfSignatureFieldClick}
                        onSignTextChange={(fieldId, val) =>
                          setFieldValues((prev) => ({ ...prev, [fieldId]: val }))
                        }
                      />
                    )
                  }
                />
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Signature Pad Modal */}
      <SignaturePadModal
        open={sigModalTarget !== null}
        fieldType={sigModalTarget?.mode === 'INITIAL' ? 'INITIAL' : 'SIGNATURE'}
        signerName={signerName || recipient.name}
        savedDataUrl={
          sigModalTarget?.mode === 'INITIAL'
            ? sessionData.savedInitial
            : sessionData.savedSignature
        }
        onClose={() => setSigModalTarget(null)}
        onApply={(pngDataUrl) => {
          const target = sigModalTarget;
          setSigModalTarget(null);
          if (!target) return;

          if (target.mode === 'INITIAL') {
            setPreparedInitial(pngDataUrl);
          } else {
            setPreparedSig(pngDataUrl);
          }

          if (target.fieldId) {
            setFieldValues((prev) => ({ ...prev, [target.fieldId!]: pngDataUrl }));
          } else {
            applyPreparedToAll(target.mode, pngDataUrl);
          }
        }}
      />

      {/* Final Confirmation Dialog */}
      {confirmCompleteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/45 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 shadow-xl">
            <h3 className="text-base font-semibold text-zinc-900">
              Konfirmasi Penyelesaian
            </h3>
            <p className="mt-1 text-xs text-zinc-500">
              Anda akan menyelesaikan dokumen berikut sebagai{' '}
              <strong>{signerName || recipient.name}</strong>:
            </p>
            <div className="mt-3 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-xs font-medium text-zinc-900">
              {doc.title}
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-zinc-500">
              Dengan melanjutkan, Anda menyetujui bahwa tanda tangan dan isian elektronik yang
              Anda bubuhkan pada dokumen ini sah dan mengikat.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmCompleteOpen(false)}
                className="rounded-lg border border-zinc-200 px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
              >
                Periksa Lagi
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleSubmitCompletion}
                className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{submitting ? 'Memproses...' : primaryActionLabel}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reject Document Dialog */}
      {rejectModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/45 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-zinc-900">Tolak Dokumen</h3>
              <button
                type="button"
                onClick={() => setRejectModalOpen(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-zinc-500">
              Tindakan ini akan menghentikan proses penandatanganan dokumen dan memberi tahu
              pengirim.
            </p>

            <form onSubmit={handleSubmitRejection} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-700">
                  Alasan Penolakan
                </label>
                <textarea
                  required
                  minLength={2}
                  maxLength={500}
                  rows={3}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="Tuliskan alasan penolakan atau bagian yang perlu direvisi..."
                  className="mt-1 w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRejectModalOpen(false)}
                  className="rounded-lg border border-zinc-200 px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submitting || rejectReason.trim().length < 2}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Tolak Dokumen</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
