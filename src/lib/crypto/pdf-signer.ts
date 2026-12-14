import { PDFDocument, PDFFont, PDFPage, rgb, StandardFonts } from 'pdf-lib';
import { pdflibAddPlaceholder } from '@signpdf/placeholder-pdf-lib';
import { P12Signer } from '@signpdf/signer-p12';
import signpdf from '@signpdf/signpdf';
import { SUBFILTER_ADOBE_PKCS7_DETACHED } from '@signpdf/utils';
import { percentageToPdfPoints } from '../coordinates';
import { describeAuditAction, FieldKind, FieldMetaOptions, parseUserAgentSummary, ROLE_LABELS } from '../format';
import { sha256Hex } from './audit-chain';
import { inspectP12Certificate, loadSigningP12, type P12CertificateMetadata } from './cert-generator';

export interface SignableFieldInput {
  id: string;
  type: FieldKind;
  page_number: number;
  pos_x: number;
  pos_y: number;
  width: number;
  height: number;
  value: string | null;
  field_meta?: FieldMetaOptions | null;
  recipient_name: string;
  recipient_email: string;
}

export interface RecipientSummaryInput {
  name: string;
  email: string;
  role: string;
  signing_order: number;
  status: string;
  signed_at: Date | null;
}

export interface AuditLogInput {
  actor_email: string;
  action: string;
  ip_address: string;
  user_agent?: string;
  details?: Record<string, unknown> | null;
  prev_hash: string;
  current_hash: string;
  created_at: Date;
}

export interface SealDocumentInput {
  originalPdfBuffer: Buffer;
  documentId: string;
  documentTitle: string;
  ownerEmail: string;
  initialHash: string;
  completedAt: Date;
  fields: SignableFieldInput[];
  recipients: RecipientSummaryInput[];
  auditLogs: AuditLogInput[];
  customP12?: {
    p12Buffer: Buffer;
    password: string;
  };
}

export interface SealDocumentResult {
  signedPdfBuffer: Buffer;
  finalHash: string;
  pageCount: number;
  certificate: P12CertificateMetadata;
}

/**
 * Menjaga teks tetap berada dalam karakter WinAnsi (Latin-1) agar StandardFonts pdf-lib tidak gagal encode.
 */
export function sanitizeWinAnsi(input: string): string {
  return input
    .replace(/→/g, '->')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—•]/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
}

function decodeImageDataUrl(value: string): Buffer | null {
  const trimmed = value.trim();
  const match = trimmed.match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/i);
  if (match) {
    return Buffer.from(match[2], 'base64');
  }
  return null;
}

function isJpegDataUrl(value: string): boolean {
  return /^data:image\/(jpeg|jpg);base64,/i.test(value.trim());
}

