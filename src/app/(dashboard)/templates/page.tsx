'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowRight,
  Check,
  Copy,
  Globe,
  LayoutTemplate,
  Loader2,
  Pencil,
  Plus,
  Search,
  Send,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { formatDocumentDate, ROLE_LABELS } from '@/lib/format';

interface TemplateRecipient {
  id: string;
  name: string;
  email: string;
  role: 'SIGNER' | 'APPROVER' | 'VIEWER' | 'CC';
  signing_order: number;
}

interface TemplateItem {
  id: string;
  title: string;
  direct_link_enabled: boolean;
  direct_signing_url: string | null;
  signing_mode: 'PARALLEL' | 'SEQUENTIAL';
  created_at: string;
  recipients: TemplateRecipient[];
  _count: { fields: number };
}

function TemplatesContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const autoUseId = searchParams.get('use');

  const [templates, setTemplates] = useState<TemplateItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Create Template Modal
  const [createOpen, setCreateOpen] = useState<boolean>(false);
  const [file, setFile] = useState<File | null>(null);
  const [titleInput, setTitleInput] = useState<string>('');
  const [uploading, setUploading] = useState<boolean>(false);

  // Use Template Modal
  const [activeTemplate, setActiveTemplate] = useState<TemplateItem | null>(null);
  const [useDocTitle, setUseDocTitle] = useState<string>('');
  const [sendImmediately, setSendImmediately] = useState<boolean>(true);
  const [mappings, setMappings] = useState<
    Record<string, { name: string; email: string }>
  >({});
  const [spawning, setSpawning] = useState<boolean>(false);

  const fetchTemplates = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/documents?type=template');
      const data = await res.json();
      if (res.ok) {
        const list: TemplateItem[] = data.documents || [];
        setTemplates(list);
        if (autoUseId) {
          const found = list.find((t) => t.id === autoUseId);
          if (found) openUseModal(found);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [autoUseId]);

  useEffect(() => {
    fetchTemplates();
  }, [fetchTemplates]);

  const openUseModal = (tpl: TemplateItem) => {
    setActiveTemplate(tpl);
    setUseDocTitle(tpl.title.replace(/\s*\(Template\)$/i, ''));
    setSendImmediately(true);
    const initMap: Record<string, { name: string; email: string }> = {};
    for (const r of tpl.recipients) {
      initMap[r.id] = {
        name: r.email.endsWith('@template.local') ? '' : r.name,
        email: r.email.endsWith('@template.local') ? '' : r.email,
      };
    }
    setMappings(initMap);
    setBanner(null);
  };

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setUploading(true);
    setBanner(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('is_template', 'true');
      if (titleInput.trim()) formData.append('title', titleInput.trim());

      const res = await fetch('/api/documents', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: 'err', text: data.error || 'Gagal membuat template.' });
        setUploading(false);
        return;
      }
      setCreateOpen(false);
      router.push(`/documents/${data.document.id}`);
    } catch {
      setBanner({ type: 'err', text: 'Gagal menghubungi server.' });
      setUploading(false);
    }
  };

  const handleUseTemplateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTemplate) return;
    setSpawning(true);
    setBanner(null);

    try {
      const recipientMappings = activeTemplate.recipients.map((r) => ({
        template_recipient_id: r.id,
        name: mappings[r.id]?.name?.trim() || '',
        email: mappings[r.id]?.email?.trim() || '',
      }));

      const res = await fetch(`/api/documents/${activeTemplate.id}/actions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'use_template',
          title: useDocTitle.trim() || activeTemplate.title,
          send_immediately: sendImmediately,
          recipient_mappings: recipientMappings,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ type: 'err', text: data.error || 'Gagal menggunakan template.' });
        setSpawning(false);
        return;
      }

      setActiveTemplate(null);
      router.push(`/documents/${data.document.id}`);
    } catch {
      setBanner({ type: 'err', text: 'Gagal menghubungi server.' });
      setSpawning(false);
    }
  };

  const handleDeleteTemplate = async (tpl: TemplateItem) => {
    if (!window.confirm(`Hapus template "${tpl.title}"?`)) return;
    const res = await fetch(`/api/documents/${tpl.id}`, { method: 'DELETE' });
    if (res.ok) {
      setTemplates((prev) => prev.filter((t) => t.id !== tpl.id));
    }
  };

  const handleCopy = async (id: string, url: string) => {
    await navigator.clipboard.writeText(url);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const filtered = templates.filter((t) =>
    t.title.toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">Template</h1>
          <p className="mt-0.5 text-xs text-zinc-500">
            Siapkan tata letak dokumen sekali untuk dikirim berulang kali atau melalui tautan publik.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setFile(null);
            setTitleInput('');
            setCreateOpen(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-zinc-800"
        >
          <Plus className="h-3.5 w-3.5 text-[#A2E771]" />
          <span>Template Baru</span>
        </button>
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

      <div className="relative w-full sm:w-64">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Cari template..."
          className="w-full rounded-lg border border-zinc-200 bg-white py-1.5 pl-8 pr-3 text-xs text-zinc-900 outline-none focus:border-zinc-900"
        />
      </div>

      <div className="rounded-2xl border border-zinc-200/90 bg-white shadow-xs">
        {loading ? (
          <div className="flex items-center justify-center py-20 text-xs text-zinc-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin text-zinc-400" />
            Memuat template...
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-20 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-400">
              <LayoutTemplate className="h-5 w-5" />
            </div>
            <p className="mt-3 text-sm font-medium text-zinc-800">Belum ada template</p>
            <p className="mt-1 max-w-xs text-xs text-zinc-500">
              Buat template untuk formulir standar, NDA, atau surat perjanjian berulang.
            </p>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-zinc-800"
            >
              <Plus className="h-3.5 w-3.5 text-[#A2E771]" />
              <span>Buat Template</span>
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-200/80 bg-zinc-50/60 text-[11px] font-medium text-zinc-500">
                <tr>
                  <th className="px-5 py-3">Dibuat</th>
                  <th className="px-4 py-3">Judul Template</th>
                  <th className="px-4 py-3">Peran</th>
                  <th className="px-4 py-3">Tautan Publik</th>
                  <th className="px-5 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {filtered.map((tpl) => (
                  <tr key={tpl.id} className="transition hover:bg-zinc-50/70">
                    <td className="whitespace-nowrap px-5 py-3.5 text-zinc-500">
                      {formatDocumentDate(tpl.created_at, 'DD MMM YYYY')}
                    </td>

                    <td className="px-4 py-3.5">
                      <Link
                        href={`/documents/${tpl.id}`}
                        className="font-medium text-zinc-900 hover:underline"
                      >
                        {tpl.title}
                      </Link>
                      <div className="mt-0.5 text-[11px] text-zinc-400">
                        {tpl._count.fields} kolom ditempatkan
                      </div>
                    </td>

                    <td className="px-4 py-3.5">
                      <div className="flex flex-wrap gap-1">
                        {tpl.recipients.map((r) => (
                          <span
                            key={r.id}
                            className="rounded-md bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-700"
                          >
                            {r.name} ({ROLE_LABELS[r.role]})
                          </span>
                        ))}
                      </div>
                    </td>

                    <td className="whitespace-nowrap px-4 py-3.5">
                      {tpl.direct_link_enabled && tpl.direct_signing_url ? (
                        <button
                          type="button"
                          onClick={() => handleCopy(tpl.id, tpl.direct_signing_url!)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
                        >
                          {copiedId === tpl.id ? (
                            <>
                              <Check className="h-3 w-3" /> Tersalin
                            </>
                          ) : (
                            <>
                              <Globe className="h-3 w-3" /> Salin Tautan Publik
                            </>
                          )}
                        </button>
                      ) : (
                        <span className="text-zinc-400">Nonaktif</span>
                      )}
                    </td>

                    <td className="whitespace-nowrap px-5 py-3.5">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openUseModal(tpl)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800"
                        >
                          <span>Gunakan</span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>

                        <Link
                          href={`/documents/${tpl.id}`}
                          className="rounded-lg border border-zinc-200 bg-white p-1.5 text-zinc-600 hover:bg-zinc-50"
                          title="Edit template"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Link>

                        <button
                          type="button"
                          onClick={() => handleDeleteTemplate(tpl)}
                          className="rounded-lg border border-zinc-200 bg-white p-1.5 text-zinc-500 hover:bg-red-50 hover:text-red-600"
                          title="Hapus template"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Template Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-zinc-900">Buat Template Baru</h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateTemplate} className="mt-4 space-y-4">
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-zinc-200 bg-zinc-50/70 px-4 py-7 text-center transition hover:border-zinc-400">
                <Upload className="h-6 w-6 text-zinc-400" />
                <span className="mt-2 text-xs font-medium text-zinc-800">
                  {file ? file.name : 'Pilih berkas PDF untuk template'}
                </span>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                />
              </label>

              <div>
                <label className="block text-xs font-medium text-zinc-700">
                  Judul Template
                </label>
                <input
                  type="text"
                  value={titleInput}
                  onChange={(e) => setTitleInput(e.target.value)}
                  placeholder="Contoh: NDA Standar Mitra"
                  className="mt-1 w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="rounded-lg border border-zinc-200 px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={!file || uploading}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
                >
                  {uploading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Buka Editor Template</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Use Template Modal */}
      {activeTemplate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-zinc-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-zinc-900">Gunakan Template</h2>
                <p className="text-xs text-zinc-500">
                  Isi penerima nyata untuk membuat dokumen baru dari &ldquo;{activeTemplate.title}&rdquo;.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTemplate(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleUseTemplateSubmit} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-700">
                  Judul Dokumen Baru
                </label>
                <input
                  type="text"
                  required
                  value={useDocTitle}
                  onChange={(e) => setUseDocTitle(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                />
              </div>

              <div className="space-y-3">
                <div className="text-xs font-medium text-zinc-700">Pemetaan Penerima</div>
                {activeTemplate.recipients.map((rec) => (
                  <div
                    key={rec.id}
                    className="rounded-xl border border-zinc-200 bg-zinc-50/60 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between text-[11px] font-medium text-zinc-600">
                      <span>Peran: {rec.name}</span>
                      <span>{ROLE_LABELS[rec.role]}</span>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        type="text"
                        required
                        placeholder="Nama Lengkap"
                        value={mappings[rec.id]?.name ?? ''}
                        onChange={(e) =>
                          setMappings((prev) => ({
                            ...prev,
                            [rec.id]: {
                              name: e.target.value,
                              email: prev[rec.id]?.email ?? '',
                            },
                          }))
                        }
                        className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                      />
                      <input
                        type="email"
                        required
                        placeholder="email@tujuan.com"
                        value={mappings[rec.id]?.email ?? ''}
                        onChange={(e) =>
                          setMappings((prev) => ({
                            ...prev,
                            [rec.id]: {
                              name: prev[rec.id]?.name ?? '',
                              email: e.target.value,
                            },
                          }))
                        }
                        className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 outline-none focus:border-zinc-900"
                      />
                    </div>
                  </div>
                ))}
              </div>

              <label className="flex items-center gap-2 rounded-xl border border-zinc-100 bg-zinc-50/70 px-3 py-2.5 text-xs text-zinc-700">
                <input
                  type="checkbox"
                  checked={sendImmediately}
                  onChange={(e) => setSendImmediately(e.target.checked)}
                  className="h-4 w-4 rounded border-zinc-300 accent-zinc-900"
                />
                <span>Langsung kirim undangan email ke penerima</span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setActiveTemplate(null)}
                  className="rounded-lg border border-zinc-200 px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={spawning}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
                >
                  {spawning ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : sendImmediately ? (
                    <Send className="h-3.5 w-3.5 text-[#A2E771]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span>{sendImmediately ? 'Buat & Kirim' : 'Buat sebagai Draf'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default function TemplatesPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-64 items-center justify-center text-xs text-zinc-500">
          Memuat template...
        </div>
      }
    >
      <TemplatesContent />
    </Suspense>
  );
}
