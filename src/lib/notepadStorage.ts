import {
  DEFAULT_ITERATIONS,
  decryptWithKey,
  deriveKey,
  encryptWithKey,
  parseEnvelope,
  randomBytes,
  SALT_LENGTH,
} from './crypto';
import { base64ToBytes } from './base64';

export const NOTEPAD_STORAGE_KEY = 'rbmj-notepad-notes-v1';
export const NOTEPAD_ACTIVE_KEY = 'rbmj-notepad-active-v1';
export const NOTEPAD_SYNC_CHANNEL = 'rbmj-notepad-sync';

export type DetectedLanguage =
  | 'plaintext'
  | 'markdown'
  | 'mermaid'
  | 'javascript'
  | 'typescript'
  | 'python'
  | 'json'
  | 'html'
  | 'css'
  | 'sql'
  | 'bash'
  | 'yaml'
  | 'rust'
  | 'go'
  | 'cpp'
  | 'java'
  | 'xml'
  | 'diff';

export type NoteLanguageOption = 'auto' | DetectedLanguage;

export interface StoredNote {
  id: string;
  title: string;
  language: NoteLanguageOption;
  locked: boolean;
  /** Strictly empty string when locked === true. */
  content: string;
  /** Strictly present only when locked === true (AES-256-GCM RBMJ1 Base64 envelope). */
  ciphertext?: string;
  rev: number;
  createdAt: number;
  updatedAt: number;
}

export interface UnlockedKeySession {
  key: CryptoKey;
  salt: Uint8Array;
  iterations: number;
}

export type NotepadSyncMessage =
  | { tabId: string; type: 'note_upsert'; note: StoredNote }
  | { tabId: string; type: 'note_delete'; noteId: string; updatedAt: number }
  | { tabId: string; type: 'notes_replace'; notes: StoredNote[] };

export function createNoteId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `note-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createWelcomeNote(): StoredNote {
  const now = Date.now();
  return {
    id: createNoteId(),
    title: 'Welcome Note',
    language: 'auto',
    locked: false,
    content: `# Welcome to rbmj-tools Notepad

Everything here stays **100% local** in your browser.

- **Autosave & real-time cross-tab sync**: Open this page in two tabs and type — edits sync instantly.
- **Per-note password lock**: Lock any note with AES-256-GCM; zero plaintext is ever written to \`localStorage\`.
- **Syntax auto-detection**: Supports Markdown, Mermaid, JavaScript, TypeScript, Python, SQL, JSON, and more.

\`\`\`mermaid
flowchart LR
  Write[Write Note] --> Save[Autosave Local]
  Save --> Sync[Live Tab Sync]
  Save --> Lock[Optional AES-256-GCM Lock]
\`\`\`
`,
    rev: 1,
    createdAt: now,
    updatedAt: now,
  };
}