export async function embedFieldsAppendCertificateAndSignPdf(
  input: SealDocumentInput
): Promise<SealDocumentResult> {
  const { p12Buffer, password, metadata: certMeta } = input.customP12
    ? {
        p12Buffer: input.customP12.p12Buffer,
        password: input.customP12.password,
        metadata: inspectP12Certificate(input.customP12.p12Buffer, input.customP12.password),
      }
    : loadSigningP12();

  const pdfDoc = await PDFDocument.load(input.originalPdfBuffer, {
    updateMetadata: false,
  });

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);

  const pages = pdfDoc.getPages();

  // 1. Tanam seluruh nilai field ke halaman PDF masing-masing
  for (const field of input.fields) {
    const pageIndex = field.page_number - 1;
    if (pageIndex < 0 || pageIndex >= pages.length) {
      throw new Error(
        `Nomor halaman field tidak valid (${field.page_number}); dokumen memiliki ${pages.length} halaman.`
      );
    }

    const page = pages[pageIndex];
    const { width: pageWidth, height: pageHeight } = page.getSize();
    const box = percentageToPdfPoints(
      {
        pos_x: field.pos_x,
        pos_y: field.pos_y,
        width: field.width,
        height: field.height,
      },
      pageWidth,
      pageHeight
    );

    if (field.type === 'CHECKBOX') {
      drawCheckboxField(page, field.value, box);
      continue;
    }

    if (!field.value) continue;

    if (field.type === 'SIGNATURE' || field.type === 'INITIAL') {
      const imageBytes = decodeImageDataUrl(field.value);
      if (imageBytes) {
        const embeddedImage = isJpegDataUrl(field.value)
          ? await pdfDoc.embedJpg(imageBytes)
          : await pdfDoc.embedPng(imageBytes);

        const pad = 2;
        const availW = Math.max(8, box.width - pad * 2);
        const availH = Math.max(8, box.height - pad * 2);
        const scale = Math.min(
          availW / embeddedImage.width,
          availH / embeddedImage.height
        );
        const drawWidth = embeddedImage.width * scale;
        const drawHeight = embeddedImage.height * scale;
        const offsetX = box.x + (box.width - drawWidth) / 2;
        const offsetY = box.y + (box.height - drawHeight) / 2;

        page.drawImage(embeddedImage, {
          x: offsetX,
          y: offsetY,
          width: drawWidth,
          height: drawHeight,
        });
      } else {
        drawTextFieldValue(page, field.value, box, fontBold, rgb(0.08, 0.1, 0.14), field.field_meta);
      }
    } else {
      drawTextFieldValue(page, field.value, box, fontRegular, rgb(0.09, 0.11, 0.15), field.field_meta);
    }
  }

  // 2. Tambahkan halaman lampiran Sertifikat Penyelesaian yang bersih & minimalis
  appendSigningCertificatePages(pdfDoc, {
    input,
    fontRegular,
    fontBold,
    fontMono,
  });

  // 3. Segel dokumen PDF
  pdflibAddPlaceholder({
    pdfDoc,
    reason: sanitizeWinAnsi(
      process.env.SIGNING_CERT_REASON || 'Dokumen ditandatangani melalui SignFlow'
    ),
    contactInfo: sanitizeWinAnsi(process.env.SIGNING_CERT_CONTACT || input.ownerEmail),
    name: sanitizeWinAnsi(certMeta.subjectCn),
    location: sanitizeWinAnsi(process.env.SIGNING_CERT_LOCATION || 'Indonesia'),
    signatureLength: 16384,
    subFilter: SUBFILTER_ADOBE_PKCS7_DETACHED,
  });

  const pdfWithPlaceholderBytes = await pdfDoc.save({ useObjectStreams: false });
  const signer = new P12Signer(p12Buffer, { passphrase: password });
  const signedPdfBuffer = await signpdf.sign(Buffer.from(pdfWithPlaceholderBytes), signer);
  const finalHash = sha256Hex(signedPdfBuffer);

  return {
    signedPdfBuffer,
    finalHash,
    pageCount: pdfDoc.getPageCount(),
    certificate: certMeta,
  };
}

function drawCheckboxField(
  page: PDFPage,
  rawValue: string | null,
  box: { x: number; y: number; width: number; height: number }
) {
  const checked =
    rawValue === 'true' || rawValue === '1' || rawValue?.toLowerCase() === 'checked';
  const size = Math.max(8, Math.min(box.width, box.height, 16));
  const cx = box.x + (box.width - size) / 2;
  const cy = box.y + (box.height - size) / 2;

  page.drawRectangle({
    x: cx,
    y: cy,
    width: size,
    height: size,
    borderColor: checked ? rgb(0.09, 0.11, 0.15) : rgb(0.55, 0.58, 0.63),
    borderWidth: 1.1,
    color: checked ? rgb(0.95, 0.97, 0.96) : rgb(1, 1, 1),
  });

  if (checked) {
    page.drawLine({
      start: { x: cx + size * 0.22, y: cy + size * 0.52 },
      end: { x: cx + size * 0.43, y: cy + size * 0.26 },
      thickness: 1.6,
      color: rgb(0.06, 0.09, 0.12),
    });
    page.drawLine({
      start: { x: cx + size * 0.43, y: cy + size * 0.26 },
      end: { x: cx + size * 0.8, y: cy + size * 0.76 },
      thickness: 1.6,
      color: rgb(0.06, 0.09, 0.12),
    });
  }
}

