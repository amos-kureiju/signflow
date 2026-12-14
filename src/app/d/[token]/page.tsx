'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowDown,
  Check,
  Loader2,
  PenLine,
  PenTool,
  Stamp,
} from 'lucide-react';
import {
  FieldOverlay,
  OverlayFieldItem,
  OverlayRecipientInfo,
} from '@/components/field-overlay';
import { PdfViewer } from '@/components/pdf-viewer';
import { SignaturePadModal } from '@/components/signature-pad-modal';
import { formatDocumentDate, ROLE_LABELS } from '@/lib/format';

interface DirectTemplatePayload {
  template: {
    id: string;
    title: string;
    date_format: string;
    redirect_url: string | null;
    owner_name: string;
    owner_email: string;
    recipients: Array<{
      id: string;
      name: string;
      email: string;
      role: string;
      signing_order: number;
    }>;
    fields: OverlayFieldItem[];
  };
  targetRecipient: {
    id: string;
    placeholderName: string;
    role: 'SIGNER' | 'APPROVER' | 'VIEWER' | 'CC';
  };
  prefillUser: {
    name: string;
    email: string;
    savedSignature: string | null;
    savedInitial: string | null;
  } | null;
}

export default function DirectPublicSigningPage() {
  const router = useRouter();
  const params = useParams<{ token: string }>();
  const token = params.token;

  const [data, setData] = useState<DirectTemplatePayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [signerName, setSignerName] = useState<string>('');
  const [signerEmail, setSignerEmail] = useState<string>('');
  const [preparedSig, setPreparedSig] = useState<string | null>(null);
  const [preparedInitial, setPreparedInitial] = useState<string | null>(null);
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});

  const [highlightedFieldId, setHighlightedFieldId] = useState<string | null>(null);
  const [sigModalTarget, setSigModalTarget] = useState<{
    mode: 'SIGNATURE' | 'INITIAL';
    fieldId?: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const loadDirectTemplate = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/direct/${token}`);
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || 'Tautan publik tidak ditemukan.');
        setLoading(false);
        return;
      }

      const payload = json as DirectTemplatePayload;
      setData(payload);

      const defaultName = payload.prefillUser?.name ?? '';
      const defaultEmail = payload.prefillUser?.email ?? '';
      setSignerName(defaultName);
      setSignerEmail(defaultEmail);
      if (payload.prefillUser?.savedSignature) {
        setPreparedSig(payload.prefillUser.savedSignature);
      }
      if (payload.prefillUser?.savedInitial) {
        setPreparedInitial(payload.prefillUser.savedInitial);
      }

      const formattedToday = formatDocumentDate(
        new Date(),
        payload.template.date_format || 'DD MMM YYYY'
      );

      const initValues: Record<string, string> = {};
      for (const f of payload.template.fields) {
        if (f.value) {
          initValues[f.id] = f.value;
        } else if (f.recipient_id === payload.targetRecipient.id && !f.read_only) {
          if (f.type === 'DATE') initValues[f.id] = formattedToday;
          else if (f.type === 'NAME' && defaultName) initValues[f.id] = defaultName;
          else if (f.type === 'EMAIL' && defaultEmail) initValues[f.id] = defaultEmail;
        }
      }
      setFieldValues(initValues);
    } catch {
      setErrorMsg('Gagal menghubungi server.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadDirectTemplate();
  }, [loadDirectTemplate]);

  const recipientsMap = useMemo(() => {
    const map = new Map<string, OverlayRecipientInfo>();
    data?.template.recipients.forEach((r, idx) => {
      map.set(r.id, {
        id: r.id,
        name:
          r.id === data.targetRecipient.id && signerName
            ? signerName
            : r.name,
        email:
          r.id === data.targetRecipient.id && signerEmail
            ? signerEmail
            : r.email,
        signing_order: r.signing_order,
        colorIndex: idx,
      });
    });
    return map;
  }, [data, signerName, signerEmail]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAFAFA] text-xs text-zinc-500">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-zinc-400" />
        Memuat formulir dokumen...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAFAFA] p-4">
        <div className="max-w-sm rounded-2xl border border-zinc-200 bg-white p-6 text-center shadow-xs">
          <AlertTriangle className="mx-auto h-8 w-8 text-amber-500" />
          <h1 className="mt-3 text-sm font-semibold text-zinc-900">Tautan Tidak Tersedia</h1>
          <p className="mt-1 text-xs text-zinc-500">{errorMsg}</p>
        </div>
      </div>
    );
  }

  const { template, targetRecipient } = data;
  const myEditableFields = template.fields.filter(
    (f) => f.recipient_id === targetRecipient.id && !f.read_only
  );
  const mySigFields = myEditableFields.filter((f) => f.type === 'SIGNATURE');
  const myInitFields = myEditableFields.filter((f) => f.type === 'INITIAL');

  const isFieldSatisfied = (f: OverlayFieldItem): boolean => {
    if (!f.required) return true;
    const val = (fieldValues[f.id] ?? '').trim();
    if (f.type === 'CHECKBOX') return val === 'true' || val === '1';
    return Boolean(val);
  };

  const incompleteFields = myEditableFields
    .filter((f) => f.required)
    .filter((f) => !isFieldSatisfied(f));
  const identityFilled =
    signerName.trim().length >= 2 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(signerEmail.trim());
  const readyToSubmit = identityFilled && incompleteFields.length === 0;

  const handleNameChange = (val: string) => {
    setSignerName(val);
    const nameFields = myEditableFields.filter((f) => f.type === 'NAME');
    if (nameFields.length > 0) {
      setFieldValues((prev) => {
        const next = { ...prev };
        for (const f of nameFields) next[f.id] = val;
        return next;
      });
    }
  };

  const handleEmailChange = (val: string) => {
    setSignerEmail(val);
    const emailFields = myEditableFields.filter((f) => f.type === 'EMAIL');
    if (emailFields.length > 0) {
      setFieldValues((prev) => {
        const next = { ...prev };
        for (const f of emailFields) next[f.id] = val;
        return next;
      });
    }
  };

  const scrollToNextField = () => {
    const nextField = incompleteFields[0];
    if (!nextField) return;
    setHighlightedFieldId(nextField.id);
    const el = window.document.querySelector(`[data-field-id="${nextField.id}"]`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => setHighlightedFieldId(null), 2200);
  };

  const handleSignatureClick = (field: OverlayFieldItem) => {
    const isInitial = field.type === 'INITIAL';
    const existing = fieldValues[field.id];
    const prepared = isInitial ? preparedInitial : preparedSig;
    if (!existing && prepared) {
      setFieldValues((prev) => ({ ...prev, [field.id]: prepared }));
      return;
    }
    setSigModalTarget({
      mode: isInitial ? 'INITIAL' : 'SIGNATURE',
      fieldId: field.id,
    });
  };

  const handleSubmit = async () => {
    if (!readyToSubmit) return;
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch(`/api/direct/${token}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          signerName: signerName.trim(),
          signerEmail: signerEmail.trim(),
          fieldValues,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || 'Gagal mengirim dokumen.');
        setSubmitting(false);
        return;
      }

      if (json.redirectUrl) {
        window.location.href = json.redirectUrl;
        return;
      }
      router.push(`/sign/${json.signingToken}`);
    } catch {
      setErrorMsg('Gagal menghubungi server.');
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAFAFA]">
      <header className="sticky top-0 z-30 border-b border-zinc-200/80 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Link href="/" className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-900 text-[#A2E771]">
                <PenLine className="h-4 w-4" />
              </div>
              <span className="hidden text-sm font-semibold text-zinc-900 sm:inline">
                SignFlow
              </span>
            </Link>
            <div className="h-4 w-px bg-zinc-200" />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-semibold text-zinc-900">{template.title}</h1>
                <span className="rounded-md bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-700">
                  {ROLE_LABELS[targetRecipient.role]}
                </span>
              </div>
              <p className="text-[11px] text-zinc-400">
                Disediakan oleh {template.owner_name}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {incompleteFields.length > 0 ? (
              <button
                type="button"
                onClick={scrollToNextField}
                className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-zinc-800"
              >
                <span>Kolom Berikutnya ({incompleteFields.length})</span>
                <ArrowDown className="h-3.5 w-3.5 text-[#A2E771]" />
              </button>
            ) : (
              <button
                type="button"
                disabled={!readyToSubmit || submitting}
                onClick={handleSubmit}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#A2E771] px-4 py-1.5 text-xs font-semibold text-zinc-900 hover:bg-[#93dc5f] disabled:opacity-50"
              >
                {submitting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                <span>{submitting ? 'Memproses...' : 'Selesaikan & Tandatangani'}</span>
              </button>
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

        <div className="grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <div className="sticky top-20 space-y-4 rounded-2xl border border-zinc-200/90 bg-white p-5 shadow-xs">
              <div>
                <h2 className="text-sm font-semibold text-zinc-900">Identitas Anda</h2>
                <p className="mt-0.5 text-xs text-zinc-500">
                  Isi nama dan email Anda, lalu lengkapi kolom pada dokumen.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700">
                  Nama Lengkap *
                </label>
                <input
                  type="text"
                  required
                  value={signerName}
                  onChange={(e) => handleNameChange(e.target.value)}
                  placeholder="Nama lengkap Anda"
                  className="mt-1 w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700">
                  Alamat Email *
                </label>
                <input
                  type="email"
                  required
                  value={signerEmail}
                  onChange={(e) => handleEmailChange(e.target.value)}
                  placeholder="nama@email.com"
                  className="mt-1 w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                />
              </div>

              {mySigFields.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-zinc-700">
                    Tanda Tangan
                  </label>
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
                          Klik untuk membuat tanda tangan
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {myInitFields.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-zinc-700">Paraf</label>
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

              <button
                type="button"
                disabled={!readyToSubmit || submitting}
                onClick={handleSubmit}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#A2E771] px-4 py-2.5 text-xs font-semibold text-zinc-900 hover:bg-[#93dc5f] disabled:opacity-50"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>
                  {!identityFilled
                    ? 'Lengkapi Nama & Email'
                    : incompleteFields.length > 0
                    ? `${incompleteFields.length} Kolom Belum Diisi`
                    : 'Selesaikan & Tandatangani'}
                </span>
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-200/90 bg-zinc-100/70 p-4 lg:col-span-8">
            <PdfViewer
              pdfUrl={`/api/direct/${token}/file`}
              renderPageOverlay={(pageNum, dims) => (
                <FieldOverlay
                  mode="signing"
                  pageNumber={pageNum}
                  pageDimensions={dims}
                  fields={template.fields}
                  recipientsMap={recipientsMap}
                  highlightedFieldId={highlightedFieldId}
                  activeRecipientId={targetRecipient.id}
                  signingValues={fieldValues}
                  onSignFieldClick={handleSignatureClick}
                  onSignTextChange={(fieldId, val) =>
                    setFieldValues((prev) => ({ ...prev, [fieldId]: val }))
                  }
                />
              )}
            />
          </div>
        </div>
      </main>

      <SignaturePadModal
        open={sigModalTarget !== null}
        fieldType={sigModalTarget?.mode === 'INITIAL' ? 'INITIAL' : 'SIGNATURE'}
        signerName={signerName || 'Penandatangan'}
        savedDataUrl={
          sigModalTarget?.mode === 'INITIAL'
            ? data.prefillUser?.savedInitial
            : data.prefillUser?.savedSignature
        }
        onClose={() => setSigModalTarget(null)}
        onApply={(pngDataUrl) => {
          const target = sigModalTarget;
          setSigModalTarget(null);
          if (!target) return;
          if (target.mode === 'INITIAL') setPreparedInitial(pngDataUrl);
          else setPreparedSig(pngDataUrl);

          if (target.fieldId) {
            setFieldValues((prev) => ({ ...prev, [target.fieldId!]: pngDataUrl }));
          } else {
            const matching = target.mode === 'INITIAL' ? myInitFields : mySigFields;
            setFieldValues((prev) => {
              const next = { ...prev };
              for (const f of matching) {
                if (!next[f.id]) next[f.id] = pngDataUrl;
              }
              return next;
            });
          }
        }}
      />
    </div>
  );
}
