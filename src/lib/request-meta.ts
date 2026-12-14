import type { NextRequest } from 'next/server';

export interface RequestAuditMeta {
  ipAddress: string;
  userAgent: string;
}

export function extractRequestMeta(req: NextRequest | Request): RequestAuditMeta {
  const forwardedFor = req.headers.get('x-forwarded-for');
  const realIp = req.headers.get('x-real-ip');
  const rawIp = forwardedFor
    ? forwardedFor.split(',')[0]?.trim()
    : realIp?.trim() || '127.0.0.1';

  const userAgent = (req.headers.get('user-agent') || 'unknown').slice(0, 512);

  return {
    ipAddress: rawIp || '127.0.0.1',
    userAgent,
  };
}
