export interface NormalizedFieldBox {
  /** Posisi horizontal kiri atas dalam persentase halaman (0..100) */
  pos_x: number;
  /** Posisi vertikal kiri atas dalam persentase halaman (0..100) */
  pos_y: number;
  /** Lebar kotak dalam persentase lebar halaman (0.5..100) */
  width: number;
  /** Tinggi kotak dalam persentase tinggi halaman (0.5..100) */
  height: number;
}

export interface PdfPointBox {
  /** Koordinat X dari tepi kiri dalam satuan PDF point */
  x: number;
  /** Koordinat Y dari tepi bawah (bottom-left origin pdf-lib) dalam satuan PDF point */
  y: number;
  /** Lebar kotak dalam satuan PDF point */
  width: number;
  /** Tinggi kotak dalam satuan PDF point */
  height: number;
}

export function clampNormalizedBox(box: NormalizedFieldBox): NormalizedFieldBox {
  const width = Math.min(100, Math.max(1, Number(box.width)));
  const height = Math.min(100, Math.max(1, Number(box.height)));
  const pos_x = Math.min(100 - width, Math.max(0, Number(box.pos_x)));
  const pos_y = Math.min(100 - height, Math.max(0, Number(box.pos_y)));

  return {
    pos_x: roundCoord(pos_x),
    pos_y: roundCoord(pos_y),
    width: roundCoord(width),
    height: roundCoord(height),
  };
}

export function isValidNormalizedBox(box: NormalizedFieldBox): boolean {
  const values = [box.pos_x, box.pos_y, box.width, box.height];
  if (values.some((v) => !Number.isFinite(v))) return false;
  if (box.width <= 0 || box.width > 100) return false;
  if (box.height <= 0 || box.height > 100) return false;
  if (box.pos_x < 0 || box.pos_x + box.width > 100.0001) return false;
  if (box.pos_y < 0 || box.pos_y + box.height > 100.0001) return false;
  return true;
}

/**
 * Mengubah koordinat persentase top-left HTML5 Canvas (0..100)
 * menjadi koordinat PDF points bottom-left untuk pdf-lib.
 */
export function percentageToPdfPoints(
  box: NormalizedFieldBox,
  pageWidthPt: number,
  pageHeightPt: number
): PdfPointBox {
  if (pageWidthPt <= 0 || pageHeightPt <= 0) {
    throw new Error('Ukuran halaman PDF harus lebih besar dari 0.');
  }

  const normalized = clampNormalizedBox(box);
  const width = (normalized.width / 100) * pageWidthPt;
  const height = (normalized.height / 100) * pageHeightPt;
  const x = (normalized.pos_x / 100) * pageWidthPt;
  const topOffset = (normalized.pos_y / 100) * pageHeightPt;
  const y = pageHeightPt - topOffset - height;

  return { x, y, width, height };
}

/**
 * Mengubah piksel layar di atas kanvas PDF menjadi persentase normalisasi (0..100).
 */
export function pixelsToPercentage(
  rectPx: { left: number; top: number; width: number; height: number },
  canvasPx: { width: number; height: number }
): NormalizedFieldBox {
  if (canvasPx.width <= 0 || canvasPx.height <= 0) {
    throw new Error('Ukuran kanvas harus lebih besar dari 0.');
  }

  return clampNormalizedBox({
    pos_x: (rectPx.left / canvasPx.width) * 100,
    pos_y: (rectPx.top / canvasPx.height) * 100,
    width: (rectPx.width / canvasPx.width) * 100,
    height: (rectPx.height / canvasPx.height) * 100,
  });
}

function roundCoord(val: number): number {
  return Math.round(val * 10000) / 10000;
}
