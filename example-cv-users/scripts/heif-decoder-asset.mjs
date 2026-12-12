import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { heifDecoderAssetPath, heifDecoderSha256 } from '../lib/assets/heif-decoder/asset-path.ts';

export function writeHeifDecoderAsset(root, clientDirectory) {
  const wasm = readFileSync(resolve(root, 'lib/assets/heif-decoder/heif-decoder.wasm'));
  const digest = createHash('sha256').update(wasm).digest('hex');
  if (digest !== heifDecoderSha256 || heifDecoderAssetPath !== '/_next/static/media/heif-decoder-' + digest.slice(0, 16) + '.wasm')
    throw Error('HEIF decoder asset fingerprint mismatch');
  // The browser Worker loads Wasm on demand. Ship it as a client asset only.
  const destination = resolve(clientDirectory, '.' + heifDecoderAssetPath);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, wasm);
}
