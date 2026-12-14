export type FieldKind =
  | 'SIGNATURE'
  | 'INITIAL'
  | 'NAME'
  | 'EMAIL'
  | 'DATE'
  | 'TEXT'
  | 'CHECKBOX'
  | 'DROPDOWN';

export interface FieldMetaOptions {
  options?: string[];
  fontSize?: number;
  textAlign?: 'left' | 'center' | 'right';
  defaultChecked?: boolean;
}

export const FIELD_TYPE_LABELS: Record<FieldKind, string> = {
  SIGNATURE: 'Tanda Tangan',
  INITIAL: 'Paraf',
  NAME: 'Nama',
  EMAIL: 'Email',
  DATE: 'Tanggal',
  TEXT: 'Teks',
  CHECKBOX: 'Centang',
  DROPDOWN: 'Pilihan',
};

export const ROLE_LABELS: Record<string, string> = {
  SIGNER: 'Penandatangan',
  APPROVER: 'Penyetuju',
  VIEWER: 'Pembaca',
  CC: 'Tembusan (CC)',
};

export const RECIPIENT_STATUS_LABELS: Record<string, string> = {
  PENDING: 'Menunggu',
  SENT: 'Terkirim',
  VIEWED: 'Dibuka',
  SIGNED: 'Selesai',
  REJECTED: 'Ditolak',
};

export const DOCUMENT_STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Draf',
  PENDING: 'Menunggu',
  COMPLETED: 'Selesai',
  REJECTED: 'Ditolak',
  CANCELLED: 'Dibatalkan',
  EXPIRED: 'Kedaluwarsa',
};

export const RECIPIENT_COLOR_THEMES = [
  {
    name: 'emerald',
    border: 'border-emerald-500',
    bg: 'bg-emerald-50/90',
    badge: 'bg-emerald-600 text-white',
    softBadge: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
    avatar: 'bg-emerald-100 text-emerald-800 ring-emerald-200',
    ring: 'ring-emerald-400',
    dot: 'bg-emerald-500',
  },
  {
    name: 'blue',
    border: 'border-sky-500',
    bg: 'bg-sky-50/90',
    badge: 'bg-sky-600 text-white',
    softBadge: 'bg-sky-50 text-sky-700 ring-sky-600/20',
    avatar: 'bg-sky-100 text-sky-800 ring-sky-200',
    ring: 'ring-sky-400',
    dot: 'bg-sky-500',
  },
  {
    name: 'violet',
    border: 'border-violet-500',
    bg: 'bg-violet-50/90',
    badge: 'bg-violet-600 text-white',
    softBadge: 'bg-violet-50 text-violet-700 ring-violet-600/20',
    avatar: 'bg-violet-100 text-violet-800 ring-violet-200',
    ring: 'ring-violet-400',
    dot: 'bg-violet-500',
  },
  {
    name: 'amber',
    border: 'border-amber-500',
    bg: 'bg-amber-50/90',
    badge: 'bg-amber-600 text-white',
    softBadge: 'bg-amber-50 text-amber-800 ring-amber-600/20',
    avatar: 'bg-amber-100 text-amber-800 ring-amber-200',
    ring: 'ring-amber-400',
    dot: 'bg-amber-500',
  },
  {
    name: 'rose',
    border: 'border-rose-500',
    bg: 'bg-rose-50/90',
    badge: 'bg-rose-600 text-white',
    softBadge: 'bg-rose-50 text-rose-700 ring-rose-600/20',
    avatar: 'bg-rose-100 text-rose-800 ring-rose-200',
    ring: 'ring-rose-400',
    dot: 'bg-rose-500',
  },
  {
    name: 'teal',
    border: 'border-teal-500',
    bg: 'bg-teal-50/90',
    badge: 'bg-teal-600 text-white',
    softBadge: 'bg-teal-50 text-teal-700 ring-teal-600/20',
    avatar: 'bg-teal-100 text-teal-800 ring-teal-200',
    ring: 'ring-teal-400',
    dot: 'bg-teal-500',
  },
] as const;

const MONTHS_SHORT_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

export function formatDocumentDate(
  input: Date | string,
  pattern = 'DD MMM YYYY'
): string {
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return String(input);

  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const mmm = MONTHS_SHORT_ID[d.getMonth()] || mm;

  switch (pattern) {
    case 'YYYY-MM-DD':
      return `${yyyy}-${mm}-${dd}`;
    case 'DD/MM/YYYY':
      return `${dd}/${mm}/${yyyy}`;
    case 'MM/DD/YYYY':
      return `${mm}/${dd}/${yyyy}`;
    case 'DD MMM YYYY':
    default:
      return `${dd} ${mmm} ${yyyy}`;
  }
}