export function createBlankNote(title = 'Untitled Note'): StoredNote {
  const now = Date.now();
  return {
    id: createNoteId(),
    title,
    language: 'auto',
    locked: false,
    content: '',
    rev: 1,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Enforces the zero-plaintext-on-disk invariant for locked notes.
 */
export function sanitizeNoteForDisk(note: StoredNote): StoredNote {
  if (note.locked) {
    return {
      id: note.id,
      title: note.title,
      language: note.language,
      locked: true,
      content: '',
      ciphertext: note.ciphertext ?? '',
      rev: note.rev,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
    };
  }
  return {
    id: note.id,
    title: note.title,
    language: note.language,
    locked: false,
    content: note.content,
    rev: note.rev,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
  };
}

export function loadNotesFromStorage(storage: Storage = window.localStorage): StoredNote[] {
  try {
    const raw = storage.getItem(NOTEPAD_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is StoredNote =>
          item &&
          typeof item === 'object' &&
          typeof item.id === 'string' &&
          typeof item.title === 'string',
      )
      .map((item) =>
        sanitizeNoteForDisk({
          id: item.id,
          title: item.title,
          language: (item.language as NoteLanguageOption) || 'auto',
          locked: Boolean(item.locked),
          content: typeof item.content === 'string' ? item.content : '',
          ciphertext: typeof item.ciphertext === 'string' ? item.ciphertext : undefined,
          rev: typeof item.rev === 'number' ? item.rev : 1,
          createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
          updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now(),
        }),
      );
  } catch {
    return [];
  }
}

export function saveNotesToStorage(
  notes: StoredNote[],
  storage: Storage = window.localStorage,
): void {
  const sanitized = notes.map(sanitizeNoteForDisk);
  storage.setItem(NOTEPAD_STORAGE_KEY, JSON.stringify(sanitized));
}

export async function lockNoteWithPassword(
  note: StoredNote,
  plaintext: string,
  password: string,
  iterations: number = DEFAULT_ITERATIONS,
): Promise<{ storedNote: StoredNote; session: UnlockedKeySession }> {
  if (!password) {
    throw new Error('Password is required to lock a note.');
  }
  const salt = randomBytes(SALT_LENGTH);
  const key = await deriveKey(password, salt, iterations);
  const ciphertext = await encryptWithKey(key, salt, iterations, plaintext);
  const storedNote = sanitizeNoteForDisk({
    ...note,
    locked: true,
    content: '',
    ciphertext,
    rev: note.rev + 1,
    updatedAt: Date.now(),
  });
  return {
    storedNote,
    session: { key, salt, iterations },
  };
}

export async function unlockNoteWithPassword(
  note: StoredNote,
  password: string,
): Promise<{ plaintext: string; session: UnlockedKeySession }> {
  if (!note.locked || !note.ciphertext) {
    throw new Error('Note is not password-protected.');
  }
  if (!password) {
    throw new Error('Enter password to unlock.');
  }
  const rawEnvelope = base64ToBytes(note.ciphertext);
  const header = parseEnvelope(rawEnvelope);
  const key = await deriveKey(password, header.salt, header.iterations);
  const plaintext = await decryptWithKey(key, note.ciphertext);
  return {
    plaintext,
    session: {
      key,
      salt: header.salt,
      iterations: header.iterations,
    },
  };
}

export async function saveUnlockedProtectedNote(
  note: StoredNote,
  plaintext: string,
  session: UnlockedKeySession,
): Promise<StoredNote> {
  const ciphertext = await encryptWithKey(
    session.key,
    session.salt,
    session.iterations,
    plaintext,
  );
  return sanitizeNoteForDisk({
    ...note,
    locked: true,
    content: '',
    ciphertext,
    rev: note.rev + 1,
    updatedAt: Date.now(),
  });
}

export function removeNotePassword(note: StoredNote, plaintext: string): StoredNote {
  return sanitizeNoteForDisk({
    ...note,
    locked: false,
    content: plaintext,
    ciphertext: undefined,
    rev: note.rev + 1,
    updatedAt: Date.now(),
  });
}

export function shouldAcceptRemoteNote(local: StoredNote | undefined, remote: StoredNote): boolean {
  if (!local) return true;
  if (remote.rev !== local.rev) return remote.rev > local.rev;
  return remote.updatedAt > local.updatedAt;
}

export function mergeUpsertNote(notes: StoredNote[], incoming: StoredNote): StoredNote[] {
  const clean = sanitizeNoteForDisk(incoming);
  const idx = notes.findIndex((n) => n.id === clean.id);
  if (idx === -1) {
    return [clean, ...notes];
  }
  if (!shouldAcceptRemoteNote(notes[idx], clean)) {
    return notes;
  }
  const copy = notes.slice();
  copy[idx] = clean;
  return copy;
}

export function exportNotesBackupJson(notes: StoredNote[]): string {
  return JSON.stringify(
    {
      format: 'rbmj-notepad-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      notes: notes.map(sanitizeNoteForDisk),
    },
    null,
    2,
  );
}

export function parseNotesBackupJson(rawJson: string): StoredNote[] {
  const parsed = JSON.parse(rawJson);
  const list = Array.isArray(parsed) ? parsed : parsed?.notes;
  if (!Array.isArray(list)) {
    throw new Error('Invalid backup file: expected a notes array.');
  }
  return list
    .filter(
      (n): n is StoredNote =>
        n && typeof n === 'object' && typeof n.id === 'string' && typeof n.title === 'string',
    )
    .map((n) =>
      sanitizeNoteForDisk({
        id: n.id,
        title: n.title,
        language: (n.language as NoteLanguageOption) || 'auto',
        locked: Boolean(n.locked),
        content: typeof n.content === 'string' ? n.content : '',
        ciphertext: typeof n.ciphertext === 'string' ? n.ciphertext : undefined,
        rev: typeof n.rev === 'number' ? n.rev : 1,
        createdAt: typeof n.createdAt === 'number' ? n.createdAt : Date.now(),
        updatedAt: typeof n.updatedAt === 'number' ? n.updatedAt : Date.now(),
      }),
    );
}
