import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import {
  clampNormalizedBox,
  isValidNormalizedBox,
  percentageToPdfPoints,
  pixelsToPercentage,
} from '../src/lib/coordinates';
import {
  computeAuditEntryHash,
  generateSigningToken,
  GENESIS_PREV_HASH,
  sha256Hex,
  verifyAuditChain,
} from '../src/lib/crypto/audit-chain';
import {
  generateSelfSignedP12,
  inspectP12Certificate,
} from '../src/lib/crypto/cert-generator';
import { embedFieldsAppendCertificateAndSignPdf } from '../src/lib/crypto/pdf-signer';
import {
  describeAuditAction,
  formatDocumentDate,
  isDocumentExpired,
  parseUserAgentSummary,
} from '../src/lib/format';

// 1x1 Piksel PNG transparan valid untuk pengujian penempelan gambar tanda tangan
const SAMPLE_SIGNATURE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('Normalized PDF Coordinate Engine (Fase 2)', () => {
  it('converts top-left HTML5 canvas percentages (0..100) to bottom-left pdf-lib points accurately', () => {
    // Halaman A4: 595.28 x 841.89 pt
    const pts = percentageToPdfPoints(
      { pos_x: 10, pos_y: 20, width: 25, height: 10 },
      600,
      800
    );

    expect(pts.x).toBeCloseTo(60, 4);
    expect(pts.width).toBeCloseTo(150, 4);
    expect(pts.height).toBeCloseTo(80, 4);
    // top offset = 20% * 800 = 160; bottom-left y = 800 - 160 - 80 = 560
    expect(pts.y).toBeCloseTo(560, 4);
  });

  it('clamps out-of-range coordinates safely inside 0..100% bounds', () => {
    const clamped = clampNormalizedBox({
      pos_x: 92,
      pos_y: -5,
      width: 20,
      height: 12,
    });
    expect(isValidNormalizedBox(clamped)).toBe(true);
    expect(clamped.pos_x).toBe(80);
    expect(clamped.pos_y).toBe(0);
  });

  it('normalizes screen pixel coordinates across arbitrary viewport widths', () => {
    const mobile = pixelsToPercentage(
      { left: 90, top: 240, width: 90, height: 48 },
      { width: 360, height: 480 }
    );
    const desktop = pixelsToPercentage(
      { left: 225, top: 600, width: 225, height: 120 },
      { width: 900, height: 1200 }
    );
    expect(mobile).toEqual(desktop);
  });
});

describe('SHA-256 Chained Audit Trail & 32-Byte Tokens (Fase 1 & Fase 3)', () => {
  it('generates 32-byte (64 hex chars) unique cryptographic signing tokens', () => {
    const t1 = generateSigningToken();
    const t2 = generateSigningToken();
    expect(t1).toMatch(/^[a-f0-9]{64}$/);
    expect(t2).toMatch(/^[a-f0-9]{64}$/);
    expect(t1).not.toBe(t2);
  });

  it('verifies an intact SHA-256 audit chain and detects tampering at exact index', () => {
    const docId = '11111111-2222-3333-4444-555555555555';
    const t0 = new Date('2026-12-14T01:00:00.000Z');
    const t1 = new Date('2026-12-14T01:05:00.000Z');
    const t2 = new Date('2026-12-14T01:10:00.000Z');

    const h0 = computeAuditEntryHash({
      document_id: docId,
      actor_email: 'owner@signflow.local',
      action: 'DOCUMENT_UPLOADED',
      ip_address: '127.0.0.1',
      user_agent: 'vitest',
      prev_hash: GENESIS_PREV_HASH,
      created_at_iso: t0.toISOString(),
      details: { initial_sha256: 'abc' },
    });

    const h1 = computeAuditEntryHash({
      document_id: docId,
      actor_email: 'signer1@corp.id',
      action: 'RECIPIENT_SIGNED',
      ip_address: '10.0.0.2',
      user_agent: 'vitest',
      prev_hash: h0,
      created_at_iso: t1.toISOString(),
      details: { signing_order: 1 },
    });

    const h2 = computeAuditEntryHash({
      document_id: docId,
      actor_email: 'signer2@corp.id',
      action: 'DOCUMENT_COMPLETED_AND_SEALED',
      ip_address: '10.0.0.3',
      user_agent: 'vitest',
      prev_hash: h1,
      created_at_iso: t2.toISOString(),
      details: { final_sha256: 'def' },
    });

    const chain = [
      {
        id: 'log-0',
        document_id: docId,
        actor_email: 'owner@signflow.local',
        action: 'DOCUMENT_UPLOADED',
        details: { initial_sha256: 'abc' },
        ip_address: '127.0.0.1',
        user_agent: 'vitest',
        prev_hash: GENESIS_PREV_HASH,
        current_hash: h0,
        created_at: t0,
      },
      {
        id: 'log-1',
        document_id: docId,
        actor_email: 'signer1@corp.id',
        action: 'RECIPIENT_SIGNED',
        details: { signing_order: 1 },
        ip_address: '10.0.0.2',
        user_agent: 'vitest',
        prev_hash: h0,
        current_hash: h1,
        created_at: t1,
      },
      {
        id: 'log-2',
        document_id: docId,
        actor_email: 'signer2@corp.id',
        action: 'DOCUMENT_COMPLETED_AND_SEALED',
        details: { final_sha256: 'def' },
        ip_address: '10.0.0.3',
        user_agent: 'vitest',
        prev_hash: h1,
        current_hash: h2,
        created_at: t2,
      },
    ];

    const intactResult = verifyAuditChain(chain);
    expect(intactResult.valid).toBe(true);
    expect(intactResult.totalEntries).toBe(3);
    expect(intactResult.headHash).toBe(h2);

    // Simulasikan manipulasi pada entri tengah (indeks 1)
    const tampered = chain.map((item, index) =>
      index === 1 ? { ...item, actor_email: 'attacker@evil.tld' } : item
    );
    const tamperedResult = verifyAuditChain(tampered);
    expect(tamperedResult.valid).toBe(false);
    expect(tamperedResult.brokenAtIndex).toBe(1);
    expect(tamperedResult.brokenEntryId).toBe('log-1');
  });
});