function drawTextFieldValue(
  page: PDFPage,
  rawText: string,
  box: { x: number; y: number; width: number; height: number },
  font: PDFFont,
  color: ReturnType<typeof rgb>,
  meta?: FieldMetaOptions | null
) {
  const safeText = sanitizeWinAnsi(rawText);
  const preferredSize = meta?.fontSize
    ? Math.max(7, Math.min(24, meta.fontSize))
    : Math.max(8, Math.min(12.5, box.height * 0.48));
  const fitted = truncateText(safeText, font, preferredSize, Math.max(10, box.width - 6));
  const textWidth = font.widthOfTextAtSize(fitted, preferredSize);
  const textY = box.y + Math.max(2, (box.height - preferredSize) / 2);

  let textX = box.x + 3;
  if (meta?.textAlign === 'center') {
    textX = box.x + Math.max(2, (box.width - textWidth) / 2);
  } else if (meta?.textAlign === 'right') {
    textX = box.x + Math.max(2, box.width - textWidth - 3);
  }

  page.drawText(fitted, {
    x: textX,
    y: textY,
    size: preferredSize,
    font,
    color,
  });
}

function truncateText(text: string, font: PDFFont, size: number, maxWidth: number): string {
  const safe = sanitizeWinAnsi(text);
  if (font.widthOfTextAtSize(safe, size) <= maxWidth) return safe;
  let result = safe;
  while (result.length > 1 && font.widthOfTextAtSize(`${result}...`, size) > maxWidth) {
    result = result.slice(0, -1);
  }
  return `${result}...`;
}

