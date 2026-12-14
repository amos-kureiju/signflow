import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

const candidates = [
  path.join(projectRoot, 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.min.mjs'),
  path.join(projectRoot, 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.worker.min.mjs'),
];

const source = candidates.find((candidate) => fs.existsSync(candidate));
if (source) {
  const publicDir = path.join(projectRoot, 'public');
  fs.mkdirSync(publicDir, { recursive: true });
  const destination = path.join(publicDir, 'pdf.worker.min.mjs');
  fs.copyFileSync(source, destination);
  console.log(`[postinstall] Copied pdf.worker.min.mjs to public/`);
} else {
  console.warn('[postinstall] pdf.worker.min.mjs not found yet; skipping copy.');
}
