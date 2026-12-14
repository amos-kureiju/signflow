'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Ban,
  Bell,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FilePlus2,
  FileText,
  FolderOpen,
  FolderPlus,
  LayoutTemplate,
  Loader2,
  MoreHorizontal,
  PenLine,
  Search,
  TimerOff,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  DOCUMENT_STATUS_LABELS,
  formatDocumentDate,
  getInitials,
  isDocumentExpired,
  RECIPIENT_COLOR_THEMES,
  RECIPIENT_STATUS_LABELS,
  ROLE_LABELS,
} from '@/lib/format';

interface FolderItem {
  id: string;
  name: string;
  color: string;
  _count: { documents: number };
}

interface RecipientOverview {
  id: string;
  name: string;
  email: string;
  role: 'SIGNER' | 'APPROVER' | 'VIEWER' | 'CC';
  signing_order: number;
  status: 'PENDING' | 'SENT' | 'VIEWED' | 'SIGNED' | 'REJECTED';
  signed_at: string | null;
  rejection_reason?: string | null;
}

interface DocumentRow {
  id: string;
  title: string;
  folder_id: string | null;
  folder: { id: string; name: string; color: string } | null;
  status: 'DRAFT' | 'PENDING' | 'COMPLETED' | 'REJECTED' | 'CANCELLED';
  signing_mode: 'PARALLEL' | 'SEQUENTIAL';
  expires_at: string | null;
  created_at: string;
  completed_at: string | null;
  my_action_token: string | null;
  recipients: RecipientOverview[];
  _count: {
    fields: number;
    audit_logs: number;
  };
}

type StatusTab =
  | 'ALL'
  | 'ACTION_REQUIRED'
  | 'PENDING'
  | 'COMPLETED'
  | 'DRAFT'
  | 'REJECTED'
  | 'CANCELLED';

