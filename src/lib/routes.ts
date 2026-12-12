export type ToolRouteId =
  | 'home'
  | 'qr-generate'
  | 'qr-scan'
  | 'hash'
  | 'encrypt'
  | 'dice'
  | 'base64'
  | 'gpg'
  | 'sqlite'
  | 'notepad'
  | 'mob-target';

export interface ToolMeta {
  id: ToolRouteId;
  path: string;
  name: string;
  shortName: string;
  description: string;
  category: 'Encoding & QR' | 'Cryptography' | 'Data & Notes' | 'MUD & AI';
  keywords: string[];
}

export const TOOLS: ToolMeta[] = [
  {
    id: 'notepad',
    path: '#/notepad',
    name: 'Notepad',
    shortName: 'Notepad',
    description:
      'Multi-note editor with autosave, real-time cross-tab sync, password lock, syntax auto-detect, Markdown & Mermaid previews.',
    category: 'Data & Notes',
    keywords: ['notes', 'editor', 'markdown', 'mermaid', 'code', 'codemirror', 'sync', 'lock'],
  },
  {
    id: 'qr-generate',
    path: '#/qr-generate',
    name: 'QR Generator',
    shortName: 'QR Generate',
    description: 'Create crisp SVG & PNG QR codes with configurable error correction and quiet zone.',
    category: 'Encoding & QR',
    keywords: ['qr', 'barcode', 'svg', 'png', 'url', 'encode'],
  },
  {
    id: 'qr-scan',
    path: '#/qr-scan',
    name: 'QR Scanner',
    shortName: 'QR Scan',
    description: 'Scan QR codes from live camera, uploaded images, drag-and-drop, or clipboard paste.',
    category: 'Encoding & QR',
    keywords: ['qr', 'scan', 'camera', 'webcam', 'barcode', 'decode', 'zxing'],
  },
  {
    id: 'hash',
    path: '#/hash',
    name: 'Hasher',
    shortName: 'Hasher',
    description: 'Compute and verify SHA-1 and SHA-256 digests for text or local files.',
    category: 'Cryptography',
    keywords: ['sha1', 'sha256', 'digest', 'checksum', 'verify', 'file'],
  },
  {
    id: 'encrypt',
    path: '#/encrypt',
    name: 'Password Encrypt',
    shortName: 'Encrypt',
    description: 'Encrypt and decrypt text or files with AES-256-GCM and PBKDF2-SHA256.',
    category: 'Cryptography',
    keywords: ['aes', 'gcm', 'pbkdf2', 'password', 'cipher', 'decrypt', 'file'],
  },
  {
    id: 'gpg',
    path: '#/gpg',
    name: 'GPG Encrypt & Sign',
    shortName: 'GPG',
    description: 'Encrypt messages with a PGP public key or create cleartext/detached signatures.',
    category: 'Cryptography',
    keywords: ['pgp', 'openpgp', 'gpg', 'sign', 'public key', 'private key', 'armored'],
  },
  {
    id: 'dice',
    path: '#/dice',
    name: 'Dice ⇒ Binary',
    shortName: 'Dice ⇒ Binary',
    description: 'Convert fair d6 rolls into unbiased binary, hex, and Base64 entropy.',
    category: 'Cryptography',
    keywords: ['dice', 'entropy', 'random', 'binary', 'hex', 'bits', 'd6'],
  },
  {
    id: 'base64',
    path: '#/base64',
    name: 'Base64',
    shortName: 'Base64',
    description: 'UTF-8 safe Base64 and URL-safe Base64 encoder/decoder for text and files.',
    category: 'Encoding & QR',
    keywords: ['base64', 'url-safe', 'utf8', 'encode', 'decode', 'data uri'],
  },
  {
    id: 'sqlite',
    path: '#/sqlite',
    name: 'SQLite Explorer',
    shortName: 'SQLite',
    description: 'Inspect schemas, browse tables, run SQL queries, and export CSV/JSON in a Web Worker.',
    category: 'Data & Notes',
    keywords: ['sql', 'sqlite', 'database', 'db', 'table', 'query', 'csv', 'json', 'wasm'],
  },
  {
    id: 'mob-target',
    path: '#/mob-target',
    name: 'Mob Target NN',
    shortName: 'Mob Target NN',
    description:
      'Pure-TypeScript neural network that ranks Aardwolf MUD mob-targeting keywords with per-token attention explanations.',
    category: 'MUD & AI',
    keywords: ['aardwolf', 'mud', 'mob', 'target', 'nn', 'neural', 'ai', 'lua', 'keyword'],
  },
];

export const TOOL_BY_ID: Record<Exclude<ToolRouteId, 'home'>, ToolMeta> = Object.fromEntries(
  TOOLS.map((t) => [t.id, t]),
) as Record<Exclude<ToolRouteId, 'home'>, ToolMeta>;

export function parseHashRoute(hash: string): ToolRouteId {
  const cleaned = hash.replace(/^#\/?/, '').split('?')[0].replace(/\/+$/, '').toLowerCase();
  if (!cleaned) return 'home';
  const match = TOOLS.find((t) => t.id === cleaned);
  return match ? match.id : 'home';
}
