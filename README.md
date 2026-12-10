# rbmj-tools

100% client-side, offline-capable, privacy-first browser utility suite built with Vite, React, and TypeScript for GitHub Pages (`https://realbeepmcjeep.github.io/rbmj-tools/`).

## Included Utilities
- **Notepad** (`#/notepad`): Multi-note CodeMirror 6 editor with autosave, real-time cross-tab sync (`BroadcastChannel` + `storage` fallback), per-note AES-256-GCM password lock (zero plaintext on disk), language auto-detect, sanitized Markdown preview, and lazy-loaded Mermaid diagram preview.
- **QR Generator** (`#/qr-generate`): Live SVG/PNG QR generation (`paulmillr/qr`) with configurable ECC and quiet zone.
- **QR Scanner** (`#/qr-scan`): Camera, file upload, drag-and-drop, and clipboard-paste QR scanning via locally bundled ZXing WebAssembly (`barcode-detector` + `zxing-wasm`).
- **Hasher** (`#/hash`): Simultaneous SHA-1 and SHA-256 hashing and digest verification for text and local files via native Web Crypto.
- **Password Encrypt / Decrypt** (`#/encrypt`): AES-256-GCM + PBKDF2-SHA256 (600,000 iterations, versioned AAD-authenticated `RBMJ1` envelope) for text and files.
- **GPG Encrypt & Sign** (`#/gpg`): Client-side OpenPGP public-key encryption and RAM-only private-key cleartext/detached signing (`openpgp`).
- **Dice ⇒ Binary** (`#/dice`): Unbiased d6-to-binary entropy extraction (`1→0, 2→1, 3→00, 4→01, 5→10, 6→11`) with Hex & Base64 output.
- **Base64** (`#/base64`): UTF-8 safe Standard & URL-safe Base64 encoding/decoding for text and binary files.
- **SQLite Explorer** (`#/sqlite`): Web Worker SQLite browser (`sql.js` local WASM) with schema inspection, paginated table viewer, SQL console, and CSV/JSON/DB exports.

## Development & Verification

```bash
npm ci
npm run dev       # Local dev server
npm run typecheck # TypeScript strict check
npm test          # Vitest unit & integration tests
npm run build     # Production build -> dist/
npm run test:e2e  # Playwright headless E2E tests against vite preview
```
