import fs from 'node:fs';
import path from 'node:path';
import { generateSelfSignedP12 } from '../src/lib/crypto/cert-generator';

const certPath = path.resolve(
  process.cwd(),
  process.env.SIGNING_CERT_P12_PATH || './certs/signflow-dev.p12'
);
const pemPath = certPath.replace(/\.p12$/i, '-cert.pem');
const password = process.env.SIGNING_CERT_PASSWORD || 'signflow-p12-password';

const bundle = generateSelfSignedP12({
  commonName: 'SignFlow Digital Signing Authority',
  organization: 'SignFlow Security Engineering',
  country: 'ID',
  email: 'security@signflow.local',
  password,
  validityYears: 3,
});

fs.mkdirSync(path.dirname(certPath), { recursive: true });
fs.writeFileSync(certPath, bundle.p12Buffer);
fs.writeFileSync(pemPath, bundle.certPem, 'utf8');

console.log(`[cert:generate] PKCS#12 (.p12) berhasil dibuat: ${certPath}`);
console.log(`[cert:generate] Public X.509 PEM berhasil dibuat: ${pemPath}`);
console.log(`[cert:generate] Subject CN        : ${bundle.subjectCn}`);
console.log(`[cert:generate] Serial Number     : ${bundle.serialNumber}`);
console.log(`[cert:generate] SHA-256 Thumbprint: ${bundle.fingerprintSha256}`);
