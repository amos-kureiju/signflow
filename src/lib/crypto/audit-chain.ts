import crypto from 'node:crypto';
import type { AuditLog, Prisma, PrismaClient } from '@prisma/client';

export const GENESIS_PREV_HASH = '0'.repeat(64);

export interface AuditHashPayload {
  document_id: string;
  actor_email: string;
  action: string;
  ip_address: string;
  user_agent: string;
  prev_hash: string;
  created_at_iso: string;
  details?: Prisma.JsonValue | null;
}

export interface AuditChainVerificationResult {
  valid: boolean;
  totalEntries: number;
  brokenAtIndex: number | null;
  brokenEntryId: string | null;
  reason: string | null;
  headHash: string | null;
}

/**
 * Menghitung hash SHA-256 (64 karakter hex) dari Buffer atau string.
 */
export function sha256Hex(input: Buffer | Uint8Array | string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

/**
 * Menghasilkan token kriptografis 32-byte (64 karakter hex) untuk penandatangan.
 */
export function generateSigningToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * Serialisasi JSON deterministik dengan urutan key terurut secara rekursif
 * agar verifikasi hash audit tetap identik setelah dibaca kembali dari PostgreSQL JSONB.
 */
export function canonicalizeJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const sortedKeys = Object.keys(record).sort();
  const entries = sortedKeys
    .filter((k) => record[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalizeJson(record[k])}`);
  return `{${entries.join(',')}}`;
}

/**
 * Menghitung current_hash SHA-256 berantai dari sebuah aktivitas audit.
 */
export function computeAuditEntryHash(payload: AuditHashPayload): string {
  const canonicalString = [
    `v1`,
    payload.prev_hash,
    payload.document_id,
    payload.actor_email.trim().toLowerCase(),
    payload.action.trim(),
    payload.ip_address.trim(),
    payload.user_agent.trim(),
    payload.created_at_iso,
    canonicalizeJson(payload.details ?? null),
  ].join('|');

  return sha256Hex(canonicalString);
}

type DbTx = Omit<
  PrismaClient,
  '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'
>;

/**
 * Menambahkan entri baru ke tabel audit_logs dengan mengunci baris dokumen terlebih dahulu
 * (mencegah race condition percabangan rantai hash pada akses konkuren).
 */
export async function appendAuditLog(
  tx: DbTx,
  params: {
    documentId: string;
    actorEmail: string;
    action: string;
    ipAddress: string;
    userAgent: string;
    details?: Prisma.InputJsonValue;
    createdAt?: Date;
  }
): Promise<AuditLog> {
  // Kunci baris dokumen di dalam transaksi aktif agar urutan prev_hash selalu linier
  await tx.$queryRaw`SELECT id FROM documents WHERE id = ${params.documentId} FOR UPDATE`;

  const lastEntry = await tx.auditLog.findFirst({
    where: { document_id: params.documentId },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
  });

  const prevHash = lastEntry ? lastEntry.current_hash : GENESIS_PREV_HASH;
  let createdAt = params.createdAt ?? new Date();
  if (lastEntry && createdAt.getTime() <= lastEntry.created_at.getTime()) {
    createdAt = new Date(lastEntry.created_at.getTime() + 1);
  }
  const createdAtIso = createdAt.toISOString();

  const currentHash = computeAuditEntryHash({
    document_id: params.documentId,
    actor_email: params.actorEmail,
    action: params.action,
    ip_address: params.ipAddress,
    user_agent: params.userAgent,
    prev_hash: prevHash,
    created_at_iso: createdAtIso,
    details: (params.details as Prisma.JsonValue) ?? null,
  });

  return tx.auditLog.create({
    data: {
      document_id: params.documentId,
      actor_email: params.actorEmail.trim().toLowerCase(),
      action: params.action.trim(),
      details: params.details,
      ip_address: params.ipAddress.trim(),
      user_agent: params.userAgent.trim(),
      prev_hash: prevHash,
      current_hash: currentHash,
      created_at: createdAt,
    },
  });
}

/**
 * Memverifikasi seluruh rantai hash audit_logs sebuah dokumen dari entri pertama (GENESIS)
 * hingga entri terakhir untuk mendeteksi manipulasi, penyisipan, atau penghapusan baris.
 */
export function verifyAuditChain(
  logs: Array<{
    id: string;
    document_id: string;
    actor_email: string;
    action: string;
    details: Prisma.JsonValue | null;
    ip_address: string;
    user_agent: string;
    prev_hash: string;
    current_hash: string;
    created_at: Date;
  }>
): AuditChainVerificationResult {
  if (logs.length === 0) {
    return {
      valid: true,
      totalEntries: 0,
      brokenAtIndex: null,
      brokenEntryId: null,
      reason: null,
      headHash: null,
    };
  }

  let expectedPrevHash = GENESIS_PREV_HASH;

  for (let i = 0; i < logs.length; i++) {
    const entry = logs[i];
    if (entry.prev_hash !== expectedPrevHash) {
      return {
        valid: false,
        totalEntries: logs.length,
        brokenAtIndex: i,
        brokenEntryId: entry.id,
        reason: `Rantai prev_hash terputus pada indeks ${i}: diharapkan ${expectedPrevHash.slice(0, 12)}..., ditemukan ${entry.prev_hash.slice(0, 12)}...`,
        headHash: logs[logs.length - 1].current_hash,
      };
    }

    const recomputed = computeAuditEntryHash({
      document_id: entry.document_id,
      actor_email: entry.actor_email,
      action: entry.action,
      ip_address: entry.ip_address,
      user_agent: entry.user_agent,
      prev_hash: entry.prev_hash,
      created_at_iso: entry.created_at.toISOString(),
      details: entry.details ?? null,
    });

    if (recomputed !== entry.current_hash) {
      return {
        valid: false,
        totalEntries: logs.length,
        brokenAtIndex: i,
        brokenEntryId: entry.id,
        reason: `Nilai current_hash tidak cocok dengan isi entri pada indeks ${i} (terdeteksi modifikasi data audit).`,
        headHash: logs[logs.length - 1].current_hash,
      };
    }

    expectedPrevHash = entry.current_hash;
  }

  return {
    valid: true,
    totalEntries: logs.length,
    brokenAtIndex: null,
    brokenEntryId: null,
    reason: null,
    headHash: expectedPrevHash,
  };
}