export default function DashboardHomePage() {
  const router = useRouter();
  const [documents, setDocuments] = useState<DocumentRow[]>([]);
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Filter & Search
  const [statusTab, setStatusTab] = useState<StatusTab>('ALL');
  const [activeFolderId, setActiveFolderId] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Upload Dialog & Full-page Dropzone
  const [uploadModalOpen, setUploadModalOpen] = useState<boolean>(false);
  const [uploading, setUploading] = useState<boolean>(false);
  const [titleInput, setTitleInput] = useState<string>('');
  const [uploadFolderId, setUploadFolderId] = useState<string>('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [windowDragging, setWindowDragging] = useState<boolean>(false);
  const dragDepthRef = useRef<number>(0);

  // New Folder Modal
  const [folderModalOpen, setFolderModalOpen] = useState<boolean>(false);
  const [newFolderName, setNewFolderName] = useState<string>('');
  const [creatingFolder, setCreatingFolder] = useState<boolean>(false);

  // Row dropdown & Move Folder modal
  const [openMenuDocId, setOpenMenuDocId] = useState<string | null>(null);
  const [moveFolderDoc, setMoveFolderDoc] = useState<DocumentRow | null>(null);
  const [busyDocId, setBusyDocId] = useState<string | null>(null);

  const fetchDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/documents?type=document');
      const data = await res.json();
      if (res.ok) {
        setDocuments(data.documents || []);
        setFolders(data.folders || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchDashboard();
  }, [fetchDashboard]);

  // Close row dropdown when clicking outside
  useEffect(() => {
    const close = () => setOpenMenuDocId(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, []);

  const uploadPdfFile = async (file: File, customTitle?: string, targetFolderId?: string) => {
    setUploading(true);
    setBanner(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      if (customTitle?.trim()) formData.append('title', customTitle.trim());
      const effectiveFolder =
        targetFolderId ?? (activeFolderId !== 'ALL' ? activeFolderId : '');
      if (effectiveFolder) formData.append('folder_id', effectiveFolder);

      const res = await fetch('/api/documents', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: 'err', text: data.error || 'Gagal mengunggah PDF.' });
        setUploading(false);
        return;
      }
      setUploadModalOpen(false);
      router.push(`/documents/${data.document.id}`);
    } catch {
      setBanner({ type: 'err', text: 'Gagal menghubungi server saat mengunggah.' });
      setUploading(false);
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) return;
    await uploadPdfFile(selectedFile, titleInput, uploadFolderId);
  };

  // Full-page PDF drag & drop
  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    if (!e.dataTransfer.types.includes('Files')) return;
    dragDepthRef.current += 1;
    setWindowDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setWindowDragging(false);
  };

  const handleDropOnWindow = async (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setWindowDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setBanner({ type: 'err', text: 'Hanya berkas berformat PDF yang didukung.' });
      return;
    }
    await uploadPdfFile(file);
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    setCreatingFolder(true);
    try {
      const res = await fetch('/api/folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newFolderName.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: 'err', text: data.error || 'Gagal membuat folder.' });
        return;
      }
      setNewFolderName('');
      setFolderModalOpen(false);
      await fetchDashboard();
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleDeleteFolder = async (folderId: string, folderName: string) => {
    if (!window.confirm(`Hapus folder "${folderName}"? Dokumen di dalamnya tidak akan terhapus.`)) {
      return;
    }
    const res = await fetch(`/api/folders/${folderId}`, { method: 'DELETE' });
    if (res.ok) {
      if (activeFolderId === folderId) setActiveFolderId('ALL');
      await fetchDashboard();
    }
  };

  const handleDocAction = async (
    doc: DocumentRow,
    action: 'remind' | 'duplicate' | 'save_as_template' | 'cancel' | 'delete'
  ) => {
    setOpenMenuDocId(null);
    setBanner(null);

    if (action === 'delete') {
      if (!window.confirm(`Hapus dokumen "${doc.title}"?`)) return;
      setBusyDocId(doc.id);
      try {
        const res = await fetch(`/api/documents/${doc.id}`, { method: 'DELETE' });
        if (res.ok) {
          setDocuments((prev) => prev.filter((d) => d.id !== doc.id));
          setBanner({ type: 'ok', text: `Dokumen "${doc.title}" dihapus.` });
        }
      } finally {
        setBusyDocId(null);
      }
      return;
    }

    if (action === 'cancel') {
      if (!window.confirm(`Batalkan permintaan tanda tangan untuk "${doc.title}"?`)) return;
    }

    setBusyDocId(doc.id);
    try {
      const res = await fetch(`/api/documents/${doc.id}/actions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: 'err', text: data.error || 'Gagal memproses aksi.' });
        return;
      }

      if (action === 'remind') {
        setBanner({
          type: 'ok',
          text: `Pengingat dikirim ke ${data.remindedCount} penerima.`,
        });
      } else if (action === 'duplicate') {
        router.push(`/documents/${data.document.id}`);
      } else if (action === 'save_as_template') {
        setBanner({
          type: 'ok',
          text: `"${doc.title}" disimpan ke daftar Template.`,
        });
      } else if (action === 'cancel') {
        setBanner({ type: 'ok', text: `Dokumen "${doc.title}" telah dibatalkan.` });
        await fetchDashboard();
      }
    } finally {
      setBusyDocId(null);
    }
  };

  const handleMoveFolder = async (docId: string, folderId: string | null) => {
    setBusyDocId(docId);
    try {
      const res = await fetch(`/api/documents/${docId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder_id: folderId }),
      });
      if (res.ok) {
        setMoveFolderDoc(null);
        await fetchDashboard();
      }
    } finally {
      setBusyDocId(null);
    }
  };

  // Filtered counts & rows
  const folderScopedDocs = useMemo(() => {
    if (activeFolderId === 'ALL') return documents;
    return documents.filter((d) => d.folder_id === activeFolderId);
  }, [documents, activeFolderId]);

  const counts = useMemo(() => {
    return {
      ALL: folderScopedDocs.length,
      ACTION_REQUIRED: folderScopedDocs.filter((d) => Boolean(d.my_action_token)).length,
      PENDING: folderScopedDocs.filter((d) => d.status === 'PENDING').length,
      COMPLETED: folderScopedDocs.filter((d) => d.status === 'COMPLETED').length,
      DRAFT: folderScopedDocs.filter((d) => d.status === 'DRAFT').length,
      REJECTED: folderScopedDocs.filter((d) => d.status === 'REJECTED').length,
      CANCELLED: folderScopedDocs.filter((d) => d.status === 'CANCELLED').length,
    };
  }, [folderScopedDocs]);

  const visibleDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return folderScopedDocs.filter((doc) => {
      if (statusTab === 'ACTION_REQUIRED' && !doc.my_action_token) return false;
      if (
        statusTab !== 'ALL' &&
        statusTab !== 'ACTION_REQUIRED' &&
        doc.status !== statusTab
      ) {
        return false;
      }

      if (!q) return true;
      if (doc.title.toLowerCase().includes(q)) return true;
      return doc.recipients.some(
        (r) => r.name.toLowerCase().includes(q) || r.email.toLowerCase().includes(q)
      );
    });
  }, [folderScopedDocs, statusTab, searchQuery]);

  const renderStatusCell = (doc: DocumentRow) => {
    const expired = isDocumentExpired(doc.expires_at, doc.status);
    if (expired) {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-orange-600">
          <TimerOff className="h-3.5 w-3.5" />
          <span>{DOCUMENT_STATUS_LABELS.EXPIRED}</span>
        </span>
      );
    }
    switch (doc.status) {
      case 'COMPLETED':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-800">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
            <span>Selesai</span>
          </span>
        );
      case 'PENDING':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-800">
            <Clock className="h-3.5 w-3.5 text-sky-500" />
            <span>Menunggu</span>
          </span>
        );
      case 'REJECTED':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-800">
            <XCircle className="h-3.5 w-3.5 text-red-500" />
            <span>Ditolak</span>
          </span>
        );
      case 'CANCELLED':
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500">
            <Ban className="h-3.5 w-3.5 text-zinc-400" />
            <span>Dibatalkan</span>
          </span>
        );
      case 'DRAFT':
      default:
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-600">
            <FileText className="h-3.5 w-3.5 text-amber-500" />
            <span>Draf</span>
          </span>
        );
    }
  };

  return (
    <div
      className="relative min-h-[calc(100vh-7rem)] space-y-6"
      onDragEnter={handleDragEnter}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={handleDragLeave}
      onDrop={handleDropOnWindow}
    >
      {/* Full-Screen Frosted Dropzone Overlay */}
      {windowDragging && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/20 backdrop-blur-sm">
          <div className="flex flex-col items-center rounded-2xl border-2 border-dashed border-zinc-900 bg-white px-12 py-10 text-center shadow-xl">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-zinc-900 text-[#A2E771]">
              <Upload className="h-6 w-6" />
            </div>
            <p className="mt-3 text-base font-semibold text-zinc-900">
              Lepaskan berkas PDF untuk mengunggah
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              Dokumen akan langsung dibuka di ruang persiapan
            </p>
          </div>
        </div>
      )}

      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">Dokumen</h1>
          <p className="mt-0.5 text-xs text-zinc-500">
            Tarik berkas PDF ke halaman ini atau klik Unggah Dokumen untuk memulai.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setFolderModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50"
          >
            <FolderPlus className="h-3.5 w-3.5 text-zinc-500" />
            <span>Folder Baru</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSelectedFile(null);
              setTitleInput('');
              setUploadFolderId(activeFolderId !== 'ALL' ? activeFolderId : '');
              setUploadModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-zinc-800"
          >
            <FilePlus2 className="h-3.5 w-3.5 text-[#A2E771]" />
            <span>Unggah Dokumen</span>
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`flex items-center justify-between rounded-xl border px-4 py-2.5 text-xs font-medium ${
            banner.type === 'ok'
              ? 'border-zinc-200 bg-white text-zinc-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-zinc-400 hover:text-zinc-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Folder Filter Bar */}
      {folders.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveFolderId('ALL')}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              activeFolderId === 'ALL'
                ? 'border-zinc-900 bg-zinc-900 text-white'
                : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50'
            }`}
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>Semua Folder</span>
            <span className="opacity-70">({documents.length})</span>
          </button>

          {folders.map((f) => {
            const countInFolder = documents.filter((d) => d.folder_id === f.id).length;
            const isSelected = activeFolderId === f.id;
            return (
              <div key={f.id} className="group inline-flex items-center">
                <button
                  type="button"
                  onClick={() => setActiveFolderId(isSelected ? 'ALL' : f.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                    isSelected
                      ? 'border-zinc-900 bg-zinc-900 text-white'
                      : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50'
                  }`}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>{f.name}</span>
                  <span className="opacity-70">({countInFolder})</span>
                </button>
                {isSelected && (
                  <button
                    type="button"
                    onClick={() => handleDeleteFolder(f.id, f.name)}
                    className="ml-1 rounded p-1 text-zinc-400 hover:bg-red-50 hover:text-red-600"
                    title="Hapus folder"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Filter Tabs + Search Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-zinc-200/80 bg-white p-1">
          {(
            [
              { id: 'ALL', label: 'Semua' },
              { id: 'ACTION_REQUIRED', label: 'Perlu Tindakan' },
              { id: 'PENDING', label: 'Menunggu' },
              { id: 'COMPLETED', label: 'Selesai' },
              { id: 'DRAFT', label: 'Draf' },
              { id: 'REJECTED', label: 'Ditolak' },
              { id: 'CANCELLED', label: 'Dibatalkan' },
            ] as const
          ).map((tab) => {
            const count = counts[tab.id];
            if (
              (tab.id === 'REJECTED' || tab.id === 'CANCELLED' || tab.id === 'ACTION_REQUIRED') &&
              count === 0 &&
              statusTab !== tab.id
            ) {
              return null;
            }
            const active = statusTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'bg-zinc-900 text-white'
                    : 'text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                    active ? 'bg-white/20 text-white' : 'bg-zinc-100 text-zinc-500'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari judul atau penerima..."
            className="w-full rounded-lg border border-zinc-200 bg-white py-1.5 pl-8 pr-7 text-xs text-zinc-900 outline-none transition focus:border-zinc-900"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Documents Table Card */}
      <div className="overflow-visible rounded-2xl border border-zinc-200/90 bg-white shadow-sm">
        {loading ? (
          <div className="flex items-center justify-center py-20 text-xs text-zinc-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-zinc-400" />
            Memuat dokumen...
          </div>
        ) : visibleDocs.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-20 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-400">
              <FileText className="h-5 w-5" />
            </div>
            <p className="mt-3 text-sm font-medium text-zinc-800">
              {documents.length === 0
                ? 'Belum ada dokumen'
                : 'Tidak ada dokumen yang cocok dengan filter'}
            </p>
            <p className="mt-1 max-w-xs text-xs text-zinc-500">
              {documents.length === 0
                ? 'Unggah berkas PDF pertama Anda atau tarik langsung ke halaman ini.'
                : 'Coba ubah filter status atau kata kunci pencarian.'}
            </p>
            {documents.length === 0 && (
              <button
                type="button"
                onClick={() => setUploadModalOpen(true)}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-zinc-800"
              >
                <Upload className="h-3.5 w-3.5 text-[#A2E771]" />
                <span>Unggah PDF</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-200/80 bg-zinc-50/60 text-[11px] font-medium text-zinc-500">
                <tr>
                  <th className="px-5 py-3">Dibuat</th>
                  <th className="px-4 py-3">Judul</th>
                  <th className="px-4 py-3">Penerima</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {visibleDocs.map((doc) => {
                  const actors = doc.recipients.filter((r) => r.role !== 'CC');
                  const doneCount = actors.filter((r) => r.status === 'SIGNED').length;
                  const isBusy = busyDocId === doc.id;

                  return (
                    <tr
                      key={doc.id}
                      className="group transition hover:bg-zinc-50/70"
                    >
                      <td className="whitespace-nowrap px-5 py-3.5 text-zinc-500">
                        {formatDocumentDate(doc.created_at, 'DD MMM YYYY')}
                      </td>

                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-2">
                          <Link
                            href={`/documents/${doc.id}`}
                            className="font-medium text-zinc-900 hover:underline"
                          >
                            {doc.title}
                          </Link>
                          {doc.folder && (
                            <span className="rounded-md bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600">
                              {doc.folder.name}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[11px] text-zinc-400">
                          {doc.signing_mode === 'SEQUENTIAL' ? 'Berurutan' : 'Paralel'} •{' '}
                          {doc._count.fields} kolom
                        </div>
                      </td>

                      <td className="px-4 py-3.5">
                        {doc.recipients.length === 0 ? (
                          <span className="text-zinc-400">Belum diatur</span>
                        ) : (
                          <div className="flex items-center gap-2.5">
                            <div className="flex -space-x-1.5">
                              {doc.recipients.slice(0, 4).map((r, idx) => {
                                const theme =
                                  RECIPIENT_COLOR_THEMES[idx % RECIPIENT_COLOR_THEMES.length];
                                return (
                                  <div
                                    key={r.id}
                                    title={`${r.name} (${r.email}) — ${ROLE_LABELS[r.role]} • ${
                                      RECIPIENT_STATUS_LABELS[r.status]
                                    }`}
                                    className={`relative flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-semibold ring-2 ring-white ${theme.avatar}`}
                                  >
                                    {getInitials(r.name)}
                                    {r.status === 'SIGNED' && (
                                      <span className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full bg-emerald-500 ring-1 ring-white" />
                                    )}
                                    {r.status === 'REJECTED' && (
                                      <span className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full bg-red-500 ring-1 ring-white" />
                                    )}
                                  </div>
                                );
                              })}
                              {doc.recipients.length > 4 && (
                                <div className="flex h-6 w-6 items-center justify-center rounded-full bg-zinc-100 text-[10px] font-semibold text-zinc-600 ring-2 ring-white">
                                  +{doc.recipients.length - 4}
                                </div>
                              )}
                            </div>
                            {actors.length > 0 && (
                              <span className="text-[11px] text-zinc-500">
                                {doneCount}/{actors.length}
                              </span>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="whitespace-nowrap px-4 py-3.5">
                        {renderStatusCell(doc)}
                      </td>

                      <td className="whitespace-nowrap px-5 py-3.5">
                        <div className="flex items-center justify-end gap-1.5">
                          {doc.my_action_token ? (
                            <Link
                              href={`/sign/${doc.my_action_token}`}
                              className="inline-flex w-28 items-center justify-center gap-1.5 rounded-lg bg-[#A2E771] px-3 py-1.5 text-xs font-semibold text-zinc-900 transition hover:bg-[#93dc5f]"
                            >
                              <PenLine className="h-3.5 w-3.5" />
                              <span>Tandatangani</span>
                            </Link>
                          ) : doc.status === 'DRAFT' ? (
                            <Link
                              href={`/documents/${doc.id}`}
                              className="inline-flex w-28 items-center justify-center gap-1.5 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-zinc-800"
                            >
                              <span>Edit</span>
                            </Link>
                          ) : doc.status === 'COMPLETED' ? (
                            <a
                              href={`/api/documents/${doc.id}/file?version=signed&download=1`}
                              className="inline-flex w-28 items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-800 transition hover:bg-zinc-50"
                            >
                              <Download className="h-3.5 w-3.5" />
                              <span>Unduh</span>
                            </a>
                          ) : (
                            <Link
                              href={`/documents/${doc.id}`}
                              className="inline-flex w-28 items-center justify-center rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50"
                            >
                              <span>Detail</span>
                            </Link>
                          )}

                          {/* More Dropdown */}
                          <div
                            className="relative"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                setOpenMenuDocId((prev) => (prev === doc.id ? null : doc.id))
                              }
                              className="rounded-lg border border-zinc-200 bg-white p-1.5 text-zinc-500 transition hover:bg-zinc-50 hover:text-zinc-900"
                              title="Opsi lainnya"
                            >
                              {isBusy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <MoreHorizontal className="h-3.5 w-3.5" />
                              )}
                            </button>

                            {openMenuDocId === doc.id && (
                              <div className="absolute right-0 top-9 z-40 w-48 rounded-xl border border-zinc-200 bg-white p-1 shadow-lg">
                                <Link
                                  href={`/documents/${doc.id}`}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-700 hover:bg-zinc-50"
                                >
                                  <FileText className="h-3.5 w-3.5 text-zinc-400" />
                                  <span>Buka Detail</span>
                                </Link>

                                {doc.status === 'PENDING' && (
                                  <button
                                    type="button"
                                    onClick={() => handleDocAction(doc, 'remind')}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-700 hover:bg-zinc-50"
                                  >
                                    <Bell className="h-3.5 w-3.5 text-zinc-400" />
                                    <span>Kirim Pengingat</span>
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => handleDocAction(doc, 'duplicate')}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-700 hover:bg-zinc-50"
                                >
                                  <Copy className="h-3.5 w-3.5 text-zinc-400" />
                                  <span>Duplikasi</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleDocAction(doc, 'save_as_template')}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-700 hover:bg-zinc-50"
                                >
                                  <LayoutTemplate className="h-3.5 w-3.5 text-zinc-400" />
                                  <span>Simpan sbg Template</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenuDocId(null);
                                    setMoveFolderDoc(doc);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-700 hover:bg-zinc-50"
                                >
                                  <FolderOpen className="h-3.5 w-3.5 text-zinc-400" />
                                  <span>Pindah Folder</span>
                                </button>

                                <div className="my-1 border-t border-zinc-100" />

                                {doc.status === 'PENDING' && (
                                  <button
                                    type="button"
                                    onClick={() => handleDocAction(doc, 'cancel')}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-amber-700 hover:bg-amber-50"
                                  >
                                    <Ban className="h-3.5 w-3.5" />
                                    <span>Batalkan Dokumen</span>
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => handleDocAction(doc, 'delete')}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-red-600 hover:bg-red-50"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  <span>Hapus</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Upload Document Modal */}
      {uploadModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-zinc-900">Unggah Dokumen</h2>
              <button
                type="button"
                onClick={() => setUploadModalOpen(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleUploadSubmit} className="mt-4 space-y-4">
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-zinc-200 bg-zinc-50/70 px-4 py-7 text-center transition hover:border-zinc-400 hover:bg-zinc-50">
                <Upload className="h-6 w-6 text-zinc-400" />
                <span className="mt-2 text-xs font-medium text-zinc-800">
                  {selectedFile ? selectedFile.name : 'Klik untuk memilih berkas PDF'}
                </span>
                <span className="mt-0.5 text-[11px] text-zinc-400">
                  {selectedFile
                    ? `${(selectedFile.size / (1024 * 1024)).toFixed(2)} MB`
                    : 'Maksimal 25 MB'}
                </span>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                />
              </label>

              <div>
                <label className="block text-xs font-medium text-zinc-700">
                  Judul Dokumen <span className="text-zinc-400">(opsional)</span>
                </label>
                <input
                  type="text"
                  value={titleInput}
                  onChange={(e) => setTitleInput(e.target.value)}
                  placeholder="Otomatis mengikuti nama berkas jika dikosongkan"
                  className="mt-1 w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                />
              </div>

              {folders.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-zinc-700">Folder</label>
                  <select
                    value={uploadFolderId}
                    onChange={(e) => setUploadFolderId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                  >
                    <option value="">Tanpa Folder</option>
                    {folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setUploadModalOpen(false)}
                  className="rounded-lg border border-zinc-200 px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={!selectedFile || uploading}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
                >
                  {uploading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{uploading ? 'Mengunggah...' : 'Lanjutkan'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Folder Modal */}
      {folderModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-zinc-900">Buat Folder Baru</h2>
              <button
                type="button"
                onClick={() => setFolderModalOpen(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreateFolder} className="mt-3 space-y-3">
              <input
                type="text"
                required
                autoFocus
                maxLength={60}
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="Contoh: Kontrak Klien"
                className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs text-zinc-900 outline-none focus:border-zinc-900"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setFolderModalOpen(false)}
                  className="rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={creatingFolder}
                  className="rounded-lg bg-zinc-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
                >
                  {creatingFolder ? 'Menyimpan...' : 'Simpan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Move Folder Modal */}
      {moveFolderDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-zinc-900">Pindah Folder</h2>
              <button
                type="button"
                onClick={() => setMoveFolderDoc(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 truncate text-xs text-zinc-500">{moveFolderDoc.title}</p>
            <div className="mt-3 space-y-1.5">
              <button
                type="button"
                onClick={() => handleMoveFolder(moveFolderDoc.id, null)}
                className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-xs font-medium ${
                  moveFolderDoc.folder_id === null
                    ? 'border-zinc-900 bg-zinc-900 text-white'
                    : 'border-zinc-200 text-zinc-700 hover:bg-zinc-50'
                }`}
              >
                <span>Tanpa Folder</span>
              </button>
              {folders.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => handleMoveFolder(moveFolderDoc.id, f.id)}
                  className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-xs font-medium ${
                    moveFolderDoc.folder_id === f.id
                      ? 'border-zinc-900 bg-zinc-900 text-white'
                      : 'border-zinc-200 text-zinc-700 hover:bg-zinc-50'
                  }`}
                >
                  <span>{f.name}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
