import type { Metadata } from 'next';
import { Caveat, Inter } from 'next/font/google';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

const caveat = Caveat({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-signature',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'SignFlow — Tanda Tangan Dokumen Digital',
  description:
    'Platform tanda tangan dokumen digital minimalis untuk menyiapkan, mengirim, dan mengelola persetujuan dokumen secara cepat.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" className={`${inter.variable} ${caveat.variable}`}>
      <body className="min-h-screen bg-[#FAFAFA] text-zinc-900">{children}</body>
    </html>
  );
}