export function isDocumentExpired(
  expiresAt: Date | string | null | undefined,
  status: string
): boolean {
  if (status !== 'PENDING' || !expiresAt) return false;
  const exp = typeof expiresAt === 'string' ? new Date(expiresAt) : expiresAt;
  if (Number.isNaN(exp.getTime())) return false;
  return exp.getTime() < Date.now();
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function parseUserAgentSummary(ua: string): string {
  if (!ua || ua === 'unknown') return 'Browser Web';
  const lower = ua.toLowerCase();

  let browser = 'Browser';
  if (lower.includes('edg/')) browser = 'Edge';
  else if (lower.includes('opr/') || lower.includes('opera')) browser = 'Opera';
  else if (lower.includes('chrome/')) browser = 'Chrome';
  else if (lower.includes('firefox/')) browser = 'Firefox';
  else if (lower.includes('safari/') && !lower.includes('chrome')) browser = 'Safari';

  let os = '';
  if (lower.includes('windows')) os = 'Windows';
  else if (lower.includes('mac os') || lower.includes('macintosh')) os = 'macOS';
  else if (lower.includes('android')) os = 'Android';
  else if (lower.includes('iphone') || lower.includes('ipad')) os = 'iOS';
  else if (lower.includes('linux')) os = 'Linux';

  return os ? `${browser} (${os})` : browser;
}

export type ActivityCategory =
  | 'created'
  | 'edited'
  | 'sent'
  | 'viewed'
  | 'signed'
  | 'completed'
  | 'rejected'
  | 'cancelled';

export function describeAuditAction(
  action: string,
  actorEmail: string,
  details?: Record<string, unknown> | null
): { label: string; category: ActivityCategory } {
  const recipientName =
    typeof details?.recipient_name === 'string' && details.recipient_name
      ? details.recipient_name
      : actorEmail;

  switch (action) {
    case 'DOCUMENT_UPLOADED':
      return {
        label: details?.is_template
          ? 'Template dokumen dibuat'
          : 'Dokumen diunggah',
        category: 'created',
      };
    case 'DOCUMENT_CREATED_FROM_TEMPLATE':
      return {
        label: 'Dokumen dibuat dari template',
        category: 'created',
      };
    case 'DOCUMENT_DUPLICATED':
      return {
        label: 'Dokumen diduplikasi',
        category: 'created',
      };
    case 'DOCUMENT_UPDATED':
      return {
        label: 'Pengaturan dokumen diperbarui',
        category: 'edited',
      };
    case 'RECIPIENTS_CONFIGURED':
      return {
        label: `Daftar penerima diperbarui (${details?.recipient_count ?? ''} pihak)`.trim(),
        category: 'edited',
      };
    case 'FIELDS_SAVED':
      return {
        label: `Tata letak kolom disimpan (${details?.field_count ?? 0} kolom)`,
        category: 'edited',
      };
    case 'DOCUMENT_SENT':
      return {
        label:
          details?.distribution_method === 'LINK_ONLY'
            ? 'Dokumen diterbitkan melalui tautan langsung'
            : 'Undangan tanda tangan dikirim',
        category: 'sent',
      };
    case 'REMINDER_SENT':
      return {
        label: `Pengingat dikirim ke ${details?.recipient_email ?? 'penerima'}`,
        category: 'sent',
      };
    case 'DOCUMENT_VIEWED':
      return {
        label: `${recipientName} membuka dokumen`,
        category: 'viewed',
      };
    case 'RECIPIENT_SIGNED':
      return {
        label: `${recipientName} menandatangani dokumen`,
        category: 'signed',
      };
    case 'RECIPIENT_APPROVED':
      return {
        label: `${recipientName} menyetujui dokumen`,
        category: 'signed',
      };
    case 'RECIPIENT_VIEWED_CONFIRMED':
      return {
        label: `${recipientName} menandai dokumen telah dibaca`,
        category: 'signed',
      };
    case 'DIRECT_LINK_SUBMITTED':
      return {
        label: `${recipientName} mengisi dokumen melalui tautan publik`,
        category: 'signed',
      };
    case 'RECIPIENT_REJECTED':
      return {
        label: `${recipientName} menolak dokumen`,
        category: 'rejected',
      };
    case 'DOCUMENT_CANCELLED':
      return {
        label: 'Dokumen dibatalkan oleh pemilik',
        category: 'cancelled',
      };
    case 'DOCUMENT_COMPLETED':
    case 'DOCUMENT_COMPLETED_AND_SEALED':
      return {
        label: 'Seluruh pihak selesai — dokumen diterbitkan',
        category: 'completed',
      };
    default:
      return {
        label: action.replace(/_/g, ' ').toLowerCase(),
        category: 'edited',
      };
  }
}
