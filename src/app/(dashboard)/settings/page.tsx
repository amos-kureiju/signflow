'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Loader2, PenTool, Stamp, Trash2 } from 'lucide-react';
import { SignaturePadModal } from '@/components/signature-pad-modal';

interface UserProfile {
  id: string;
  name: string;
  email: string;
  saved_signature: string | null;
  saved_initial: string | null;
}

export default function SettingsPage() {
  const router = useRouter();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [nameInput, setNameInput] = useState<string>('');
  const [currentPassword, setCurrentPassword] = useState<string>('');
  const [newPassword, setNewPassword] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);
  const [modalMode, setModalMode] = useState<'SIGNATURE' | 'INITIAL' | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const loadProfile = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/profile');
      const data = await res.json();
      if (res.ok && data.user) {
        setProfile(data.user);
        setNameInput(data.user.name);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);

    try {
      const payload: Record<string, string> = { name: nameInput.trim() };
      if (newPassword.trim()) {
        payload.current_password = currentPassword;
        payload.new_password = newPassword.trim();
      }

      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'err', text: data.error || 'Gagal menyimpan profil.' });
        return;
      }

      setProfile(data.user);
      setCurrentPassword('');
      setNewPassword('');
      setFeedback({ type: 'ok', text: 'Profil berhasil diperbarui.' });
      router.refresh();
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateSavedGraphic = async (
    kind: 'SIGNATURE' | 'INITIAL',
    dataUrl: string | null
  ) => {
    setFeedback(null);
    const res = await fetch('/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        kind === 'SIGNATURE'
          ? { saved_signature: dataUrl }
          : { saved_initial: dataUrl }
      ),
    });
    const data = await res.json();
    if (res.ok && data.user) {
      setProfile(data.user);
      setFeedback({
        type: 'ok',
        text:
          kind === 'SIGNATURE'
            ? 'Tanda tangan tersimpan diperbarui.'
            : 'Paraf tersimpan diperbarui.',
      });
    }
  };

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center text-xs text-zinc-500">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-zinc-400" />
        Memuat pengaturan...
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">Pengaturan</h1>
        <p className="mt-0.5 text-xs text-zinc-500">
          Kelola identitas akun serta tanda tangan default untuk pengisian satu klik.
        </p>
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium ${
            feedback.type === 'ok'
              ? 'border-zinc-200 bg-white text-zinc-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {feedback.type === 'ok' && <Check className="h-3.5 w-3.5 text-emerald-600" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Tanda Tangan & Paraf Tersimpan */}
      <div className="rounded-2xl border border-zinc-200/90 bg-white p-6 shadow-xs">
        <h2 className="text-sm font-semibold text-zinc-900">Tanda Tangan Tersimpan</h2>
        <p className="mt-0.5 text-xs text-zinc-500">
          Otomatis dimuat saat Anda membuka halaman penandatanganan dokumen.
        </p>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {/* Kartu Signature */}
          <div className="rounded-xl border border-zinc-200 bg-zinc-50/50 p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-700">Tanda Tangan Utama</span>
              {profile?.saved_signature && (
                <button
                  type="button"
                  onClick={() => handleUpdateSavedGraphic('SIGNATURE', null)}
                  className="text-zinc-400 hover:text-red-600"
                  title="Hapus tanda tangan tersimpan"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div
              onClick={() => setModalMode('SIGNATURE')}
              className="mt-2 flex h-28 cursor-pointer items-center justify-center rounded-lg border border-dashed border-zinc-300 bg-white p-3 transition hover:border-zinc-900"
            >
              {profile?.saved_signature ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={profile.saved_signature}
                  alt="Tanda tangan tersimpan"
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <div className="flex flex-col items-center text-zinc-400">
                  <PenTool className="h-4 w-4" />
                  <span className="mt-1 text-[11px] font-medium">Klik untuk mengatur</span>
                </div>
              )}
            </div>
          </div>

          {/* Kartu Paraf */}
          <div className="rounded-xl border border-zinc-200 bg-zinc-50/50 p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-700">Paraf (Initial)</span>
              {profile?.saved_initial && (
                <button
                  type="button"
                  onClick={() => handleUpdateSavedGraphic('INITIAL', null)}
                  className="text-zinc-400 hover:text-red-600"
                  title="Hapus paraf tersimpan"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div
              onClick={() => setModalMode('INITIAL')}
              className="mt-2 flex h-28 cursor-pointer items-center justify-center rounded-lg border border-dashed border-zinc-300 bg-white p-3 transition hover:border-zinc-900"
            >
              {profile?.saved_initial ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={profile.saved_initial}
                  alt="Paraf tersimpan"
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <div className="flex flex-col items-center text-zinc-400">
                  <Stamp className="h-4 w-4" />
                  <span className="mt-1 text-[11px] font-medium">Klik untuk mengatur</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Profil & Keamanan */}
      <form
        onSubmit={handleSaveProfile}
        className="rounded-2xl border border-zinc-200/90 bg-white p-6 shadow-xs space-y-4"
      >
        <h2 className="text-sm font-semibold text-zinc-900">Profil Akun</h2>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-zinc-700">Nama Lengkap</label>
            <input
              type="text"
              required
              minLength={2}
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              className="mt-1 w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs text-zinc-900 outline-none focus:border-zinc-900"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-700">Email</label>
            <input
              type="email"
              disabled
              value={profile?.email ?? ''}
              className="mt-1 w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-500"
            />
          </div>
        </div>

        <div className="border-t border-zinc-100 pt-4">
          <div className="text-xs font-semibold text-zinc-900">
            Ubah Kata Sandi <span className="font-normal text-zinc-400">(opsional)</span>
          </div>
          <div className="mt-2.5 grid gap-3 sm:grid-cols-2">
            <input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Kata sandi saat ini"
              className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs text-zinc-900 outline-none focus:border-zinc-900"
            />
            <input
              type="password"
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Kata sandi baru (min. 8 karakter)"
              className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-xs text-zinc-900 outline-none focus:border-zinc-900"
            />
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>Simpan Perubahan</span>
          </button>
        </div>
      </form>

      <SignaturePadModal
        open={modalMode !== null}
        fieldType={modalMode === 'INITIAL' ? 'INITIAL' : 'SIGNATURE'}
        signerName={nameInput || profile?.name || 'Nama'}
        onClose={() => setModalMode(null)}
        onApply={async (dataUrl) => {
          const currentMode = modalMode;
          setModalMode(null);
          if (currentMode) {
            await handleUpdateSavedGraphic(currentMode, dataUrl);
          }
        }}
      />
    </div>
  );
}