describe('PKCS#12 (.p12) Cryptographic PDF Sealing & Certificate of Completion (Fase 4)', () => {
  it('embeds signature fields, appends Certificate of Completion page, signs PDF with X.509 .p12, and computes final_hash', async () => {
    // 1. Buat dokumen PDF asli 1 halaman
    const sourceDoc = await PDFDocument.create();
    const page = sourceDoc.addPage([595.28, 841.89]);
    const font = await sourceDoc.embedFont(StandardFonts.Helvetica);
    page.drawText('Perjanjian Pembiayaan Korporasi PT Nusantara Finansial', {
      x: 50,
      y: 780,
      size: 14,
      font,
    });
    const originalPdfBytes = Buffer.from(await sourceDoc.save());
    const initialHash = sha256Hex(originalPdfBytes);

    // 2. Buat bundel sertifikat X.509 PKCS#12 (.p12)
    const p12Password = 'unit-test-p12-secret';
    const bundle = generateSelfSignedP12({
      commonName: 'SignFlow Unit Test Authority',
      password: p12Password,
    });
    const inspected = inspectP12Certificate(bundle.p12Buffer, p12Password);
    expect(inspected.subjectCn).toBe('SignFlow Unit Test Authority');

    // 3. Jalankan mesin Fase 4 (embed fields + Certificate of Completion + @signpdf PKCS#12)
    const completedAt = new Date('2026-12-14T02:00:00.000Z');
    const result = await embedFieldsAppendCertificateAndSignPdf({
      originalPdfBuffer: originalPdfBytes,
      documentId: 'aaaa1111-bbbb-2222-cccc-333333333333',
      documentTitle: 'Perjanjian Pembiayaan Korporasi → Final',
      ownerEmail: 'legal@nusantara.co.id',
      initialHash,
      completedAt,
      customP12: {
        p12Buffer: bundle.p12Buffer,
        password: p12Password,
      },
      fields: [
        {
          id: 'f1111111-0000-0000-0000-000000000001',
          type: 'SIGNATURE',
          page_number: 1,
          pos_x: 12,
          pos_y: 70,
          width: 25,
          height: 8,
          value: SAMPLE_SIGNATURE_PNG_DATA_URL,
          recipient_name: 'Rina Wijaya',
          recipient_email: 'rina@mitra.co.id',
        },
        {
          id: 'f2222222-0000-0000-0000-000000000002',
          type: 'DATE',
          page_number: 1,
          pos_x: 45,
          pos_y: 72,
          width: 18,
          height: 4.5,
          value: '2026-12-14',
          recipient_name: 'Rina Wijaya',
          recipient_email: 'rina@mitra.co.id',
        },
      ],
      recipients: [
        {
          name: 'Rina Wijaya',
          email: 'rina@mitra.co.id',
          role: 'SIGNER',
          signing_order: 1,
          status: 'SIGNED',
          signed_at: completedAt,
        },
      ],
      auditLogs: [
        {
          actor_email: 'legal@nusantara.co.id',
          action: 'DOCUMENT_UPLOADED',
          ip_address: '127.0.0.1',
          prev_hash: GENESIS_PREV_HASH,
          current_hash: 'a'.repeat(64),
          created_at: new Date('2026-12-14T01:50:00.000Z'),
        },
        {
          actor_email: 'rina@mitra.co.id',
          action: 'RECIPIENT_SIGNED',
          ip_address: '10.10.1.5',
          prev_hash: 'a'.repeat(64),
          current_hash: 'b'.repeat(64),
          created_at: completedAt,
        },
      ],
    });

    // 4. Verifikasi hasil penyegelan PDF
    expect(result.pageCount).toBe(2); // 1 halaman asli + 1 halaman Certificate of Completion
    expect(result.finalHash).toMatch(/^[a-f0-9]{64}$/);
    expect(result.finalHash).not.toBe(initialHash);
    expect(sha256Hex(result.signedPdfBuffer)).toBe(result.finalHash);

    // Pastikan struktur signature PKCS#7 Adobe tertanam nyata di dalam byte PDF
    const rawLatin1 = result.signedPdfBuffer.toString('latin1');
    expect(rawLatin1).toContain('/SubFilter /adbe.pkcs7.detached');
    expect(rawLatin1).toContain('/ByteRange');
  });

  it('embeds extended Documenso field types (NAME, EMAIL, CHECKBOX, DROPDOWN) and field_meta options cleanly', async () => {
    const sourceDoc = await PDFDocument.create();
    sourceDoc.addPage([595.28, 841.89]);
    const originalPdfBytes = Buffer.from(await sourceDoc.save());
    const initialHash = sha256Hex(originalPdfBytes);

    const p12Password = 'extended-fields-secret';
    const bundle = generateSelfSignedP12({
      commonName: 'SignFlow Document Service',
      password: p12Password,
    });

    const completedAt = new Date('2026-12-14T04:00:00.000Z');
    const result = await embedFieldsAppendCertificateAndSignPdf({
      originalPdfBuffer: originalPdfBytes,
      documentId: 'bbbb1111-cccc-2222-dddd-444444444444',
      documentTitle: 'Formulir Persetujuan Klien',
      ownerEmail: 'ops@signflow.local',
      initialHash,
      completedAt,
      customP12: {
        p12Buffer: bundle.p12Buffer,
        password: p12Password,
      },
      fields: [
        {
          id: 'f3333333-0000-0000-0000-000000000001',
          type: 'NAME',
          page_number: 1,
          pos_x: 10,
          pos_y: 20,
          width: 30,
          height: 5,
          value: 'Budi Santoso',
          field_meta: { fontSize: 12, textAlign: 'center' },
          recipient_name: 'Budi Santoso',
          recipient_email: 'budi@klien.id',
        },
        {
          id: 'f3333333-0000-0000-0000-000000000002',
          type: 'EMAIL',
          page_number: 1,
          pos_x: 10,
          pos_y: 28,
          width: 35,
          height: 5,
          value: 'budi@klien.id',
          field_meta: { fontSize: 10, textAlign: 'right' },
          recipient_name: 'Budi Santoso',
          recipient_email: 'budi@klien.id',
        },
        {
          id: 'f3333333-0000-0000-0000-000000000003',
          type: 'CHECKBOX',
          page_number: 1,
          pos_x: 10,
          pos_y: 36,
          width: 4,
          height: 4,
          value: 'true',
          recipient_name: 'Budi Santoso',
          recipient_email: 'budi@klien.id',
        },
        {
          id: 'f3333333-0000-0000-0000-000000000004',
          type: 'DROPDOWN',
          page_number: 1,
          pos_x: 18,
          pos_y: 36,
          width: 24,
          height: 4.5,
          value: 'Disetujui Penuh',
          field_meta: { options: ['Disetujui Penuh', 'Revisi'] },
          recipient_name: 'Budi Santoso',
          recipient_email: 'budi@klien.id',
        },
      ],
      recipients: [
        {
          name: 'Budi Santoso',
          email: 'budi@klien.id',
          role: 'APPROVER',
          signing_order: 1,
          status: 'SIGNED',
          signed_at: completedAt,
        },
      ],
      auditLogs: [
        {
          actor_email: 'budi@klien.id',
          action: 'RECIPIENT_APPROVED',
          ip_address: '127.0.0.1',
          user_agent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0',
          details: { recipient_name: 'Budi Santoso' },
          prev_hash: GENESIS_PREV_HASH,
          current_hash: 'c'.repeat(64),
          created_at: completedAt,
        },
      ],
    });

    expect(result.pageCount).toBe(2);
    expect(result.signedPdfBuffer.length).toBeGreaterThan(originalPdfBytes.length);
  });
});

describe('Formatting & Human Activity Helpers', () => {
  it('formats dates, user agents, expiration status, and plain-language activity labels', () => {
    const sampleDate = new Date(2026, 11, 14);
    expect(formatDocumentDate(sampleDate, 'YYYY-MM-DD')).toBe('2026-12-14');
    expect(formatDocumentDate(sampleDate, 'DD/MM/YYYY')).toBe('14/12/2026');
    expect(formatDocumentDate(sampleDate, 'DD MMM YYYY')).toBe('14 Des 2026');

    expect(
      parseUserAgentSummary(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'
      )
    ).toBe('Chrome (Windows)');

    expect(
      describeAuditAction('RECIPIENT_REJECTED', 'rina@mitra.id', {
        recipient_name: 'Rina',
      })
    ).toEqual({
      label: 'Rina menolak dokumen',
      category: 'rejected',
    });

    const past = new Date(Date.now() - 60_000).toISOString();
    const future = new Date(Date.now() + 3_600_000).toISOString();
    expect(isDocumentExpired(past, 'PENDING')).toBe(true);
    expect(isDocumentExpired(past, 'COMPLETED')).toBe(false);
    expect(isDocumentExpired(future, 'PENDING')).toBe(false);
  });
});
