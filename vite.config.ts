/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// GitHub Pages cannot set headers, so the policy ships as a <meta> tag (spec Part D). It is added to
// built pages only: the dev server needs inline scripts and a websocket for hot reload.
// Phase 4 adds the Hugging Face hosts to connect-src, only for the opt-in Qwen download.
const CSP = [
  "default-src 'self'",
  "connect-src 'self' blob: data:",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "img-src 'self' blob: data:",
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/** Fills %MASKMANGO_VERSION% in the HTML pages, so the footer always matches package.json. */
function appVersion(): Plugin {
  return { name: 'maskmango-version', transformIndexHtml: (html) => html.replaceAll('%MASKMANGO_VERSION%', pkg.version) };
}

function contentSecurityPolicy(): Plugin {
  return {
    name: 'maskmango-csp',
    apply: 'build',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' }],
  };
}

export default defineConfig({
  base: '/',
  resolve: {
    // onnxruntime-web's default build embeds the 14 MB WebAssembly binary as an emitted asset (and the service
    // worker build then refuses it). The "extern wasm" build loads the binary and its loader from wasmPaths
    // instead: /vision/ort/, same origin, fetched only when a photo is searched.
    alias: [{ find: /^onnxruntime-web\/wasm$/, replacement: resolve(import.meta.dirname, 'node_modules/onnxruntime-web/dist/ort.wasm.min.mjs') }],
  },
  plugins: [
    svelte(),
    appVersion(),
    contentSecurityPolicy(),
    // Offline support: the service worker precaches the app shell, including /about/ and /privacy/. User files are
    // never cached. Later phases add runtime caches for optional AI assets and language data.
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'script', // external registerSW.js, so the CSP needs no inline script
      includeAssets: ['favicon.png', 'brand/mangoidiots-logo.png', 'icons/apple-touch-icon.png'],
      manifest: {
        id: '/',
        lang: 'en',
        categories: ['utilities', 'productivity', 'security'],
        name: 'MaskMango',
        short_name: 'MaskMango',
        description: 'Hide Aadhaar, PAN, passport numbers, phones, names and addresses in photos and PDFs. Your files never leave your device.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#ffffff',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        // Shown in the browser's richer install dialog.
        screenshots: [
          { src: '/screenshots/phone.png', sizes: '780x1688', type: 'image/png', form_factor: 'narrow', label: 'A masked PDF on a phone' },
          { src: '/screenshots/wide.png', sizes: '1280x860', type: 'image/png', form_factor: 'wide', label: 'The MaskMango home screen' },
        ],
        // Web Share Target: the installed app appears in the phone's Share sheet.
        // share-target-sw.js stores the file briefly; the page reads and deletes it (src/app/share.ts).
        share_target: {
          action: '/share-target/',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: { files: [{ name: 'file', accept: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] }] },
        },
      },
      workbox: {
        // Precached: the app, the PDF worker and decoders, the OCR worker and English data. The three OCR
        // cores (3.9 MB each, one per SIMD level), the CJK CMaps, the Indian-language data files and the
        // vision engines (QR reader, ONNX runtime and the face, plate and text models) are cached the first time they are needed
        // instead (see runtimeCaching); the app fetches the right OCR core when it is idle.
        globPatterns: ['**/*.{js,mjs,css,html,wasm,png,svg,webmanifest}', 'ocr/lang/eng.traineddata.gz', 'pdfjs/standard_fonts/*'],
        globIgnores: ['screenshots/**', 'ocr/core/**', 'pdfjs/cmaps/**', 'vision/**'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/ocr/core/') || url.pathname.startsWith('/pdfjs/cmaps/'),
            handler: 'CacheFirst',
            options: { cacheName: 'maskmango-engine-v1', cacheableResponse: { statuses: [200] } },
          },
          {
            // Vision engines (QR reader, ONNX runtime, face/plate/text models) and the Indian-language OCR data: fetched
            // once, when first used, then kept so they work offline. English is precached, not here.
            urlPattern: ({ url }) => url.pathname.startsWith('/vision/') || (url.pathname.startsWith('/ocr/lang/') && !url.pathname.endsWith('/eng.traineddata.gz')),
            handler: 'CacheFirst',
            options: { cacheName: 'maskmango-optional-v1', cacheableResponse: { statuses: [200] } },
          },
          {
            // The About page's picture (also the link-preview image): kept once seen, so the page works offline too.
            urlPattern: ({ url }) => url.pathname === '/social-preview.jpg',
            handler: 'CacheFirst',
            options: { cacheName: 'maskmango-optional-v1', cacheableResponse: { statuses: [200] } },
          },
        ],
        importScripts: ['share-target-sw.js'],
        navigateFallback: '/index.html',
        navigateFallbackAllowlist: [/^\/(?:\?.*)?$/], // "/" and "/?share=1" (Web Share Target)
        cleanupOutdatedCaches: true,
        clientsClaim: true, // control the page on the first visit, so it works offline straight away
        skipWaiting: true,
      },
    }),
  ],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        about: resolve(import.meta.dirname, 'about/index.html'),
        privacy: resolve(import.meta.dirname, 'privacy/index.html'),
      },
    },
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});
