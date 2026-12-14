'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, ZoomIn, ZoomOut } from 'lucide-react';

export interface PdfViewerProps {
  pdfUrl: string;
  onPageCountChange?: (numPages: number) => void;
  onPageClick?: (pageNumber: number, posXPercent: number, posYPercent: number) => void;
  renderPageOverlay?: (
    pageNumber: number,
    dimensions: { width: number; height: number }
  ) => React.ReactNode;
}

interface RenderedPageMeta {
  pageNumber: number;
  baseWidth: number;
  baseHeight: number;
}

export function PdfViewer({
  pdfUrl,
  onPageCountChange,
  onPageClick,
  renderPageOverlay,
}: PdfViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pdfDocRef = useRef<unknown>(null);
  const canvasRefs = useRef<Map<number, HTMLCanvasElement>>(new Map());

  const [pagesMeta, setPagesMeta] = useState<RenderedPageMeta[]>([]);
  const [containerWidth, setContainerWidth] = useState<number>(760);
  const [zoom, setZoom] = useState<number>(1);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        const nextWidth = Math.max(300, Math.min(920, entry.contentRect.width - 24));
        setContainerWidth(nextWidth);
      }
    });

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadPdf() {
      setLoading(true);
      setError(null);
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

        const loadingTask = pdfjs.getDocument({
          url: pdfUrl,
          withCredentials: true,
        });
        const pdf = await loadingTask.promise;
        if (cancelled) return;

        pdfDocRef.current = pdf;
        onPageCountChange?.(pdf.numPages);

        const metas: RenderedPageMeta[] = [];
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const viewport = page.getViewport({ scale: 1 });
          metas.push({
            pageNumber: i,
            baseWidth: viewport.width,
            baseHeight: viewport.height,
          });
        }

        if (!cancelled) {
          setPagesMeta(metas);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? `Gagal memuat dokumen: ${err.message}`
              : 'Gagal memuat dokumen PDF.'
          );
          setLoading(false);
        }
      }
    }

    loadPdf();
    return () => {
      cancelled = true;
    };
  }, [pdfUrl, onPageCountChange]);

  useEffect(() => {
    let cancelled = false;
    const renderTasks: Array<{ cancel?: () => void }> = [];

    async function renderPages() {
      const pdf = pdfDocRef.current as {
        getPage: (pageNumber: number) => Promise<{
          getViewport: (opts: { scale: number }) => { width: number; height: number };
          render: (opts: {
            canvasContext: CanvasRenderingContext2D;
            viewport: unknown;
            transform?: number[];
          }) => { promise: Promise<void>; cancel?: () => void };
        }>;
      } | null;

      if (!pdf || pagesMeta.length === 0) return;

      const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;

      for (const meta of pagesMeta) {
        if (cancelled) break;
        const canvas = canvasRefs.current.get(meta.pageNumber);
        if (!canvas) continue;

        const page = await pdf.getPage(meta.pageNumber);
        if (cancelled) break;

        const displayWidth = containerWidth * zoom;
        const cssScale = displayWidth / meta.baseWidth;
        const viewport = page.getViewport({ scale: cssScale });

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) continue;

        const task = page.render({
          canvasContext: ctx,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        renderTasks.push(task);

        try {
          await task.promise;
        } catch {
          // ignore cancelled render on rapid resize
        }
      }
    }

    renderPages();
    return () => {
      cancelled = true;
      for (const task of renderTasks) {
        task.cancel?.();
      }
    };
  }, [pagesMeta, containerWidth, zoom]);

  return (
    <div ref={containerRef} className="flex w-full flex-col items-center">
      {/* Minimalist Zoom Bar */}
      <div className="sticky top-16 z-20 mb-4 flex items-center gap-2.5 rounded-full border border-zinc-200/90 bg-white/95 px-3.5 py-1 shadow-xs backdrop-blur">
        <span className="text-[11px] font-medium text-zinc-500">
          {pagesMeta.length > 0 ? `${pagesMeta.length} halaman` : 'Memuat...'}
        </span>
        <div className="h-3 w-px bg-zinc-200" />
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.65, Number((z - 0.15).toFixed(2))))}
          className="rounded p-1 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900"
          title="Perkecil"
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>
        <span className="min-w-[2.8rem] text-center text-[11px] font-medium text-zinc-700">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(1.75, Number((z + 0.15).toFixed(2))))}
          className="rounded p-1 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900"
          title="Perbesar"
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
      </div>

      {loading && (
        <div className="flex h-96 w-full items-center justify-center rounded-xl border border-zinc-200 bg-white">
          <div className="flex items-center gap-2 text-xs text-zinc-500">
            <Loader2 className="h-4 w-4 animate-spin text-zinc-400" />
            <span>Memuat dokumen...</span>
          </div>
        </div>
      )}

      {error && (
        <div className="flex w-full items-center gap-2.5 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!loading && !error && (
        <div className="flex w-full flex-col items-center gap-6 overflow-x-auto pb-8">
          {pagesMeta.map((meta) => {
            const displayWidth = containerWidth * zoom;
            const displayHeight = (displayWidth / meta.baseWidth) * meta.baseHeight;

            return (
              <div key={meta.pageNumber} className="flex flex-col items-center">
                <div
                  className={`relative select-none overflow-visible rounded-lg border border-zinc-200/90 bg-white shadow-sm ${
                    onPageClick ? 'cursor-crosshair' : ''
                  }`}
                  style={{
                    width: `${displayWidth}px`,
                    height: `${displayHeight}px`,
                  }}
                  onClick={(e) => {
                    if (!onPageClick) return;
                    if (
                      e.target !== e.currentTarget &&
                      !(e.target instanceof HTMLCanvasElement)
                    ) {
                      return;
                    }
                    const rect = e.currentTarget.getBoundingClientRect();
                    const posXPercent = ((e.clientX - rect.left) / rect.width) * 100;
                    const posYPercent = ((e.clientY - rect.top) / rect.height) * 100;
                    onPageClick(meta.pageNumber, posXPercent, posYPercent);
                  }}
                >
                  <canvas
                    ref={(el) => {
                      if (el) {
                        canvasRefs.current.set(meta.pageNumber, el);
                      } else {
                        canvasRefs.current.delete(meta.pageNumber);
                      }
                    }}
                    className="block rounded-lg"
                  />
                  {renderPageOverlay && (
                    <div className="pointer-events-none absolute inset-0">
                      {renderPageOverlay(meta.pageNumber, {
                        width: displayWidth,
                        height: displayHeight,
                      })}
                    </div>
                  )}
                </div>
                <span className="mt-1.5 text-[11px] text-zinc-400">
                  Halaman {meta.pageNumber} dari {pagesMeta.length}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