function formatCleanUtc(d: Date): string {
  return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function appendSigningCertificatePages(
  pdfDoc: PDFDocument,
  ctx: {
    input: SealDocumentInput;
    fontRegular: PDFFont;
    fontBold: PDFFont;
    fontMono: PDFFont;
  }
) {
  const PAGE_W = 595.28; // A4 Portrait
  const PAGE_H = 841.89;
  const MARGIN = 40;
  const CONTENT_W = PAGE_W - MARGIN * 2;

  let page = pdfDoc.addPage([PAGE_W, PAGE_H]);
  let cursorY = PAGE_H - MARGIN;

  const drawHeader = (continued = false) => {
    page.drawText(
      sanitizeWinAnsi(continued ? 'SERTIFIKAT PENYELESAIAN (LANJUTAN)' : 'SERTIFIKAT PENYELESAIAN'),
      {
        x: MARGIN,
        y: cursorY - 14,
        size: 14,
        font: ctx.fontBold,
        color: rgb(0.07, 0.09, 0.12),
      }
    );
    page.drawText(
      sanitizeWinAnsi('SignFlow - Bukti Penyelesaian & Riwayat Aktivitas Dokumen'),
      {
        x: MARGIN,
        y: cursorY - 28,
        size: 8.5,
        font: ctx.fontRegular,
        color: rgb(0.42, 0.45, 0.5),
      }
    );
    page.drawLine({
      start: { x: MARGIN, y: cursorY - 38 },
      end: { x: MARGIN + CONTENT_W, y: cursorY - 38 },
      thickness: 0.8,
      color: rgb(0.86, 0.88, 0.9),
    });
    cursorY -= 54;
  };

  drawHeader(false);

  // Kartu Ringkasan Dokumen (Minimalis & Bersih)
  const summaryRows: Array<[string, string]> = [
    ['Judul Dokumen', ctx.input.documentTitle],
    ['ID Dokumen', ctx.input.documentId],
    ['Pemilik Dokumen', ctx.input.ownerEmail],
    ['Status', 'Selesai'],
    ['Diselesaikan Pada', formatCleanUtc(ctx.input.completedAt)],
  ];

  const cardH = summaryRows.length * 16 + 14;
  page.drawRectangle({
    x: MARGIN,
    y: cursorY - cardH,
    width: CONTENT_W,
    height: cardH,
    color: rgb(0.98, 0.985, 0.99),
    borderColor: rgb(0.88, 0.9, 0.92),
    borderWidth: 0.7,
  });

  cursorY -= 16;
  for (const [label, value] of summaryRows) {
    page.drawText(sanitizeWinAnsi(label), {
      x: MARGIN + 12,
      y: cursorY,
      size: 8,
      font: ctx.fontBold,
      color: rgb(0.32, 0.36, 0.41),
    });
    const useMono = label === 'ID Dokumen';
    page.drawText(
      truncateText(value, useMono ? ctx.fontMono : ctx.fontRegular, 8, CONTENT_W - 145),
      {
        x: MARGIN + 130,
        y: cursorY,
        size: 8,
        font: useMono ? ctx.fontMono : ctx.fontRegular,
        color: rgb(0.08, 0.1, 0.14),
      }
    );
    cursorY -= 16;
  }

  cursorY -= 18;

  // Daftar Pihak Penerima / Penandatangan
  page.drawText('PIHAK PENERIMA', {
    x: MARGIN,
    y: cursorY,
    size: 9,
    font: ctx.fontBold,
    color: rgb(0.09, 0.11, 0.15),
  });
  cursorY -= 14;

  page.drawRectangle({
    x: MARGIN,
    y: cursorY - 14,
    width: CONTENT_W,
    height: 16,
    color: rgb(0.94, 0.95, 0.96),
  });
  page.drawText('#', { x: MARGIN + 6, y: cursorY - 10, size: 7.5, font: ctx.fontBold });
  page.drawText('Nama', { x: MARGIN + 24, y: cursorY - 10, size: 7.5, font: ctx.fontBold });
  page.drawText('Email', { x: MARGIN + 160, y: cursorY - 10, size: 7.5, font: ctx.fontBold });
  page.drawText('Peran', { x: MARGIN + 315, y: cursorY - 10, size: 7.5, font: ctx.fontBold });
  page.drawText('Waktu Selesai', { x: MARGIN + 395, y: cursorY - 10, size: 7.5, font: ctx.fontBold });
  cursorY -= 16;

  for (const recipient of ctx.input.recipients) {
    if (cursorY < MARGIN + 80) {
      page = pdfDoc.addPage([PAGE_W, PAGE_H]);
      cursorY = PAGE_H - MARGIN;
      drawHeader(true);
    }

    page.drawLine({
      start: { x: MARGIN, y: cursorY - 13 },
      end: { x: MARGIN + CONTENT_W, y: cursorY - 13 },
      thickness: 0.4,
      color: rgb(0.9, 0.91, 0.93),
    });

    page.drawText(String(recipient.signing_order), {
      x: MARGIN + 6,
      y: cursorY - 10,
      size: 7.5,
      font: ctx.fontRegular,
      color: rgb(0.35, 0.39, 0.44),
    });
    page.drawText(truncateText(recipient.name, ctx.fontBold, 7.5, 130), {
      x: MARGIN + 24,
      y: cursorY - 10,
      size: 7.5,
      font: ctx.fontBold,
      color: rgb(0.09, 0.11, 0.15),
    });
    page.drawText(truncateText(recipient.email, ctx.fontRegular, 7.5, 148), {
      x: MARGIN + 160,
      y: cursorY - 10,
      size: 7.5,
      font: ctx.fontRegular,
      color: rgb(0.25, 0.29, 0.34),
    });
    const roleLabel = ROLE_LABELS[recipient.role] || recipient.role;
    page.drawText(truncateText(roleLabel, ctx.fontRegular, 7.5, 75), {
      x: MARGIN + 315,
      y: cursorY - 10,
      size: 7.5,
      font: ctx.fontRegular,
      color: rgb(0.15, 0.38, 0.24),
    });
    page.drawText(recipient.signed_at ? formatCleanUtc(recipient.signed_at) : '-', {
      x: MARGIN + 395,
      y: cursorY - 10,
      size: 7.2,
      font: ctx.fontRegular,
      color: rgb(0.25, 0.29, 0.34),
    });

    cursorY -= 16;
  }

  cursorY -= 18;

  // Riwayat Aktivitas Dokumen (Tanpa tampilan hash teknis)
  if (cursorY < MARGIN + 90) {
    page = pdfDoc.addPage([PAGE_W, PAGE_H]);
    cursorY = PAGE_H - MARGIN;
    drawHeader(true);
  }

  page.drawText('RIWAYAT AKTIVITAS', {
    x: MARGIN,
    y: cursorY,
    size: 9,
    font: ctx.fontBold,
    color: rgb(0.09, 0.11, 0.15),
  });
  cursorY -= 14;

  const drawActivityHeader = () => {
    page.drawRectangle({
      x: MARGIN,
      y: cursorY - 14,
      width: CONTENT_W,
      height: 16,
      color: rgb(0.94, 0.95, 0.96),
    });
    page.drawText('Waktu', { x: MARGIN + 6, y: cursorY - 10, size: 7.5, font: ctx.fontBold });
    page.drawText('Aktivitas', { x: MARGIN + 125, y: cursorY - 10, size: 7.5, font: ctx.fontBold });
    page.drawText('Pengguna', { x: MARGIN + 310, y: cursorY - 10, size: 7.5, font: ctx.fontBold });
    page.drawText('IP / Perangkat', { x: MARGIN + 425, y: cursorY - 10, size: 7.5, font: ctx.fontBold });
    cursorY -= 16;
  };

  drawActivityHeader();

  for (const log of ctx.input.auditLogs) {
    if (cursorY < MARGIN + 42) {
      page = pdfDoc.addPage([PAGE_W, PAGE_H]);
      cursorY = PAGE_H - MARGIN;
      drawHeader(true);
      drawActivityHeader();
    }

    page.drawLine({
      start: { x: MARGIN, y: cursorY - 13 },
      end: { x: MARGIN + CONTENT_W, y: cursorY - 13 },
      thickness: 0.35,
      color: rgb(0.9, 0.91, 0.93),
    });

    const described = describeAuditAction(log.action, log.actor_email, log.details);
    const deviceInfo = log.user_agent
      ? `${log.ip_address} (${parseUserAgentSummary(log.user_agent)})`
      : log.ip_address;

    page.drawText(formatCleanUtc(log.created_at), {
      x: MARGIN + 6,
      y: cursorY - 10,
      size: 7,
      font: ctx.fontRegular,
      color: rgb(0.32, 0.36, 0.41),
    });
    page.drawText(truncateText(described.label, ctx.fontRegular, 7.2, 178), {
      x: MARGIN + 125,
      y: cursorY - 10,
      size: 7.2,
      font: ctx.fontRegular,
      color: rgb(0.09, 0.11, 0.15),
    });
    page.drawText(truncateText(log.actor_email, ctx.fontRegular, 7, 110), {
      x: MARGIN + 310,
      y: cursorY - 10,
      size: 7,
      font: ctx.fontRegular,
      color: rgb(0.25, 0.29, 0.34),
    });
    page.drawText(truncateText(deviceInfo, ctx.fontRegular, 6.8, 86), {
      x: MARGIN + 425,
      y: cursorY - 10,
      size: 6.8,
      font: ctx.fontRegular,
      color: rgb(0.38, 0.42, 0.46),
    });

    cursorY -= 15;
  }

  page.drawText(
    sanitizeWinAnsi('Sertifikat penyelesaian ini diterbitkan secara otomatis oleh SignFlow.'),
    {
      x: MARGIN,
      y: MARGIN - 12,
      size: 7.2,
      font: ctx.fontRegular,
      color: rgb(0.45, 0.49, 0.54),
    }
  );
}
