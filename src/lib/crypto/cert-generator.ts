import fs from 'node:fs';
import path from 'node:path';
import forge from 'node-forge';
import { sha256Hex } from './audit-chain';

export interface GeneratedP12Bundle {
  p12Buffer: Buffer;
  certPem: string;
  fingerprintSha256: string;
  subjectCn: string;
  serialNumber: string;
  validFrom: Date;
  validTo: Date;
}

export interface P12CertificateMetadata {
  subjectCn: string;
  organization: string;
  serialNumber: string;
  validFrom: string;
  validTo: string;
  fingerprintSha256: string;
}

/**
 * Menghasilkan pasangan kunci RSA 2048-bit, sertifikat X.509 v3 untuk penandatanganan dokumen PDF,
 * dan membungkusnya ke format PKCS#12 (.p12) kompatibel dengan @signpdf/signer-p12 dan Adobe Acrobat.
 */
export function generateSelfSignedP12(options?: {
  commonName?: string;
  organization?: string;
  country?: string;
  email?: string;
  password?: string;
  validityYears?: number;
}): GeneratedP12Bundle {
  const commonName = options?.commonName ?? 'SignFlow Digital Signing Authority';
  const organization = options?.organization ?? 'SignFlow Open-Source Trust';
  const country = options?.country ?? 'ID';
  const email = options?.email ?? 'security@signflow.local';
  const password = options?.password ?? 'signflow-p12-password';
  const validityYears = options?.validityYears ?? 3;

  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01' + forge.util.bytesToHex(forge.random.getBytesSync(8));

  const now = new Date();
  const notBefore = new Date(now.getTime() - 60_000);
  const notAfter = new Date(now);
  notAfter.setFullYear(notAfter.getFullYear() + validityYears);

  cert.validity.notBefore = notBefore;
  cert.validity.notAfter = notAfter;

  const attrs: forge.pki.CertificateField[] = [
    { name: 'commonName', value: commonName },
    { name: 'countryName', value: country },
    { name: 'organizationName', value: organization },
    { name: 'emailAddress', value: email },
  ];

  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    {
      name: 'keyUsage',
      digitalSignature: true,
      nonRepudiation: true,
      keyEncipherment: true,
    },
    {
      name: 'extKeyUsage',
      emailProtection: true,
      clientAuth: true,
    },
    { name: 'subjectKeyIdentifier' },
  ]);

  cert.sign(keys.privateKey, forge.md.sha256.create());

  const p12Asn1 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], password, {
    algorithm: '3des',
    friendlyName: commonName,
    generateLocalKeyId: true,
  });

  const p12DerBytes = forge.asn1.toDer(p12Asn1).getBytes();
  const p12Buffer = Buffer.from(p12DerBytes, 'binary');

  const certDerBytes = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
  const fingerprintSha256 = sha256Hex(Buffer.from(certDerBytes, 'binary'));
  const certPem = forge.pki.certificateToPem(cert);

  return {
    p12Buffer,
    certPem,
    fingerprintSha256,
    subjectCn: commonName,
    serialNumber: cert.serialNumber,
    validFrom: notBefore,
    validTo: notAfter,
  };
}

/**
 * Membaca metadata X.509 dari buffer PKCS#12 (.p12) untuk ditampilkan pada Certificate of Completion.
 */
export function inspectP12Certificate(p12Buffer: Buffer, password: string): P12CertificateMetadata {
  const p12Der = forge.util.createBuffer(p12Buffer.toString('binary'));
  const p12Asn1 = forge.asn1.fromDer(p12Der);
  const p12 = forge.pkcs12.pkcs12FromAsn1(p12Asn1, false, password);

  const certBags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag];
  const cert = certBags?.[0]?.cert;
  if (!cert) {
    throw new Error('Sertifikat X.509 tidak ditemukan di dalam file PKCS#12 (.p12).');
  }

  const cnField = cert.subject.getField('CN');
  const orgField = cert.subject.getField('O');
  const certDerBytes = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
  const fingerprintSha256 = sha256Hex(Buffer.from(certDerBytes, 'binary'));

  return {
    subjectCn: typeof cnField?.value === 'string' ? cnField.value : 'Unknown Signer',
    organization: typeof orgField?.value === 'string' ? orgField.value : 'SignFlow',
    serialNumber: cert.serialNumber,
    validFrom: cert.validity.notBefore.toISOString(),
    validTo: cert.validity.notAfter.toISOString(),
    fingerprintSha256,
  };
}

/**
 * Memuat buffer PKCS#12 dari SIGNING_CERT_P12_PATH.
 * Pada mode non-production, jika file belum ada, sertifikat development dibuat otomatis.
 */
export function loadSigningP12(): { p12Buffer: Buffer; password: string; metadata: P12CertificateMetadata } {
  const configuredPath = process.env.SIGNING_CERT_P12_PATH || './certs/signflow-dev.p12';
  const resolvedPath = path.isAbsolute(configuredPath)
    ? configuredPath
    : path.resolve(process.cwd(), configuredPath);
  const password = process.env.SIGNING_CERT_PASSWORD ?? 'signflow-p12-password';

  if (!fs.existsSync(resolvedPath)) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        `File sertifikat PKCS#12 tidak ditemukan di ${resolvedPath}. Konfigurasikan SIGNING_CERT_P12_PATH.`
      );
    }
    const generated = generateSelfSignedP12({ password });
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
    fs.writeFileSync(resolvedPath, generated.p12Buffer);
  }

  const p12Buffer = fs.readFileSync(resolvedPath);
  const metadata = inspectP12Certificate(p12Buffer, password);
  return { p12Buffer, password, metadata };
}
