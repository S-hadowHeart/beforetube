#!/usr/bin/env node
// Builds BeforeTube's brand images (PWA icons, favicon, social preview) from
// inline SVG. macOS only because it uses the built-in `sips` rasterizer.
// The generated PNGs are committed, so normal builds never need this script.

import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const ICONS = path.join(PUBLIC, 'icons');

const GRAD = `
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ff5566"/>
      <stop offset="0.55" stop-color="#f51b3d"/>
      <stop offset="1" stop-color="#b80024"/>
    </linearGradient>
    <linearGradient id="shine" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.22"/>
      <stop offset="0.5" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
  </defs>`;

function mark(x, y, size) {
  const s = size / 512;
  const tx = (n) => (x + n * s).toFixed(2);
  const ty = (n) => (y + n * s).toFixed(2);
  return `
    <rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${110 * s}" fill="url(#bg)"/>
    <rect x="${x}" y="${y}" width="${size}" height="${Math.round(size * 0.5)}" rx="${110 * s}" fill="url(#shine)"/>
    <path d="M${tx(166)} ${ty(128)} L${tx(338)} ${ty(256)} L${tx(166)} ${ty(384)} Z" fill="#ffffff"/>
    <circle cx="${tx(372)}" cy="${ty(372)}" r="${64 * s}" fill="#160b0f" stroke="#ffd0d6" stroke-width="${13 * s}"/>
    <path d="M${tx(372)} ${ty(338)} V${ty(372)} L${tx(397)} ${ty(388)}" fill="none" stroke="#ffffff" stroke-width="${14 * s}" stroke-linecap="round" stroke-linejoin="round"/>
  `;
}

function iconSvg(size, { maskable = false } = {}) {
  const inner = maskable ? 360 : 400;
  const offset = (size - inner) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    ${GRAD}
    <rect width="${size}" height="${size}" fill="${maskable ? 'url(#bg)' : '#0e0e12'}"/>
    ${maskable ? '' : `<rect x="${offset - 8}" y="${offset - 8}" width="${inner + 16}" height="${inner + 16}" rx="${(inner + 16) * 0.22}" fill="none"/>`}
    ${mark(maskable ? offset : offset, maskable ? offset : offset, inner)}
  </svg>`;
}

function ogSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
    <defs>
      <linearGradient id="obg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#15151b"/>
        <stop offset="1" stop-color="#09090b"/>
      </linearGradient>
      <radialGradient id="glow" cx="0.82" cy="0.06" r="0.75">
        <stop offset="0" stop-color="#ff3d55" stop-opacity="0.34"/>
        <stop offset="1" stop-color="#ff3d55" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="glow2" cx="0.05" cy="1" r="0.6">
        <stop offset="0" stop-color="#7c5cff" stop-opacity="0.18"/>
        <stop offset="1" stop-color="#7c5cff" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="cardbg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#2b1a22"/>
        <stop offset="1" stop-color="#121218"/>
      </linearGradient>
      <linearGradient id="progress" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#ff4d5e"/>
        <stop offset="1" stop-color="#ff8d98"/>
      </linearGradient>
    </defs>
    <rect width="1200" height="630" fill="url(#obg)"/>
    <rect width="1200" height="630" fill="url(#glow)"/>
    <rect width="1200" height="630" fill="url(#glow2)"/>

    ${mark(80, 74, 92)}

    <text x="80" y="292" font-family="Helvetica Neue, Arial, sans-serif" font-size="104" font-weight="800" fill="#f7f7f9" letter-spacing="-3">BeforeTube</text>
    <text x="84" y="356" font-family="Helvetica Neue, Arial, sans-serif" font-size="35" font-weight="600" fill="#c7c7d2">YouTube, frozen just before</text>
    <text x="84" y="402" font-family="Helvetica Neue, Arial, sans-serif" font-size="35" font-weight="700" fill="#ff6b79">November 30, 2022.</text>

    <text x="84" y="428" font-family="Helvetica Neue, Arial, sans-serif" font-size="21" font-weight="600" fill="#8f8f9e" letter-spacing="0.4">WEB  ·  INSTALLABLE PWA  ·  SELF-CONTAINED ANDROID APP</text>

    <g font-family="Helvetica Neue, Arial, sans-serif" font-size="22" font-weight="600">
      <rect x="84" y="456" width="236" height="56" rx="28" fill="#1b1b22" stroke="#34343f"/>
      <text x="112" y="492" fill="#f0f0f4">Date-verified</text>

      <rect x="336" y="456" width="166" height="56" rx="28" fill="#1b1b22" stroke="#34343f"/>
      <text x="364" y="492" fill="#f0f0f4">Open source</text>

      <rect x="518" y="456" width="216" height="56" rx="28" fill="#1b1b22" stroke="#34343f"/>
      <text x="546" y="492" fill="#f0f0f4">Zero dependencies</text>
    </g>

    <g transform="translate(820 128)">
      <rect x="0" y="0" width="304" height="388" rx="24" fill="#121218" stroke="#2e2e3a" stroke-width="2"/>
      <rect x="18" y="18" width="268" height="164" rx="16" fill="url(#cardbg)"/>
      <circle cx="152" cy="100" r="34" fill="#ff4d5e"/>
      <path d="M145 82v36l30-18-30-18Z" fill="#fff"/>
      <rect x="18" y="198" width="200" height="14" rx="7" fill="#e9e9ef"/>
      <rect x="18" y="222" width="136" height="11" rx="5.5" fill="#5d5d6c"/>
      <rect x="18" y="264" width="64" height="30" rx="15" fill="#20202a" stroke="#3a3a48"/>
      <text x="50" y="285" text-anchor="middle" font-family="Helvetica Neue, Arial, sans-serif" font-size="15" font-weight="700" fill="#ffb3ba">BEFORE</text>
      <text x="96" y="286" font-family="Helvetica Neue, Arial, sans-serif" font-size="16" font-weight="600" fill="#b6b6c4">Nov 30, 2022</text>
      <rect x="18" y="316" width="268" height="6" rx="3" fill="#2a2a35"/>
      <rect x="18" y="316" width="148" height="6" rx="3" fill="url(#progress)"/>
      <circle cx="166" cy="319" r="7" fill="#fff"/>
      <text x="18" y="356" font-family="Helvetica Neue, Arial, sans-serif" font-size="17" font-weight="600" fill="#8f8f9e">Verified pre-cutoff archive</text>
    </g>
  </svg>`;
}

