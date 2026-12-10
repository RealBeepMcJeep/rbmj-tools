// @vitest-environment jsdom
import { describe, expect, it, beforeEach } from 'vitest';
import { base64ToBytes } from '../../src/lib/base64';
import { parseEnvelope } from '../../src/lib/crypto';
import { detectNoteLanguage } from '../../src/lib/notepadDetect';
import { renderSafeMarkdown } from '../../src/lib/notepadMarkdown';
import {
  createBlankNote,
  loadNotesFromStorage,
  lockNoteWithPassword,
  mergeUpsertNote,
  NOTEPAD_STORAGE_KEY,
  removeNotePassword,
  saveNotesToStorage,
  saveUnlockedProtectedNote,
  unlockNoteWithPassword,
} from '../../src/lib/notepadStorage';

const TEST_ITERATIONS = 100_000;

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe('Notepad storage, encryption, detection, XSS protection, and sync', () => {
  let memStorage: Storage;

  beforeEach(() => {
    memStorage = createMemoryStorage();
  });

  it('persists notes and enforces ZERO plaintext on disk when password-locked', async () => {
    const secretPhrase = 'ULTRA_SECRET_CANARY_991827';
    const note = createBlankNote('Secret Diary');
    note.content = secretPhrase;

    const { storedNote, session } = await lockNoteWithPassword(
      note,
      secretPhrase,
      'my-strong-pw',
      TEST_ITERATIONS,
    );
    saveNotesToStorage([storedNote], memStorage);

    const rawLocalStorage = memStorage.getItem(NOTEPAD_STORAGE_KEY) ?? '';
    expect(rawLocalStorage).not.toContain(secretPhrase);
    expect(storedNote.content).toBe('');
    expect(storedNote.locked).toBe(true);
    expect(storedNote.ciphertext).toBeTruthy();

    // Reload from disk and unlock
    const reloaded = loadNotesFromStorage(memStorage);
    expect(reloaded).toHaveLength(1);
    expect(reloaded[0].content).toBe('');

    const unlocked = await unlockNoteWithPassword(reloaded[0], 'my-strong-pw');
    expect(unlocked.plaintext).toBe(secretPhrase);

    // Re-save unlocked protected note with fresh random 12-byte IV
    const ivBefore = parseEnvelope(base64ToBytes(reloaded[0].ciphertext!)).iv;
    const updatedText = `${secretPhrase} + edited`;
    const resaved = await saveUnlockedProtectedNote(reloaded[0], updatedText, session);
    const ivAfter = parseEnvelope(base64ToBytes(resaved.ciphertext!)).iv;

    expect(ivAfter).not.toEqual(ivBefore);
    saveNotesToStorage([resaved], memStorage);
    const rawAfter = memStorage.getItem(NOTEPAD_STORAGE_KEY) ?? '';
    expect(rawAfter).not.toContain(secretPhrase);
    expect(rawAfter).not.toContain('edited');

    const unlockedAgain = await unlockNoteWithPassword(resaved, 'my-strong-pw');
    expect(unlockedAgain.plaintext).toBe(updatedText);

    // Remove password
    const unencrypted = removeNotePassword(resaved, updatedText);
    expect(unencrypted.locked).toBe(false);
    expect(unencrypted.ciphertext).toBeUndefined();
    expect(unencrypted.content).toBe(updatedText);
  });

  it('auto-detects Mermaid, Markdown, JSON, SQL, Python, and JavaScript accurately', () => {
    expect(detectNoteLanguage('flowchart LR\n  A[Start] --> B[End]')).toBe('mermaid');
    expect(detectNoteLanguage('sequenceDiagram\n  Alice->>Bob: Hi')).toBe('mermaid');
    expect(detectNoteLanguage('# Project Plan\n\n- [x] Ship app\n\nSee [docs](https://example.com)')).toBe(
      'markdown',
    );
    expect(detectNoteLanguage('{"name": "rbmj-tools", "local": true}')).toBe('json');
    expect(detectNoteLanguage('SELECT id, name FROM projects WHERE status = "active";')).toBe(
      'sql',
    );
    expect(
      detectNoteLanguage(
        'def fibonacci(n):\n    if n <= 1:\n        return n\n    return fibonacci(n - 1) + fibonacci(n - 2)\n',
      ),
    ).toBe('python');
    expect(
      detectNoteLanguage(
        'export function greet(name) {\n  const msg = `Hello, ${name}`;\n  console.log(msg);\n  return msg;\n}\n',
      ),
    ).toBe('javascript');
  });

  it('sanitizes XSS vectors and sets safe target/rel on external links in Markdown preview', () => {
    const hostile = `# Title

<script>window.__xss = true;</script>

<img src="x" onerror="alert(1)" />

[click me](javascript:alert(2))

<a href="javascript:alert(3)">evil link</a>

<a href="data:text/html,<script>alert(4)</script>">data link</a>

[Safe External](https://example.com/docs)

[Local Anchor](#section-1)

\`\`\`mermaid
flowchart LR
  A --> B
\`\`\`
`;
    const rendered = renderSafeMarkdown(hostile);
    expect(rendered.html).toContain('<h1>Title</h1>');
    expect(rendered.html).not.toContain('<script');
    expect(rendered.html).not.toContain('onerror');
    expect(rendered.html).not.toContain('javascript:');
    expect(rendered.html).not.toContain('data:text/html');
    expect(rendered.html).toMatch(
      /<a[^>]*href="https:\/\/example\.com\/docs"[^>]*target="_blank"[^>]*rel="noopener noreferrer"[^>]*>Safe External<\/a>/,
    );
    expect(rendered.html).toMatch(/<a href="#section-1">Local Anchor<\/a>/);
    expect(rendered.mermaidBlocks).toHaveLength(1);
    expect(rendered.mermaidBlocks[0].code).toContain('flowchart LR');
  });

  it('merges cross-tab note revisions monotonically and rejects lower-rev updates by reference', () => {
    const base = createBlankNote('Synced');
    base.rev = 2;
    base.updatedAt = 1000;
    base.content = 'v2';

    const list = [base];
    // Lower rev MUST be rejected even if updatedAt is newer, returning the exact same reference
    const stale = { ...base, rev: 1, updatedAt: 9999, content: 'v1-stale' };
    const afterStale = mergeUpsertNote(list, stale);
    expect(afterStale).toBe(list);
    expect(afterStale[0].content).toBe('v2');

    const newer = { ...base, rev: 3, updatedAt: 2000, content: 'v3' };
    const afterNewer = mergeUpsertNote(list, newer);
    expect(afterNewer).not.toBe(list);
    expect(afterNewer[0].content).toBe('v3');
    expect(afterNewer[0].rev).toBe(3);
  });
});
