'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Ban,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Globe,
  LayoutTemplate,
  Link2,
  Loader2,
  Mail,
  PenTool,
  Plus,
  Save,
  Send,
  Stamp,
  Trash2,
  Type,
  User,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { AuditLogView, AuditTrailCard } from '@/components/audit-trail-card';
import {
  FieldKind,
  FieldMetaOptions,
  FieldOverlay,
  OverlayFieldItem,
  OverlayRecipientInfo,
} from '@/components/field-overlay';
import { PdfViewer } from '@/components/pdf-viewer';
import { clampNormalizedBox } from '@/lib/coordinates';
import {
  DOCUMENT_STATUS_LABELS,
  FIELD_TYPE_LABELS,
  formatDocumentDate,
  getInitials,
  isDocumentExpired,
  RECIPIENT_COLOR_THEMES,
  RECIPIENT_STATUS_LABELS,
  ROLE_LABELS,
} from '@/lib/format';

interface RecipientRecord {
  id: string;
  name: string;
  email: string;
  role: 'SIGNER' | 'APPROVER' | 'VIEWER' | 'CC';
  signing_order: number;
  status: 'PENDING' | 'SENT' | 'VIEWED' | 'SIGNED' | 'REJECTED';
  signed_at: string | null;
  rejected_at: string | null;
  rejection_reason: string | null;
  signing_token: string;
  signing_url: string;
}

interface DocumentDetail {
  id: string;
  title: string;
  folder_id: string | null;
  status: 'DRAFT' | 'PENDING' | 'COMPLETED' | 'REJECTED' | 'CANCELLED';
  is_template: boolean;
  direct_link_token: string | null;
  direct_link_enabled: boolean;
  direct_link_role: string | null;
  direct_signing_url: string | null;
  signing_mode: 'PARALLEL' | 'SEQUENTIAL';
  distribution_method: 'EMAIL' | 'LINK_ONLY';
  email_subject: string | null;
  email_message: string | null;
  date_format: string;
  redirect_url: string | null;
  expires_at: string | null;
  created_at: string;
  completed_at: string | null;
  rejected_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  recipients: RecipientRecord[];
  fields: OverlayFieldItem[];
  audit_logs: AuditLogView[];
}

const DEFAULT_BOX_SIZES: Record<FieldKind, { width: number; height: number }> = {
  SIGNATURE: { width: 23, height: 7.5 },
  INITIAL: { width: 12, height: 6.5 },
  NAME: { width: 22, height: 4.2 },
  EMAIL: { width: 25, height: 4.2 },
  DATE: { width: 17, height: 4.2 },
  TEXT: { width: 24, height: 4.2 },
  CHECKBOX: { width: 4, height: 3.2 },
  DROPDOWN: { width: 22, height: 4.4 },
};

const PALETTE_TOOLS: Array<{
  type: FieldKind;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  cursive?: boolean;
}> = [
  { type: 'SIGNATURE', label: 'Tanda Tangan', icon: PenTool, cursive: true },
  { type: 'INITIAL', label: 'Paraf', icon: Stamp },
  { type: 'NAME', label: 'Nama', icon: User },
  { type: 'EMAIL', label: 'Email', icon: Mail },
  { type: 'DATE', label: 'Tanggal', icon: Calendar },
  { type: 'TEXT', label: 'Teks', icon: Type },
  { type: 'CHECKBOX', label: 'Centang', icon: CheckSquare },
  { type: 'DROPDOWN', label: 'Pilihan', icon: ChevronDown },
];

export default function DocumentEditorAndDetailPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const documentId = params.id;

  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [currentUser, setCurrentUser] = useState<{
    id: string;
    name: string;
    email: string;
  } | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  // 3-step editor navigation (1: Settings & Recipients, 2: Fields, 3: Distribute / Share)
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [initialStepSet, setInitialStepSet] = useState<boolean>(false);

  // Step 1 state: Document Settings & Recipients
  const [titleDraft, setTitleDraft] = useState<string>('');
  const [signingMode, setSigningMode] = useState<'PARALLEL' | 'SEQUENTIAL'>('PARALLEL');
  const [dateFormat, setDateFormat] = useState<string>('DD MMM YYYY');
  const [expiresDateInput, setExpiresDateInput] = useState<string>('');
  const [redirectUrlInput, setRedirectUrlInput] = useState<string>('');
  const [recipientDrafts, setRecipientDrafts] = useState<
    Array<{
      id?: string;
      name: string;
      email: string;
      role: 'SIGNER' | 'APPROVER' | 'VIEWER' | 'CC';
      signing_order: number;
    }>
  >([]);
  const [savingStep1, setSavingStep1] = useState<boolean>(false);

  // Step 2 state: Fields & Active Tool
  const [fields, setFields] = useState<OverlayFieldItem[]>([]);
  const [fieldsDirty, setFieldsDirty] = useState<boolean>(false);
  const [savingFields, setSavingFields] = useState<boolean>(false);
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(null);
  const [activeRecipientId, setActiveRecipientId] = useState<string>('');
  const [activeTool, setActiveTool] = useState<FieldKind>('SIGNATURE');

  // Step 3 state: Distribution / Direct Link
  const [distributionMethod, setDistributionMethod] = useState<'EMAIL' | 'LINK_ONLY'>('EMAIL');
  const [emailSubject, setEmailSubject] = useState<string>('');
  const [emailMessage, setEmailMessage] = useState<string>('');
  const [sendingDoc, setSendingDoc] = useState<boolean>(false);
  const [togglingDirectLink, setTogglingDirectLink] = useState<boolean>(false);

  // Misc UI actions
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<boolean>(false);

  const loadDocument = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/documents/${documentId}`);
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal memuat dokumen.');
        setLoading(false);
        return;
      }

      const loaded: DocumentDetail = data.document;
      setDoc(loaded);
      if (data.currentUser) setCurrentUser(data.currentUser);

      setTitleDraft(loaded.title);
      setSigningMode(loaded.signing_mode);
      setDateFormat(loaded.date_format || 'DD MMM YYYY');
      setExpiresDateInput(loaded.expires_at ? loaded.expires_at.slice(0, 10) : '');
      setRedirectUrlInput(loaded.redirect_url || '');
      setDistributionMethod(loaded.distribution_method || 'EMAIL');
      setEmailSubject(loaded.email_subject || '');
      setEmailMessage(loaded.email_message || '');

      setFields(loaded.fields);
      setFieldsDirty(false);
      setRecipientDrafts(
        loaded.recipients.map((r) => ({
          id: r.id,
          name: r.name,
          email: r.email,
          role: r.role,
          signing_order: r.signing_order,
        }))
      );

      const editableRecipients = loaded.recipients.filter((r) => r.role !== 'CC');
      if (editableRecipients.length > 0) {
        setActiveRecipientId((prev) =>
          editableRecipients.some((r) => r.id === prev) ? prev : editableRecipients[0].id
        );
      } else {
        setActiveRecipientId('');
      }

      if (!initialStepSet) {
        setStep(loaded.recipients.length > 0 ? 2 : 1);
        setInitialStepSet(true);
      }
    } catch {
      setErrorMsg('Gagal menghubungi server.');
    } finally {
      setLoading(false);
    }
  }, [documentId, initialStepSet]);

  useEffect(() => {
    loadDocument();
  }, [loadDocument]);

  const recipientsMap = useMemo(() => {
    const map = new Map<string, OverlayRecipientInfo>();
    doc?.recipients.forEach((r, idx) => {
      map.set(r.id, {
        id: r.id,
        name: r.name,
        email: r.email,
        signing_order: r.signing_order,
        colorIndex: idx,
      });
    });
    return map;
  }, [doc?.recipients]);

  const isEditable = Boolean(doc && (doc.status === 'DRAFT' || doc.is_template));
  const selectedField = fields.find((f) => f.id === selectedFieldId) ?? null;

  const handleCopy = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(key);
    setTimeout(() => setCopiedId(null), 1800);
  };

  // === STEP 1 HANDLERS ===
  const handleAddRecipientRow = () => {
    const idx = recipientDrafts.length + 1;
    const nextOrder =
      recipientDrafts.length > 0
        ? Math.max(...recipientDrafts.map((r) => r.signing_order)) + 1
        : 1;

    setRecipientDrafts((prev) => [
      ...prev,
      doc?.is_template
        ? {
            name: `Pihak ${idx}`,
            email: `pihak-${idx}@template.local`,
            role: 'SIGNER',
            signing_order: nextOrder,
          }
        : {
            name: '',
            email: '',
            role: 'SIGNER',
            signing_order: nextOrder,
          },
    ]);
  };

  const handleAddMyself = () => {
    if (!currentUser) return;
    if (recipientDrafts.some((r) => r.email.toLowerCase() === currentUser.email.toLowerCase())) {
      setErrorMsg('Anda sudah terdaftar pada daftar penerima.');
      return;
    }
    const nextOrder =
      recipientDrafts.length > 0
        ? Math.max(...recipientDrafts.map((r) => r.signing_order)) + 1
        : 1;
    setRecipientDrafts((prev) => [
      ...prev,
      {
        name: currentUser.name,
        email: currentUser.email,
        role: 'SIGNER',
        signing_order: nextOrder,
      },
    ]);
    setErrorMsg(null);
  };

  const handleSaveStep1AndContinue = async (goNextStep = true) => {
    if (!doc) return;
    setErrorMsg(null);
    setStatusBanner(null);

    if (recipientDrafts.length === 0) {
      setErrorMsg('Tambahkan minimal satu penerima sebelum melanjutkan.');
      return;
    }

    setSavingStep1(true);
    try {
      const expiresIso = expiresDateInput
        ? new Date(`${expiresDateInput}T23:59:59.000Z`).toISOString()
        : null;

      const patchRes = await fetch(`/api/documents/${documentId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: titleDraft.trim() || doc.title,
          signing_mode: signingMode,
          date_format: dateFormat,
          redirect_url: redirectUrlInput.trim() || null,
          expires_at: expiresIso,
        }),
      });
      const patchData = await patchRes.json();
      if (!patchRes.ok) {
        setErrorMsg(patchData.error || 'Gagal menyimpan pengaturan dokumen.');
        return;
      }

      const normalizedRecipients = recipientDrafts.map((r, idx) => ({
        id: r.id,
        name: r.name.trim() || (doc.is_template ? `Pihak ${idx + 1}` : ''),
        email:
          r.email.trim() ||
          (doc.is_template ? `pihak-${idx + 1}@template.local` : ''),
        role: r.role,
        signing_order: signingMode === 'SEQUENTIAL' ? r.signing_order : 1,
      }));

      const recRes = await fetch(`/api/documents/${documentId}/recipients`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipients: normalizedRecipients }),
      });
      const recData = await recRes.json();
      if (!recRes.ok) {
        setErrorMsg(recData.error || 'Gagal menyimpan penerima.');
        return;
      }

      await loadDocument();
      if (goNextStep) {
        setStep(2);
      } else {
        setStatusBanner('Pengaturan dan daftar penerima berhasil disimpan.');
      }
    } finally {
      setSavingStep1(false);
    }
  };

  // === STEP 2 HANDLERS (FIELDS) ===
  const placeNewField = (pageNumber: number, centerPosX = 38, centerPosY = 42) => {
    if (!isEditable) return;
    if (!activeRecipientId) {
      setErrorMsg('Tambahkan dan simpan penerima pada Langkah 1 terlebih dahulu.');
      return;
    }

    const size = DEFAULT_BOX_SIZES[activeTool];
    const normalized = clampNormalizedBox({
      pos_x: centerPosX - size.width / 2,
      pos_y: centerPosY - size.height / 2,
      width: size.width,
      height: size.height,
    });

    const defaultMeta: FieldMetaOptions | null =
      activeTool === 'DROPDOWN'
        ? { options: ['Pilihan 1', 'Pilihan 2'], fontSize: 11, textAlign: 'left' }
        : { fontSize: 11, textAlign: 'left' };

    const newField: OverlayFieldItem = {
      id: crypto.randomUUID(),
      recipient_id: activeRecipientId,
      type: activeTool,
      page_number: pageNumber,
      ...normalized,
      label: null,
      placeholder: null,
      value: null,
      required: activeTool !== 'CHECKBOX',
      read_only: false,
      field_meta: defaultMeta,
    };

    setFields((prev) => [...prev, newField]);
    setSelectedFieldId(newField.id);
    setFieldsDirty(true);
    setErrorMsg(null);
  };

  const handleUpdateSelectedField = (patch: Partial<OverlayFieldItem>) => {
    if (!selectedFieldId) return;
    setFields((prev) =>
      prev.map((f) => (f.id === selectedFieldId ? { ...f, ...patch } : f))
    );
    setFieldsDirty(true);
  };

  const handleDuplicateSelectedField = () => {
    if (!selectedField) return;
    const shifted = clampNormalizedBox({
      pos_x: selectedField.pos_x + 2.5,
      pos_y: selectedField.pos_y + 3.5,
      width: selectedField.width,
      height: selectedField.height,
    });
    const clone: OverlayFieldItem = {
      ...selectedField,
      id: crypto.randomUUID(),
      ...shifted,
    };
    setFields((prev) => [...prev, clone]);
    setSelectedFieldId(clone.id);
    setFieldsDirty(true);
  };

  const handleUpdateFieldBox = (
    fieldId: string,
    nextBox: { pos_x: number; pos_y: number; width: number; height: number }
  ) => {
    setFields((prev) =>
      prev.map((f) => (f.id === fieldId ? { ...f, ...nextBox } : f))
    );
    setFieldsDirty(true);
  };

  const handleDeleteField = (fieldId: string) => {
    setFields((prev) => prev.filter((f) => f.id !== fieldId));
    if (selectedFieldId === fieldId) setSelectedFieldId(null);
    setFieldsDirty(true);
  };

  const handleSaveFields = async (silent = false): Promise<boolean> => {
    setSavingFields(true);
    setErrorMsg(null);
    if (!silent) setStatusBanner(null);

    try {
      const res = await fetch('/api/fields', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          document_id: documentId,
          fields: fields.map((f) => ({
            id: f.id,
            recipient_id: f.recipient_id,
            type: f.type,
            page_number: f.page_number,
            pos_x: f.pos_x,
            pos_y: f.pos_y,
            width: f.width,
            height: f.height,
            label: f.label ?? null,
            placeholder: f.placeholder ?? null,
            value: f.value ?? null,
            required: f.read_only ? false : f.required ?? true,
            read_only: f.read_only ?? false,
            field_meta: f.field_meta ?? null,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal menyimpan tata letak kolom.');
        return false;
      }

      setFields(data.fields);
      setFieldsDirty(false);
      if (!silent) {
        setStatusBanner('Tata letak kolom berhasil disimpan.');
      }
      await loadDocument();
      return true;
    } finally {
      setSavingFields(false);
    }
  };

  // === STEP 3 HANDLERS (SEND / DIRECT LINK) ===
  const handleSendForSigning = async () => {
    setErrorMsg(null);
    setStatusBanner(null);

    if (fieldsDirty) {
      const ok = await handleSaveFields(true);
      if (!ok) return;
    }

    setSendingDoc(true);
    try {
      const res = await fetch(`/api/documents/${documentId}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          distribution_method: distributionMethod,
          email_subject: emailSubject.trim() || null,
          email_message: emailMessage.trim() || null,
          signing_mode: signingMode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal mengirim dokumen.');
        return;
      }

      if (data.distributionMethod === 'LINK_ONLY') {
        setStatusBanner(
          'Dokumen telah diterbitkan. Salin tautan masing-masing penerima di panel kanan.'
        );
      } else {
        const failed = (data.deliveries || []).filter(
          (d: { delivered: boolean }) => !d.delivered
        );
        if (failed.length > 0) {
          setStatusBanner(
            'Dokumen diterbitkan. Layanan email belum merespons, tetapi tautan tanda tangan sudah siap disalin di bawah.'
          );
        } else {
          setStatusBanner('Dokumen berhasil dikirim ke penerima.');
        }
      }
      await loadDocument();
    } finally {
      setSendingDoc(false);
    }
  };

  const handleToggleDirectLink = async (
    enabled: boolean,
    roleRecipientId?: string | null
  ) => {
    if (!doc) return;
    setErrorMsg(null);
    if (fieldsDirty) {
      const ok = await handleSaveFields(true);
      if (!ok) return;
    }

    setTogglingDirectLink(true);
    try {
      const res = await fetch(`/api/documents/${documentId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          direct_link_enabled: enabled,
          direct_link_role: roleRecipientId ?? doc.direct_link_role,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal memperbarui tautan publik.');
        return;
      }
      await loadDocument();
      setStatusBanner(
        enabled
          ? 'Tautan tanda tangan publik berhasil diaktifkan.'
          : 'Tautan tanda tangan publik dinonaktifkan.'
      );
    } finally {
      setTogglingDirectLink(false);
    }
  };

  // === OVERVIEW ACTIONS (REMIND / CANCEL / SAVE AS TEMPLATE) ===
  const handleOverviewAction = async (
    action: 'remind' | 'cancel' | 'save_as_template',
    recipientId?: string
  ) => {
    if (!doc) return;
    if (
      action === 'cancel' &&
      !window.confirm(`Batalkan permintaan tanda tangan untuk "${doc.title}"?`)
    ) {
      return;
    }

    setActionBusy(true);
    setErrorMsg(null);
    setStatusBanner(null);
    try {
      const res = await fetch(`/api/documents/${doc.id}/actions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          ...(recipientId ? { recipient_id: recipientId } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal memproses permintaan.');
        return;
      }

      if (action === 'remind') {
        setStatusBanner('Email pengingat berhasil dikirim.');
        await loadDocument();
      } else if (action === 'cancel') {
        setStatusBanner('Dokumen telah dibatalkan.');
        await loadDocument();
      } else if (action === 'save_as_template') {
        router.push(`/documents/${data.document.id}`);
      }
    } finally {
      setActionBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex h-80 items-center justify-center text-xs text-zinc-500">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-zinc-400" />
        Memuat dokumen...
      </div>
    );
  }

  if (!doc) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-xs text-red-700">
        {errorMsg || 'Dokumen tidak ditemukan.'}
      </div>
    );
  }

  const expired = isDocumentExpired(doc.expires_at, doc.status);
  const rejectedRecipient = doc.recipients.find((r) => r.status === 'REJECTED');
  const editableSigners = doc.recipients.filter((r) => r.role !== 'CC');
  const missingSignatureSigners = doc.recipients.filter(
    (r) =>
      r.role === 'SIGNER' &&
      !fields.some(
        (f) =>
          f.recipient_id === r.id &&
          (f.type === 'SIGNATURE' || f.type === 'INITIAL')
      )
  );

  return (
    <div className="space-y-5">
      {/* Top Workspace Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-zinc-200/90 bg-white px-5 py-3.5 shadow-xs">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            href={doc.is_template ? '/templates' : '/'}
            className="rounded-lg border border-zinc-200 p-2 text-zinc-500 transition hover:bg-zinc-50 hover:text-zinc-900"
            title="Kembali"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-base font-semibold text-zinc-900">
                {doc.title}
              </h1>
              {doc.is_template ? (
                <span className="rounded-md bg-violet-50 px-2 py-0.5 text-[11px] font-medium text-violet-700 ring-1 ring-inset ring-violet-600/20">
                  Template
                </span>
              ) : (
                <span
                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${
                    expired
                      ? 'bg-orange-50 text-orange-700 ring-orange-600/20'
                      : doc.status === 'COMPLETED'
                      ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20'
                      : doc.status === 'PENDING'
                      ? 'bg-sky-50 text-sky-700 ring-sky-600/20'
                      : doc.status === 'REJECTED'
                      ? 'bg-red-50 text-red-700 ring-red-600/20'
                      : doc.status === 'CANCELLED'
                      ? 'bg-zinc-100 text-zinc-600 ring-zinc-500/20'
                      : 'bg-amber-50 text-amber-800 ring-amber-600/20'
                  }`}
                >
                  {expired ? 'Kedaluwarsa' : DOCUMENT_STATUS_LABELS[doc.status]}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-zinc-400">
              Dibuat {formatDocumentDate(doc.created_at, 'DD MMM YYYY')} •{' '}
              {doc.signing_mode === 'SEQUENTIAL' ? 'Alur Berurutan' : 'Alur Paralel'}
            </p>
          </div>
        </div>

        {/* Step Navigation Pills (when Editable) or Document Actions (when Sent/Completed) */}
        {isEditable ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-xl border border-zinc-200 bg-zinc-50 p-1">
              {(
                [
                  { num: 1, label: '1. Penerima' },
                  { num: 2, label: '2. Kolom' },
                  { num: 3, label: doc.is_template ? '3. Bagikan' : '3. Kirim' },
                ] as const
              ).map((s) => (
                <button
                  key={s.num}
                  type="button"
                  onClick={async () => {
                    if (step === 2 && fieldsDirty) {
                      await handleSaveFields(true);
                    }
                    setStep(s.num);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    step === s.num
                      ? 'bg-white text-zinc-900 shadow-xs'
                      : 'text-zinc-500 hover:text-zinc-900'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            {step === 2 && (
              <button
                type="button"
                onClick={() => handleSaveFields(false)}
                disabled={savingFields}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
              >
                {savingFields ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                <span>Simpan{fieldsDirty ? ' *' : ''}</span>
              </button>
            )}

            {step < 3 && (
              <button
                type="button"
                onClick={async () => {
                  if (step === 1) {
                    await handleSaveStep1AndContinue(true);
                  } else {
                    if (fieldsDirty) {
                      const ok = await handleSaveFields(true);
                      if (!ok) return;
                    }
                    setStep(3);
                  }
                }}
                disabled={savingStep1 || savingFields}
                className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
              >
                <span>Lanjut</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {doc.status === 'PENDING' && !expired && (
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => handleOverviewAction('remind')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
              >
                <Bell className="h-3.5 w-3.5" />
                <span>Kirim Pengingat</span>
              </button>
            )}

            <button
              type="button"
              disabled={actionBusy}
              onClick={() => handleOverviewAction('save_as_template')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
            >
              <LayoutTemplate className="h-3.5 w-3.5" />
              <span>Jadikan Template</span>
            </button>

            {doc.status === 'PENDING' && (
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => handleOverviewAction('cancel')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50"
              >
                <Ban className="h-3.5 w-3.5" />
                <span>Batalkan</span>
              </button>
            )}

            <a
              href={`/api/documents/${doc.id}/file?version=${
                doc.status === 'COMPLETED' ? 'signed' : 'original'
              }&download=1`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-zinc-800"
            >
              <Download className="h-3.5 w-3.5 text-[#A2E771]" />
              <span>{doc.status === 'COMPLETED' ? 'Unduh PDF Selesai' : 'Unduh PDF Asli'}</span>
            </a>
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {statusBanner && (
        <div className="rounded-xl border border-zinc-200 bg-white px-4 py-3 text-xs font-medium text-zinc-800 shadow-2xs">
          {statusBanner}
        </div>
      )}

      {/* =====================================================================
          MODE EDITOR 3 LANGKAH (DRAFT / TEMPLATE)
         ===================================================================== */}
      {isEditable ? (
        <>
          {/* LANGKAH 1: PENGATURAN & PENERIMA */}
          {step === 1 && (
            <div className="mx-auto max-w-3xl space-y-5">
              {/* Kartu Judul & Pengaturan Umum */}
              <div className="rounded-2xl border border-zinc-200/90 bg-white p-6 shadow-xs">
                <h2 className="text-sm font-semibold text-zinc-900">Informasi Dokumen</h2>
                <p className="mt-0.5 text-xs text-zinc-500">
                  Atur judul, format tanggal otomatis, dan opsi lanjutan dokumen.
                </p>

                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-zinc-700">
                      Judul {doc.is_template ? 'Template' : 'Dokumen'}
                    </label>
                    <input
                      type="text"
                      value={titleDraft}
                      onChange={(e) => setTitleDraft(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm text-zinc-900 outline-none focus:border-zinc-900"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-700">
                      Format Kolom Tanggal
                    </label>
                    <select
                      value={dateFormat}
                      onChange={(e) => setDateFormat(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                    >
                      <option value="DD MMM YYYY">14 Des 2026 (DD MMM YYYY)</option>
                      <option value="DD/MM/YYYY">14/12/2026 (DD/MM/YYYY)</option>
                      <option value="YYYY-MM-DD">2026-12-14 (YYYY-MM-DD)</option>
                      <option value="MM/DD/YYYY">12/14/2026 (MM/DD/YYYY)</option>
                    </select>
                  </div>

                  {!doc.is_template && (
                    <div>
                      <label className="block text-xs font-medium text-zinc-700">
                        Batas Waktu <span className="text-zinc-400">(opsional)</span>
                      </label>
                      <input
                        type="date"
                        value={expiresDateInput}
                        onChange={(e) => setExpiresDateInput(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                      />
                    </div>
                  )}

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-zinc-700">
                      URL Pengalihan Setelah Selesai{' '}
                      <span className="text-zinc-400">(opsional)</span>
                    </label>
                    <input
                      type="url"
                      value={redirectUrlInput}
                      onChange={(e) => setRedirectUrlInput(e.target.value)}
                      placeholder="https://perusahaan-anda.com/terima-kasih"
                      className="mt-1 w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                    />
                  </div>
                </div>
              </div>

              {/* Kartu Penerima */}
              <div className="rounded-2xl border border-zinc-200/90 bg-white p-6 shadow-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-900">
                      {doc.is_template ? 'Peran Penerima Template' : 'Penerima Dokumen'}
                    </h2>
                    <p className="mt-0.5 text-xs text-zinc-500">
                      {doc.is_template
                        ? 'Tentukan peran placeholder (misal: Klien, Manajer) yang akan dipetakan saat template digunakan.'
                        : 'Tambahkan siapa saja yang perlu menandatangani, menyetujui, atau menerima salinan.'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    {!doc.is_template && currentUser && (
                      <button
                        type="button"
                        onClick={handleAddMyself}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                      >
                        <User className="h-3.5 w-3.5" />
                        <span>Tambahkan Saya</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={handleAddRecipientRow}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
                    >
                      <UserPlus className="h-3.5 w-3.5 text-[#A2E771]" />
                      <span>Tambah Penerima</span>
                    </button>
                  </div>
                </div>

                {/* Toggle Parallel vs Sequential */}
                <div className="mt-4 flex items-center justify-between rounded-xl border border-zinc-100 bg-zinc-50/70 px-3.5 py-2.5">
                  <div>
                    <div className="text-xs font-medium text-zinc-800">
                      Urutan tanda tangan bertahap
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      {signingMode === 'SEQUENTIAL'
                        ? 'Penerima diundang satu per satu sesuai nomor giliran.'
                        : 'Semua penerima dapat menandatangani secara bersamaan (Paralel).'}
                    </div>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-700">
                    <input
                      type="checkbox"
                      checked={signingMode === 'SEQUENTIAL'}
                      onChange={(e) =>
                        setSigningMode(e.target.checked ? 'SEQUENTIAL' : 'PARALLEL')
                      }
                      className="h-4 w-4 rounded border-zinc-300 accent-zinc-900"
                    />
                    <span>Berurutan</span>
                  </label>
                </div>

                {/* Daftar Baris Penerima */}
                <div className="mt-4 space-y-2.5">
                  {recipientDrafts.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-zinc-200 py-8 text-center text-xs text-zinc-400">
                      Belum ada penerima. Klik <strong>Tambah Penerima</strong> atau{' '}
                      <strong>Tambahkan Saya</strong>.
                    </div>
                  ) : (
                    recipientDrafts.map((item, idx) => {
                      const theme =
                        RECIPIENT_COLOR_THEMES[idx % RECIPIENT_COLOR_THEMES.length];
                      return (
                        <div
                          key={item.id ?? `row-${idx}`}
                          className="flex flex-wrap items-center gap-2.5 rounded-xl border border-zinc-200/90 bg-white p-3 sm:flex-nowrap"
                        >
                          <span
                            className={`h-3 w-3 shrink-0 rounded-full ${theme.dot}`}
                            title={`Warna penerima #${idx + 1}`}
                          />

                          {signingMode === 'SEQUENTIAL' && (
                            <input
                              type="number"
                              min={1}
                              max={50}
                              value={item.signing_order}
                              onChange={(e) =>
                                setRecipientDrafts((prev) =>
                                  prev.map((r, i) =>
                                    i === idx
                                      ? { ...r, signing_order: Number(e.target.value) || 1 }
                                      : r
                                  )
                                )
                              }
                              className="w-14 rounded-lg border border-zinc-200 px-2 py-1.5 text-center text-xs font-medium text-zinc-900 outline-none focus:border-zinc-900"
                              title="Urutan giliran"
                            />
                          )}

                          <input
                            type="text"
                            placeholder={doc.is_template ? 'Nama Peran (mis. Klien)' : 'Nama Lengkap'}
                            value={item.name}
                            onChange={(e) =>
                              setRecipientDrafts((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, name: e.target.value } : r
                                )
                              )
                            }
                            className="min-w-[130px] flex-1 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                          />

                          <input
                            type="email"
                            placeholder={
                              doc.is_template
                                ? 'klien@template.local'
                                : 'email@perusahaan.com'
                            }
                            value={item.email}
                            onChange={(e) =>
                              setRecipientDrafts((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, email: e.target.value } : r
                                )
                              )
                            }
                            className="min-w-[165px] flex-1 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                          />

                          <select
                            value={item.role}
                            onChange={(e) =>
                              setRecipientDrafts((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? {
                                        ...r,
                                        role: e.target.value as
                                          | 'SIGNER'
                                          | 'APPROVER'
                                          | 'VIEWER'
                                          | 'CC',
                                      }
                                    : r
                                )
                              )
                            }
                            className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 outline-none focus:border-zinc-900"
                          >
                            <option value="SIGNER">Penandatangan</option>
                            <option value="APPROVER">Penyetuju</option>
                            <option value="VIEWER">Pembaca</option>
                            <option value="CC">Tembusan (CC)</option>
                          </select>

                          <button
                            type="button"
                            onClick={() =>
                              setRecipientDrafts((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="rounded-lg p-1.5 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                            title="Hapus penerima"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="mt-6 flex items-center justify-end gap-2 border-t border-zinc-100 pt-4">
                  <button
                    type="button"
                    disabled={savingStep1}
                    onClick={() => handleSaveStep1AndContinue(false)}
                    className="rounded-lg border border-zinc-200 px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
                  >
                    Simpan Saja
                  </button>
                  <button
                    type="button"
                    disabled={savingStep1}
                    onClick={() => handleSaveStep1AndContinue(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
                  >
                    {savingStep1 && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>Simpan &amp; Tempatkan Kolom</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* LANGKAH 2: TEMPATKAN KOLOM INTERAKTIF (KANVAS + INSPEKTOR KONTEKSTUAL) */}
          {step === 2 && (
            <div className="grid gap-6 lg:grid-cols-12">
              {/* Kanvas PDF */}
              <div className="rounded-2xl border border-zinc-200/90 bg-zinc-100/70 p-4 lg:col-span-8">
                <div className="mb-3 flex items-center justify-between px-1 text-xs text-zinc-500">
                  <span>
                    Klik area halaman PDF mana saja untuk menaruh kolom{' '}
                    <strong className="text-zinc-800">{FIELD_TYPE_LABELS[activeTool]}</strong>
                  </span>
                  <span>{fields.length} kolom ditempatkan</span>
                </div>

                <PdfViewer
                  pdfUrl={`/api/documents/${doc.id}/file?version=original`}
                  onPageClick={(pageNum, posX, posY) => placeNewField(pageNum, posX, posY)}
                  renderPageOverlay={(pageNum, dims) => (
                    <FieldOverlay
                      mode="editor"
                      pageNumber={pageNum}
                      pageDimensions={dims}
                      fields={fields}
                      recipientsMap={recipientsMap}
                      selectedFieldId={selectedFieldId}
                      onSelectField={setSelectedFieldId}
                      onUpdateFieldBox={handleUpdateFieldBox}
                      onDeleteField={handleDeleteField}
                    />
                  )}
                />
              </div>

              {/* Panel Kanan: Pilihan Penerima, Palet 8 Kolom, & Properti Kolom */}
              <div className="space-y-4 lg:col-span-4">
                <div className="sticky top-20 space-y-4">
                  {/* Pilihan Penerima & Palet Kolom */}
                  <div className="rounded-2xl border border-zinc-200/90 bg-white p-5 shadow-xs">
                    <label className="block text-xs font-semibold text-zinc-900">
                      Penerima Kolom
                    </label>
                    {editableSigners.length === 0 ? (
                      <div className="mt-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-800">
                        Belum ada penerima aktif.{' '}
                        <button
                          type="button"
                          onClick={() => setStep(1)}
                          className="font-semibold underline"
                        >
                          Kembali ke Langkah 1
                        </button>
                      </div>
                    ) : (
                      <select
                        value={activeRecipientId}
                        onChange={(e) => setActiveRecipientId(e.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-900 outline-none focus:border-zinc-900"
                      >
                        {editableSigners.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name} ({ROLE_LABELS[r.role]})
                          </option>
                        ))}
                      </select>
                    )}

                    <div className="mt-4">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-zinc-900">
                          Jenis Kolom
                        </span>
                        <button
                          type="button"
                          onClick={() => placeNewField(1)}
                          disabled={!activeRecipientId}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-600 hover:text-zinc-900 disabled:opacity-40"
                        >
                          <Plus className="h-3 w-3" /> Tambah ke Hal. 1
                        </button>
                      </div>

                      <div className="mt-2 grid grid-cols-2 gap-2">
                        {PALETTE_TOOLS.map((tool) => {
                          const Icon = tool.icon;
                          const isActive = activeTool === tool.type;
                          return (
                            <button
                              key={tool.type}
                              type="button"
                              onClick={() => setActiveTool(tool.type)}
                              className={`flex h-10 items-center gap-2 rounded-xl border px-3 text-xs font-medium transition ${
                                isActive
                                  ? 'border-zinc-900 bg-zinc-900 text-white shadow-2xs'
                                  : 'border-zinc-200 bg-zinc-50/50 text-zinc-700 hover:bg-zinc-100'
                              }`}
                            >
                              <Icon className="h-3.5 w-3.5 shrink-0" />
                              <span
                                className={`truncate ${
                                  tool.cursive ? 'font-signature text-base' : ''
                                }`}
                              >
                                {tool.label}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Pengaturan Properti Kolom Kontekstual */}
                  <div className="rounded-2xl border border-zinc-200/90 bg-white p-5 shadow-xs">
                    {selectedField ? (
                      <div className="space-y-3.5">
                        <div className="flex items-center justify-between border-b border-zinc-100 pb-2.5">
                          <div>
                            <h3 className="text-xs font-semibold text-zinc-900">
                              Pengaturan {FIELD_TYPE_LABELS[selectedField.type]}
                            </h3>
                            <p className="text-[11px] text-zinc-400">
                              Halaman {selectedField.page_number}
                            </p>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={handleDuplicateSelectedField}
                              className="rounded-lg border border-zinc-200 p-1.5 text-zinc-600 hover:bg-zinc-50"
                              title="Duplikasi kolom"
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteField(selectedField.id)}
                              className="rounded-lg border border-zinc-200 p-1.5 text-red-600 hover:bg-red-50"
                              title="Hapus kolom"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-zinc-600">
                            Ditugaskan Kepada
                          </label>
                          <select
                            value={selectedField.recipient_id}
                            onChange={(e) =>
                              handleUpdateSelectedField({ recipient_id: e.target.value })
                            }
                            className="mt-1 w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                          >
                            {editableSigners.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        {selectedField.type !== 'SIGNATURE' &&
                          selectedField.type !== 'INITIAL' &&
                          selectedField.type !== 'CHECKBOX' && (
                            <>
                              <div>
                                <label className="block text-[11px] font-medium text-zinc-600">
                                  Label / Petunjuk
                                </label>
                                <input
                                  type="text"
                                  value={selectedField.label ?? ''}
                                  onChange={(e) =>
                                    handleUpdateSelectedField({
                                      label: e.target.value || null,
                                      placeholder: e.target.value || null,
                                    })
                                  }
                                  placeholder={`Contoh: ${FIELD_TYPE_LABELS[selectedField.type]}`}
                                  className="mt-1 w-full rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                                />
                              </div>

                              <div>
                                <label className="block text-[11px] font-medium text-zinc-600">
                                  Nilai Awal (Prefill)
                                </label>
                                <input
                                  type="text"
                                  value={selectedField.value ?? ''}
                                  onChange={(e) =>
                                    handleUpdateSelectedField({
                                      value: e.target.value || null,
                                    })
                                  }
                                  placeholder="Kosongkan jika diisi oleh penerima"
                                  className="mt-1 w-full rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                                />
                              </div>
                            </>
                          )}

                        {selectedField.type === 'DROPDOWN' && (
                          <div>
                            <label className="block text-[11px] font-medium text-zinc-600">
                              Daftar Pilihan (pisahkan dengan koma)
                            </label>
                            <input
                              type="text"
                              value={(selectedField.field_meta?.options || []).join(', ')}
                              onChange={(e) => {
                                const opts = e.target.value
                                  .split(',')
                                  .map((s) => s.trim())
                                  .filter(Boolean);
                                handleUpdateSelectedField({
                                  field_meta: {
                                    ...selectedField.field_meta,
                                    options: opts,
                                  },
                                });
                              }}
                              placeholder="Setuju, Revisi, Ditunda"
                              className="mt-1 w-full rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                            />
                          </div>
                        )}

                        {selectedField.type !== 'SIGNATURE' &&
                          selectedField.type !== 'INITIAL' &&
                          selectedField.type !== 'CHECKBOX' && (
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <label className="block text-[11px] font-medium text-zinc-600">
                                  Ukuran Teks
                                </label>
                                <input
                                  type="number"
                                  min={8}
                                  max={24}
                                  value={selectedField.field_meta?.fontSize ?? 11}
                                  onChange={(e) =>
                                    handleUpdateSelectedField({
                                      field_meta: {
                                        ...selectedField.field_meta,
                                        fontSize: Number(e.target.value) || 11,
                                      },
                                    })
                                  }
                                  className="mt-1 w-full rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs text-zinc-900"
                                />
                              </div>

                              <div>
                                <label className="block text-[11px] font-medium text-zinc-600">
                                  Perataan
                                </label>
                                <select
                                  value={selectedField.field_meta?.textAlign ?? 'left'}
                                  onChange={(e) =>
                                    handleUpdateSelectedField({
                                      field_meta: {
                                        ...selectedField.field_meta,
                                        textAlign: e.target.value as
                                          | 'left'
                                          | 'center'
                                          | 'right',
                                      },
                                    })
                                  }
                                  className="mt-1 w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900"
                                >
                                  <option value="left">Kiri</option>
                                  <option value="center">Tengah</option>
                                  <option value="right">Kanan</option>
                                </select>
                              </div>
                            </div>
                          )}

                        <div className="space-y-2 border-t border-zinc-100 pt-2.5">
                          <label className="flex items-center justify-between text-xs text-zinc-700">
                            <span>Wajib diisi penerima</span>
                            <input
                              type="checkbox"
                              checked={Boolean(selectedField.required)}
                              disabled={Boolean(selectedField.read_only)}
                              onChange={(e) =>
                                handleUpdateSelectedField({ required: e.target.checked })
                              }
                              className="h-4 w-4 rounded border-zinc-300 accent-zinc-900"
                            />
                          </label>

                          {selectedField.type !== 'SIGNATURE' &&
                            selectedField.type !== 'INITIAL' && (
                              <label className="flex items-center justify-between text-xs text-zinc-700">
                                <span>Hanya baca (dikunci oleh pengirim)</span>
                                <input
                                  type="checkbox"
                                  checked={Boolean(selectedField.read_only)}
                                  onChange={(e) =>
                                    handleUpdateSelectedField({
                                      read_only: e.target.checked,
                                      required: e.target.checked
                                        ? false
                                        : selectedField.required,
                                    })
                                  }
                                  className="h-4 w-4 rounded border-zinc-300 accent-zinc-900"
                                />
                              </label>
                            )}
                        </div>
                      </div>
                    ) : (
                      <div className="py-4 text-center text-xs text-zinc-400">
                        Klik salah satu kotak kolom pada dokumen untuk mengatur label, prefill,
                        atau kewajiban pengisian.
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* LANGKAH 3: TINJAU & KIRIM (DOKUMEN) ATAU BAGIKAN TAUTAN PUBLIK (TEMPLATE) */}
          {step === 3 && (
            <div className="mx-auto max-w-2xl space-y-5">
              {/* Ringkasan Kesiapan Penerima & Kolom */}
              <div className="rounded-2xl border border-zinc-200/90 bg-white p-6 shadow-xs">
                <h2 className="text-sm font-semibold text-zinc-900">Ringkasan Penerima &amp; Kolom</h2>
                <div className="mt-3 divide-y divide-zinc-100">
                  {doc.recipients.map((r, idx) => {
                    const recFields = fields.filter((f) => f.recipient_id === r.id);
                    const theme =
                      RECIPIENT_COLOR_THEMES[idx % RECIPIENT_COLOR_THEMES.length];
                    return (
                      <div
                        key={r.id}
                        className="flex items-center justify-between py-2.5 text-xs"
                      >
                        <div className="flex items-center gap-2.5">
                          <span
                            className={`flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-semibold ${theme.avatar}`}
                          >
                            {getInitials(r.name)}
                          </span>
                          <div>
                            <div className="font-medium text-zinc-900">{r.name}</div>
                            <div className="text-[11px] text-zinc-400">
                              {r.email} • {ROLE_LABELS[r.role]}
                            </div>
                          </div>
                        </div>
                        <span className="rounded-md bg-zinc-100 px-2 py-1 text-[11px] font-medium text-zinc-700">
                          {recFields.length} kolom
                        </span>
                      </div>
                    );
                  })}
                </div>

                {missingSignatureSigners.length > 0 && (
                  <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                    Perhatian: Penandatangan{' '}
                    <strong>{missingSignatureSigners.map((s) => s.name).join(', ')}</strong> belum
                    memiliki kolom Tanda Tangan atau Paraf.{' '}
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="font-semibold underline"
                    >
                      Tambahkan di Langkah 2
                    </button>
                  </div>
                )}
              </div>

              {doc.is_template ? (
                /* PANEL KHUSUS TEMPLATE: TAUTAN TANDA TANGAN LANGSUNG (/d/[token]) */
                <div className="rounded-2xl border border-zinc-200/90 bg-white p-6 shadow-xs space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <Globe className="h-4 w-4 text-zinc-700" />
                        <h2 className="text-sm font-semibold text-zinc-900">
                          Tautan Tanda Tangan Publik
                        </h2>
                      </div>
                      <p className="mt-1 text-xs text-zinc-500">
                        Bagikan satu tautan publik. Siapa pun yang membukanya dapat langsung
                        mengisi nama, email, dan menandatangani salinan dokumen baru secara mandiri.
                      </p>
                    </div>

                    <button
                      type="button"
                      disabled={togglingDirectLink}
                      onClick={() => handleToggleDirectLink(!doc.direct_link_enabled)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                        doc.direct_link_enabled
                          ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/20 hover:bg-emerald-100'
                          : 'bg-zinc-900 text-white hover:bg-zinc-800'
                      }`}
                    >
                      {togglingDirectLink
                        ? 'Memproses...'
                        : doc.direct_link_enabled
                        ? 'Aktif (Nonaktifkan)'
                        : 'Aktifkan Tautan'}
                    </button>
                  </div>

                  {editableSigners.length > 1 && (
                    <div>
                      <label className="block text-xs font-medium text-zinc-700">
                        Peran yang Diisi Pengunjung Tautan Publik
                      </label>
                      <select
                        value={doc.direct_link_role || editableSigners[0]?.id || ''}
                        onChange={(e) =>
                          handleToggleDirectLink(doc.direct_link_enabled, e.target.value)
                        }
                        className="mt-1 w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-900"
                      >
                        {editableSigners.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name} ({ROLE_LABELS[r.role]})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {doc.direct_link_enabled && doc.direct_signing_url && (
                    <div className="flex items-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 p-2.5">
                      <Link2 className="h-4 w-4 shrink-0 text-zinc-400" />
                      <input
                        type="text"
                        readOnly
                        value={doc.direct_signing_url}
                        className="min-w-0 flex-1 bg-transparent text-xs text-zinc-800 outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleCopy('direct', doc.direct_signing_url!)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-100"
                      >
                        {copiedId === 'direct' ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-600" /> Tersalin
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" /> Salin
                          </>
                        )}
                      </button>
                      <a
                        href={doc.direct_signing_url}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-lg bg-zinc-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-zinc-800"
                      >
                        Buka
                      </a>
                    </div>
                  )}

                  <div className="flex items-center justify-between border-t border-zinc-100 pt-4">
                    <span className="text-xs text-zinc-500">
                      Atau kirim ke penerima tertentu menggunakan template ini:
                    </span>
                    <Link
                      href={`/templates?use=${doc.id}`}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-zinc-800"
                    >
                      <span>Gunakan Template</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>
              ) : (
                /* PANEL PENGIRIMAN DOKUMEN */
                <div className="rounded-2xl border border-zinc-200/90 bg-white p-6 shadow-xs space-y-4">
                  <h2 className="text-sm font-semibold text-zinc-900">Metode Pengiriman</h2>

                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setDistributionMethod('EMAIL')}
                      className={`rounded-xl border p-3 text-left transition ${
                        distributionMethod === 'EMAIL'
                          ? 'border-zinc-900 bg-zinc-900 text-white'
                          : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
                      }`}
                    >
                      <div className="text-xs font-semibold">Kirim via Email</div>
                      <div
                        className={`mt-0.5 text-[11px] ${
                          distributionMethod === 'EMAIL' ? 'text-zinc-300' : 'text-zinc-400'
                        }`}
                      >
                        Kirim undangan otomatis ke kotak masuk penerima
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setDistributionMethod('LINK_ONLY')}
                      className={`rounded-xl border p-3 text-left transition ${
                        distributionMethod === 'LINK_ONLY'
                          ? 'border-zinc-900 bg-zinc-900 text-white'
                          : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
                      }`}
                    >
                      <div className="text-xs font-semibold">Salin Tautan Saja</div>
                      <div
                        className={`mt-0.5 text-[11px] ${
                          distributionMethod === 'LINK_ONLY'
                            ? 'text-zinc-300'
                            : 'text-zinc-400'
                        }`}
                      >
                        Terbitkan dokumen dan bagikan tautan secara manual
                      </div>
                    </button>
                  </div>

                  {distributionMethod === 'EMAIL' && (
                    <div className="space-y-3 pt-1">
                      <div>
                        <label className="block text-xs font-medium text-zinc-700">
                          Subjek Email <span className="text-zinc-400">(opsional)</span>
                        </label>
                        <input
                          type="text"
                          value={emailSubject}
                          onChange={(e) => setEmailSubject(e.target.value)}
                          placeholder={`Permintaan tanda tangan: ${doc.title}`}
                          className="mt-1 w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-zinc-700">
                          Pesan Tambahan <span className="text-zinc-400">(opsional)</span>
                        </label>
                        <textarea
                          rows={3}
                          value={emailMessage}
                          onChange={(e) => setEmailMessage(e.target.value)}
                          placeholder="Halo, mohon tinjau dan tandatangani dokumen terlampir..."
                          className="mt-1 w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2 border-t border-zinc-100 pt-4">
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="rounded-lg border border-zinc-200 px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                    >
                      Kembali ke Kolom
                    </button>
                    <button
                      type="button"
                      disabled={
                        sendingDoc ||
                        doc.recipients.length === 0 ||
                        missingSignatureSigners.length > 0
                      }
                      onClick={handleSendForSigning}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
                    >
                      {sendingDoc ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5 text-[#A2E771]" />
                      )}
                      <span>
                        {distributionMethod === 'LINK_ONLY'
                          ? 'Terbitkan Tautan'
                          : 'Kirim Dokumen'}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        /* =====================================================================
           MODE RINGKASAN & PEMANTAUAN (PENDING / COMPLETED / REJECTED / CANCELLED)
           ===================================================================== */
        <div className="space-y-5">
          {doc.status === 'REJECTED' && rejectedRecipient && (
            <div className="flex items-start gap-3 rounded-2xl border border-red-200 bg-red-50/70 p-4 text-xs text-red-800">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <div>
                <div className="font-semibold">
                  Ditolak oleh {rejectedRecipient.name} ({rejectedRecipient.email})
                </div>
                {rejectedRecipient.rejection_reason && (
                  <p className="mt-1 text-red-700">
                    Alasan: &ldquo;{rejectedRecipient.rejection_reason}&rdquo;
                  </p>
                )}
              </div>
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-12">
            {/* Pratinjau PDF */}
            <div className="rounded-2xl border border-zinc-200/90 bg-zinc-100/70 p-4 lg:col-span-8">
              <PdfViewer
                pdfUrl={`/api/documents/${doc.id}/file?version=${
                  doc.status === 'COMPLETED' ? 'signed' : 'original'
                }`}
                renderPageOverlay={(pageNum, dims) =>
                  doc.status === 'COMPLETED' ? null : (
                    <FieldOverlay
                      mode="readonly"
                      pageNumber={pageNum}
                      pageDimensions={dims}
                      fields={fields}
                      recipientsMap={recipientsMap}
                    />
                  )
                }
              />
            </div>

            {/* Panel Kanan: Status Penerima + Riwayat Aktivitas */}
            <div className="space-y-5 lg:col-span-4">
              <div className="rounded-2xl border border-zinc-200/90 bg-white p-5 shadow-xs">
                <h2 className="text-sm font-semibold text-zinc-900">Penerima</h2>
                <div className="mt-3 space-y-2.5">
                  {doc.recipients.map((r, idx) => {
                    const theme =
                      RECIPIENT_COLOR_THEMES[idx % RECIPIENT_COLOR_THEMES.length];
                    return (
                      <div
                        key={r.id}
                        className="rounded-xl border border-zinc-200/80 bg-zinc-50/40 p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${theme.avatar}`}
                            >
                              {getInitials(r.name)}
                            </span>
                            <span className="truncate font-medium text-zinc-900">
                              {doc.signing_mode === 'SEQUENTIAL' ? `#${r.signing_order} ` : ''}
                              {r.name}
                            </span>
                          </div>

                          <span
                            className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-medium ${
                              r.status === 'SIGNED'
                                ? 'bg-emerald-50 text-emerald-700'
                                : r.status === 'REJECTED'
                                ? 'bg-red-50 text-red-700'
                                : r.status === 'VIEWED'
                                ? 'bg-sky-50 text-sky-700'
                                : 'bg-zinc-100 text-zinc-600'
                            }`}
                          >
                            {RECIPIENT_STATUS_LABELS[r.status]}
                          </span>
                        </div>

                        <div className="mt-1 truncate text-[11px] text-zinc-500">
                          {r.email} • {ROLE_LABELS[r.role]}
                        </div>

                        {r.signed_at && (
                          <div className="mt-1 flex items-center gap-1 text-[11px] text-emerald-700">
                            <CheckCircle2 className="h-3 w-3" />
                            <span>
                              Selesai {new Date(r.signed_at).toLocaleString('id-ID')}
                            </span>
                          </div>
                        )}

                        <div className="mt-2.5 flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleCopy(r.id, r.signing_url)}
                            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50"
                          >
                            {copiedId === r.id ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-600" /> Tersalin
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" /> Salin Tautan
                              </>
                            )}
                          </button>

                          <a
                            href={r.signing_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50"
                          >
                            <ExternalLink className="h-3 w-3" />
                            <span>Buka</span>
                          </a>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <AuditTrailCard logs={doc.audit_logs} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