function pngToIco(png) {
  // Modern ICO container with a single embedded 32×32 PNG image.
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const entry = Buffer.alloc(16);
  entry.writeUInt8(32, 0);
  entry.writeUInt8(32, 1);
  entry.writeUInt8(0, 2);
  entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(22, 12);
  return Buffer.concat([header, entry, png]);
}

async function rasterize(svg, outPath) {
  const tmp = `${outPath}.tmp.svg`;
  await writeFile(tmp, svg);
  execFileSync('sips', ['-s', 'format', 'png', tmp, '--out', outPath], { stdio: 'ignore' });
  const { unlink } = await import('node:fs/promises');
  await unlink(tmp).catch(() => {});
}

async function main() {
  if (process.platform !== 'darwin') {
    console.error('build-brand-assets uses macOS sips to rasterize SVG. The generated PNGs are already committed.');
    process.exit(1);
  }
  await mkdir(ICONS, { recursive: true });
  await rasterize(iconSvg(192), path.join(ICONS, 'icon-192.png'));
  await rasterize(iconSvg(512), path.join(ICONS, 'icon-512.png'));
  await rasterize(iconSvg(512, { maskable: true }), path.join(ICONS, 'icon-maskable-512.png'));
  await rasterize(iconSvg(180, { maskable: true }), path.join(ICONS, 'apple-touch-icon.png'));
  await rasterize(iconSvg(32, { maskable: true }), path.join(ICONS, 'favicon-32.png'));
  await rasterize(ogSvg(), path.join(PUBLIC, 'og-image.png'));

  const fav32 = await readFile(path.join(ICONS, 'favicon-32.png'));
  await writeFile(path.join(PUBLIC, 'favicon.ico'), pngToIco(fav32));
  await writeFile(path.join(PUBLIC, 'favicon.svg'), iconSvg(64, { maskable: true }));
  await writeFile(path.join(ICONS, 'icon.svg'), iconSvg(512, { maskable: true }));

  console.log('Brand assets written to public/icons/, public/og-image.png, public/favicon.ico, public/favicon.svg');
}

void main();
