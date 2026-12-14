'use client';

import React, { useEffect, useRef, useState } from 'react';
import SignaturePad from 'signature_pad';
import { BookmarkCheck, Eraser, PenTool, Type, Upload, X } from 'lucide-react';

export interface SignaturePadModalProps {
  open: boolean;
  fieldType: 'SIGNATURE' | 'INITIAL';
  signerName: string;
  savedDataUrl?: string | null;
  onClose: () => void;
  onApply: (pngDataUrl: string) => void;
}

export function SignaturePadModal({
  open,
  fieldType,
  signerName,
  savedDataUrl,
  onClose,
  onApply,
}: SignaturePadModalProps) {
  const [tab, setTab] = useState<'draw' | 'type' | 'upload'>('draw');
  const [penColor, setPenColor] = useState<string>('#18181b');
  const [typedText, setTypedText] = useState<string>(signerName);
  const [uploadedDataUrl, setUploadedDataUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const padRef = useRef<SignaturePad | null>(null);

  useEffect(() => {
    setTypedText(
      fieldType === 'INITIAL'
        ? signerName
            .trim()
            .split(/\s+/)
            .map((w) => w[0] || '')
            .join('')
            .toUpperCase() || signerName
        : signerName
    );
  }, [signerName, fieldType]);

  useEffect(() => {
    if (!open || tab !== 'draw') return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const dpr = Math.max(window.devicePixelRatio || 1, 1);
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    const ctx = canvas.getContext('2d');
    ctx?.scale(dpr, dpr);

    const pad = new SignaturePad(canvas, {
      penColor,
      minWidth: 1.1,
      maxWidth: 2.8,
      backgroundColor: 'rgba(255,255,255,0)',
    });
    padRef.current = pad;

    return () => {
      pad.off();
      padRef.current = null;
    };
  }, [open, tab]);

  useEffect(() => {
    if (padRef.current) {
      padRef.current.penColor = penColor;
    }
  }, [penColor]);

  if (!open) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMsg(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/^image\/(png|jpeg|jpg)$/i.test(file.type)) {
      setErrorMsg('Hanya berkas gambar PNG atau JPEG yang didukung.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setErrorMsg('Ukuran gambar maksimal 2 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setUploadedDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const renderTypedToPng = (text: string): string => {
    const offscreen = document.createElement('canvas');
    offscreen.width = 640;
    offscreen.height = 200;
    const ctx = offscreen.getContext('2d')!;
    ctx.clearRect(0, 0, offscreen.width, offscreen.height);
    ctx.fillStyle = penColor;
    ctx.font = '600 76px Caveat, Georgia, "Times New Roman", cursive';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text.trim(), offscreen.width / 2, offscreen.height / 2, 600);
    return offscreen.toDataURL('image/png');
  };

  const handleConfirm = () => {
    setErrorMsg(null);

    if (tab === 'draw') {
      if (!padRef.current || padRef.current.isEmpty()) {
        setErrorMsg('Silakan goreskan tanda tangan pada area kanvas.');
        return;
      }
      onApply(padRef.current.toDataURL('image/png'));
      return;
    }

    if (tab === 'upload') {
      if (!uploadedDataUrl) {
        setErrorMsg('Pilih gambar tanda tangan terlebih dahulu.');
        return;
      }
      onApply(uploadedDataUrl);
      return;
    }

    if (!typedText.trim()) {
      setErrorMsg('Ketik nama atau paraf terlebih dahulu.');
      return;
    }
    onApply(renderTypedToPng(typedText));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-2xl border border-zinc-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-100 px-6 py-4">
          <div>
            <h3 className="text-base font-semibold text-zinc-900">
              {fieldType === 'SIGNATURE' ? 'Tanda Tangan' : 'Paraf'}
            </h3>
            <p className="text-xs text-zinc-500">
              Gambar langsung, ketik nama, atau unggah berkas gambar.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="flex items-center justify-between border-b border-zinc-100 px-6 pt-2.5">
          <div className="flex gap-5">
            {(
              [
                { id: 'draw', label: 'Gambar', icon: PenTool },
                { id: 'type', label: 'Ketik', icon: Type },
                { id: 'upload', label: 'Unggah', icon: Upload },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setTab(item.id);
                    setErrorMsg(null);
                  }}
                  className={`flex items-center gap-1.5 border-b-2 pb-2.5 text-xs font-medium transition ${
                    tab === item.id
                      ? 'border-zinc-900 text-zinc-900'
                      : 'border-transparent text-zinc-400 hover:text-zinc-700'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {savedDataUrl && (
            <button
              type="button"
              onClick={() => onApply(savedDataUrl)}
              className="mb-2 inline-flex items-center gap-1 rounded-lg bg-zinc-100 px-2.5 py-1 text-[11px] font-medium text-zinc-800 hover:bg-zinc-200"
            >
              <BookmarkCheck className="h-3.5 w-3.5 text-emerald-600" />
              <span>Pakai Tersimpan</span>
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-6">
          {(tab === 'draw' || tab === 'type') && (
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xs text-zinc-500">Tinta:</span>
                {[
                  { label: 'Hitam', hex: '#18181b' },
                  { label: 'Biru Tua', hex: '#1d4ed8' },
                ].map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => setPenColor(c.hex)}
                    className={`h-5 w-5 rounded-full border-2 ${
                      penColor === c.hex
                        ? 'border-white ring-2 ring-zinc-900 ring-offset-1'
                        : 'border-zinc-200'
                    }`}
                    style={{ backgroundColor: c.hex }}
                    title={c.label}
                  />
                ))}
              </div>
              {tab === 'draw' && (
                <button
                  type="button"
                  onClick={() => padRef.current?.clear()}
                  className="flex items-center gap-1 text-xs font-medium text-zinc-500 hover:text-zinc-900"
                >
                  <Eraser className="h-3.5 w-3.5" /> Bersihkan
                </button>
              )}
            </div>
          )}

          {tab === 'draw' && (
            <div className="relative rounded-xl border border-zinc-200 bg-zinc-50/70">
              <canvas
                ref={canvasRef}
                className="h-44 w-full touch-none cursor-crosshair rounded-xl"
              />
              <div className="pointer-events-none absolute inset-x-8 bottom-7 border-b border-dashed border-zinc-300" />
            </div>
          )}

          {tab === 'type' && (
            <div className="space-y-3">
              <input
                type="text"
                value={typedText}
                onChange={(e) => setTypedText(e.target.value)}
                maxLength={50}
                placeholder="Ketik nama atau paraf..."
                className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm text-zinc-900 outline-none focus:border-zinc-900"
              />
              <div
                className="font-signature flex h-32 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50/70 px-4 text-4xl"
                style={{ color: penColor }}
              >
                {typedText || 'Pratinjau'}
              </div>
            </div>
          )}

          {tab === 'upload' && (
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-zinc-200 bg-zinc-50/70 p-6 text-center transition hover:border-zinc-400">
              <Upload className="h-5 w-5 text-zinc-400" />
              <span className="mt-2 text-xs font-medium text-zinc-700">
                Pilih berkas gambar PNG atau JPEG
              </span>
              <span className="mt-0.5 text-[11px] text-zinc-400">Maksimal 2 MB</span>
              <input
                type="file"
                accept="image/png,image/jpeg"
                onChange={handleFileChange}
                className="hidden"
              />
              {uploadedDataUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={uploadedDataUrl}
                  alt="Pratinjau tanda tangan"
                  className="mt-3 max-h-24 rounded border border-zinc-200 bg-white p-2 object-contain"
                />
              )}
            </label>
          )}

          {errorMsg && (
            <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-600">
              {errorMsg}
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 rounded-b-2xl border-t border-zinc-100 bg-zinc-50/60 px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className="rounded-lg bg-zinc-900 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-800"
          >
            Gunakan
          </button>
        </div>
      </div>
    </div>
  );
}
