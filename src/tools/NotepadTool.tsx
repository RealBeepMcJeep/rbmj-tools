import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import { Compartment } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import '../styles/hljs.css';
import {
  IconDownload,
  IconLock,
  IconPlus,
  IconTrash,
  IconUnlock,
  ToolIcon,
} from '../components/Icons';
import { decryptWithKey } from '../lib/crypto';
import { downloadText } from '../lib/download';
import {
  detectNoteLanguage,
  LANGUAGE_LABELS,
  LANGUAGE_OPTIONS,
} from '../lib/notepadDetect';
import { renderSafeMarkdown } from '../lib/notepadMarkdown';
import {
  createBlankNote,
  createWelcomeNote,
  exportNotesBackupJson,
  loadNotesFromStorage,
  lockNoteWithPassword,
  mergeUpsertNote,
  NOTEPAD_ACTIVE_KEY,
  NOTEPAD_STORAGE_KEY,
  NOTEPAD_SYNC_CHANNEL,
  parseNotesBackupJson,
  removeNotePassword,
  saveNotesToStorage,
  saveUnlockedProtectedNote,
  unlockNoteWithPassword,
  type DetectedLanguage,
  type NoteLanguageOption,
  type NotepadSyncMessage,
  type StoredNote,
  type UnlockedKeySession,
} from '../lib/notepadStorage';
import { useTheme } from '../lib/themeContext';
import {
  applyRemoteTextPreservingSelection,
  createBaseEditorState,
  createEditorTheme,
  loadLanguageExtension,
  type EditorCompartments,
} from './notepadCodeMirror';

const MermaidPreview = lazy(() => import('./MermaidPreview'));

type ViewMode = 'edit' | 'split' | 'preview';

function getInitialNotes(): StoredNote[] {
  const existing = loadNotesFromStorage();
  if (existing.length > 0) return existing;
  const welcome = createWelcomeNote();
  saveNotesToStorage([welcome]);
  return [welcome];
}

function formatShortTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function MarkdownPreviewPane({
  source,
  theme,
}: {
  source: string;
  theme: 'dark' | 'light';
}) {
  const rendered = useMemo(() => renderSafeMarkdown(source), [source]);

  // Split HTML around mermaid slots so fenced ```mermaid blocks render as live Mermaid diagrams
  const segments = useMemo(() => {
    if (rendered.mermaidBlocks.length === 0) {
      return [{ type: 'html' as const, html: rendered.html }];
    }
    const parts: Array<
      { type: 'html'; html: string } | { type: 'mermaid'; id: string; code: string }
    > = [];
    const regex = /<div[^>]*data-mermaid-id="([^"]+)"[^>]*><\/div>/g;
    let lastIdx = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(rendered.html)) !== null) {
      if (match.index > lastIdx) {
        parts.push({ type: 'html', html: rendered.html.slice(lastIdx, match.index) });
      }
      const block = rendered.mermaidBlocks.find((b) => b.id === match![1]);
      if (block) {
        parts.push({ type: 'mermaid', id: block.id, code: block.code });
      }
      lastIdx = match.index + match[0].length;
    }
    if (lastIdx < rendered.html.length) {
      parts.push({ type: 'html', html: rendered.html.slice(lastIdx) });
    }
    return parts;
  }, [rendered]);

  return (
    <div className="markdown-body" data-testid="markdown-preview">
      {segments.map((seg, i) =>
        seg.type === 'html' ? (
          <div key={i} dangerouslySetInnerHTML={{ __html: seg.html }} />
        ) : (
          <Suspense
            key={seg.id}
            fallback={<div style={{ color: 'var(--text-secondary)' }}>Loading diagram...</div>}
          >
            <MermaidPreview code={seg.code} theme={theme} compact />
          </Suspense>
        ),
      )}
    </div>
  );
}

export default function NotepadTool() {
  const { resolved: theme } = useTheme();
  const tabIdRef = useRef<string>(
    `tab-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
  );

  const [notes, setNotes] = useState<StoredNote[]>(() => getInitialNotes());
  const notesRef = useRef<StoredNote[]>(notes);
  notesRef.current = notes;

  const [activeId, setActiveId] = useState<string>(() => {
    try {
      const saved = window.localStorage.getItem(NOTEPAD_ACTIVE_KEY);
      if (saved && notesRef.current.some((n) => n.id === saved)) return saved;
    } catch {
      // ignore
    }
    return notesRef.current[0]?.id ?? '';
  });
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;

  const [searchFilter, setSearchFilter] = useState('');
  const [wordWrap, setWordWrap] = useState(true);
  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved');
  const [statusError, setStatusError] = useState<string | null>(null);

  // RAM-only cache of unlocked sessions (CryptoKey + salt + iterations) and unlocked plaintext
  const unlockedSessionsRef = useRef<Map<string, UnlockedKeySession>>(new Map());
  const [unlockedPlaintexts, setUnlockedPlaintexts] = useState<Record<string, string>>({});
  const unlockedPlaintextsRef = useRef(unlockedPlaintexts);
  unlockedPlaintextsRef.current = unlockedPlaintexts;

  // Live text currently in editor for active unlocked note
  const activeNote = useMemo(
    () => notes.find((n) => n.id === activeId) ?? notes[0] ?? null,
    [notes, activeId],
  );
  const isLockedView = Boolean(
    activeNote && activeNote.locked && !(activeNote.id in unlockedPlaintexts),
  );
  const currentText = activeNote
    ? activeNote.locked
      ? (unlockedPlaintexts[activeNote.id] ?? '')
      : activeNote.content
    : '';

  const [liveDocText, setLiveDocText] = useState(currentText);
  const [detectedLang, setDetectedLang] = useState<DetectedLanguage>(() =>
    detectNoteLanguage(currentText),
  );

  const effectiveLang: DetectedLanguage =
    activeNote?.language && activeNote.language !== 'auto'
      ? activeNote.language
      : detectedLang;

  const supportsPreview = effectiveLang === 'markdown' || effectiveLang === 'mermaid';

  const [viewMode, setViewMode] = useState<ViewMode>(() =>
    typeof window !== 'undefined' && window.innerWidth >= 900 ? 'split' : 'edit',
  );
  const prevSupportsPreviewRef = useRef(supportsPreview);
  useEffect(() => {
    if (supportsPreview && !prevSupportsPreviewRef.current) {
      setViewMode(window.innerWidth >= 900 ? 'split' : 'edit');
    }
    prevSupportsPreviewRef.current = supportsPreview;
  }, [supportsPreview]);

  // Password modals
  const [unlockPassword, setUnlockPassword] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlockBusy, setUnlockBusy] = useState(false);

  const [lockModalMode, setLockModalMode] = useState<'set' | 'change' | 'remove' | null>(null);
  const [modalPassword, setModalPassword] = useState('');
  const [modalConfirm, setModalConfirm] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalBusy, setModalBusy] = useState(false);

  // Sync channel ref & per-note autosave queues
  const channelRef = useRef<BroadcastChannel | null>(null);
  const saveTimersRef = useRef<Map<string, number>>(new Map());
  const pendingSavesRef = useRef<Map<string, string>>(new Map());
  const suppressEditorChangeRef = useRef(false);
  const [docResetNonce, setDocResetNonce] = useState(0);

  // CodeMirror refs
  const editorHostRef = useRef<HTMLDivElement | null>(null);
  const editorViewRef = useRef<EditorView | null>(null);
  const compartmentsRef = useRef<EditorCompartments>({
    theme: new Compartment(),
    language: new Compartment(),
    wrapping: new Compartment(),
  });

  const postSync = useCallback((msg: NotepadSyncMessage) => {
    try {
      channelRef.current?.postMessage(msg);
    } catch {
      // BroadcastChannel may be unavailable in some environments
    }
  }, []);

  const persistNotes = useCallback((nextNotes: StoredNote[]) => {
    notesRef.current = nextNotes;
    setNotes(nextNotes);
    try {
      saveNotesToStorage(nextNotes);
    } catch {
      setStatusError('Failed to save to localStorage (quota may be full).');
    }
  }, []);

  useEffect(() => {
    try {
      if (activeId) window.localStorage.setItem(NOTEPAD_ACTIVE_KEY, activeId);
    } catch {
      // ignore
    }
  }, [activeId]);

  const cancelPendingSave = useCallback((noteId: string) => {
    const timer = saveTimersRef.current.get(noteId);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      saveTimersRef.current.delete(noteId);
    }
    pendingSavesRef.current.delete(noteId);
    if (pendingSavesRef.current.size === 0) {
      setSaveState('saved');
    }
  }, []);

  const flushNoteSave = useCallback(
    (noteId: string) => {
      const timer = saveTimersRef.current.get(noteId);
      if (timer !== undefined) {
        window.clearTimeout(timer);
        saveTimersRef.current.delete(noteId);
      }
      const nextText = pendingSavesRef.current.get(noteId);
      if (nextText === undefined) return;
      pendingSavesRef.current.delete(noteId);

      const target = notesRef.current.find((n) => n.id === noteId);
      if (!target) {
        if (pendingSavesRef.current.size === 0) setSaveState('saved');
        return;
      }

      if (!target.locked) {
        // Synchronous flush for plaintext notes (safe on pagehide/unmount/switch)
        const updated: StoredNote = {
          ...target,
          content: nextText,
          rev: target.rev + 1,
          updatedAt: Date.now(),
        };
        const nextList = notesRef.current.map((n) => (n.id === noteId ? updated : n));
        persistNotes(nextList);
        postSync({ tabId: tabIdRef.current, type: 'note_upsert', note: updated });
        if (pendingSavesRef.current.size === 0) setSaveState('saved');
        setStatusError(null);
        return;
      }

      const session = unlockedSessionsRef.current.get(noteId);
      if (!session) {
        if (pendingSavesRef.current.size === 0) setSaveState('saved');
        return;
      }
      setUnlockedPlaintexts((curr) => ({ ...curr, [noteId]: nextText }));
      void saveUnlockedProtectedNote(target, nextText, session)
        .then((updated) => {
          // Only commit if note wasn't replaced/locked out from under us
          const latest = notesRef.current.find((n) => n.id === noteId);
          if (!latest || !latest.locked || !unlockedSessionsRef.current.has(noteId)) {
            return;
          }
          const nextList = notesRef.current.map((n) => (n.id === noteId ? updated : n));
          persistNotes(nextList);
          postSync({ tabId: tabIdRef.current, type: 'note_upsert', note: updated });
          setStatusError(null);
        })
        .catch((err) => {
          setStatusError(err instanceof Error ? err.message : 'Autosave failed.');
        })
        .finally(() => {
          if (pendingSavesRef.current.size === 0) setSaveState('saved');
        });
    },
    [persistNotes, postSync],
  );

  const flushAllPendingSaves = useCallback(() => {
    const ids = Array.from(pendingSavesRef.current.keys());
    for (const id of ids) {
      flushNoteSave(id);
    }
  }, [flushNoteSave]);

  const evictSessionsForIds = useCallback(
    (ids: Iterable<string>) => {
      const idList = Array.from(ids);
      if (idList.length === 0) return;
      for (const id of idList) {
        cancelPendingSave(id);
        unlockedSessionsRef.current.delete(id);
      }
      setUnlockedPlaintexts((curr) => {
        let changed = false;
        const copy = { ...curr };
        for (const id of idList) {
          if (id in copy) {
            delete copy[id];
            changed = true;
          }
        }
        return changed ? copy : curr;
      });
    },
    [cancelPendingSave],
  );

  // Apply remote note update cleanly (from BroadcastChannel or storage event)
  const handleRemoteNoteUpsert = useCallback(
    async (incoming: StoredNote) => {
      const merged = mergeUpsertNote(notesRef.current, incoming);
      // Bail out early when mergeUpsertNote rejects a stale/lower-rev remote update
      if (merged === notesRef.current) {
        return;
      }

      cancelPendingSave(incoming.id);
      notesRef.current = merged;
      setNotes(merged);

      // If this note is protected and currently unlocked in RAM in this tab, decrypt incoming ciphertext live!
      if (incoming.locked) {
        const session = unlockedSessionsRef.current.get(incoming.id);
        if (session && incoming.ciphertext) {
          try {
            const decrypted = await decryptWithKey(session.key, incoming.ciphertext);
            setUnlockedPlaintexts((curr) => ({ ...curr, [incoming.id]: decrypted }));
            if (incoming.id === activeIdRef.current && editorViewRef.current) {
              suppressEditorChangeRef.current = true;
              applyRemoteTextPreservingSelection(editorViewRef.current, decrypted);
              suppressEditorChangeRef.current = false;
              setLiveDocText(decrypted);
            }
          } catch {
            // Password changed in another tab -> lock this tab cleanly
            unlockedSessionsRef.current.delete(incoming.id);
            setUnlockedPlaintexts((curr) => {
              const copy = { ...curr };
              delete copy[incoming.id];
              return copy;
            });
          }
        }
      } else {
        // Note was unlocked/unprotected or updated as plaintext
        if (incoming.id in unlockedPlaintextsRef.current) {
          unlockedSessionsRef.current.delete(incoming.id);
          setUnlockedPlaintexts((curr) => {
            const copy = { ...curr };
            delete copy[incoming.id];
            return copy;
          });
        }
        if (incoming.id === activeIdRef.current && editorViewRef.current) {
          suppressEditorChangeRef.current = true;
          applyRemoteTextPreservingSelection(editorViewRef.current, incoming.content);
          suppressEditorChangeRef.current = false;
          setLiveDocText(incoming.content);
        }
      }
    },
    [cancelPendingSave],
  );

  // BroadcastChannel + storage event real-time cross-tab sync
  useEffect(() => {
    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      bc = new BroadcastChannel(NOTEPAD_SYNC_CHANNEL);
      channelRef.current = bc;
      bc.onmessage = (event: MessageEvent<NotepadSyncMessage>) => {
        const msg = event.data;
        if (!msg || msg.tabId === tabIdRef.current) return;
        if (msg.type === 'note_upsert') {
          void handleRemoteNoteUpsert(msg.note);
        } else if (msg.type === 'note_delete') {
          cancelPendingSave(msg.noteId);
          const remaining = notesRef.current.filter((n) => n.id !== msg.noteId);
          notesRef.current = remaining;
          setNotes(remaining);
          unlockedSessionsRef.current.delete(msg.noteId);
          setUnlockedPlaintexts((curr) => {
            const copy = { ...curr };
            delete copy[msg.noteId];
            return copy;
          });
          if (activeIdRef.current === msg.noteId) {
            setActiveId(remaining[0]?.id ?? '');
          }
        } else if (msg.type === 'notes_replace') {
          // Evict RAM sessions & pending saves for all replaced or removed note IDs
          const idsToEvict = new Set<string>();
          for (const existing of notesRef.current) idsToEvict.add(existing.id);
          for (const incoming of msg.notes) idsToEvict.add(incoming.id);
          evictSessionsForIds(idsToEvict);

          notesRef.current = msg.notes;
          setNotes(msg.notes);
          if (!msg.notes.some((n) => n.id === activeIdRef.current)) {
            setActiveId(msg.notes[0]?.id ?? '');
          }
          // Force CodeMirror editor to remount cleanly with replaced note state
          setDocResetNonce((n) => n + 1);
        }
      };
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key !== NOTEPAD_STORAGE_KEY || !e.newValue) return;
      const incomingList = loadNotesFromStorage();
      const incomingIds = new Set(incomingList.map((n) => n.id));
      const deletedIds = notesRef.current
        .filter((n) => !incomingIds.has(n.id))
        .map((n) => n.id);
      if (deletedIds.length > 0) {
        evictSessionsForIds(deletedIds);
      }
      const withoutDeleted = notesRef.current.filter((n) => incomingIds.has(n.id));
      notesRef.current = withoutDeleted;
      setNotes(withoutDeleted);
      for (const item of incomingList) {
        void handleRemoteNoteUpsert(item);
      }
    };
    window.addEventListener('storage', onStorage);

    return () => {
      window.removeEventListener('storage', onStorage);
      bc?.close();
      channelRef.current = null;
    };
  }, [cancelPendingSave, evictSessionsForIds, handleRemoteNoteUpsert]);

  // Per-note debounced autosave (~150 ms)
  const scheduleSave = useCallback(
    (noteId: string, nextText: string) => {
      setSaveState('saving');
      pendingSavesRef.current.set(noteId, nextText);
      const existingTimer = saveTimersRef.current.get(noteId);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
      }
      const timer = window.setTimeout(() => {
        flushNoteSave(noteId);
      }, 150);
      saveTimersRef.current.set(noteId, timer);
    },
    [flushNoteSave],
  );

  // Flush pending saves on unmount, pagehide, and tab hide
  useEffect(() => {
    const onPageHide = () => {
      flushAllPendingSaves();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushAllPendingSaves();
      }
    };
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      flushAllPendingSaves();
    };
  }, [flushAllPendingSaves]);

  // Mount/re-mount CodeMirror when switching active note, unlocking/locking, or after backup replace
  const activeNoteId = activeNote?.id ?? '';
  useEffect(() => {
    const host = editorHostRef.current;
    if (!host || !activeNote || isLockedView) {
      editorViewRef.current?.destroy();
      editorViewRef.current = null;
      return;
    }

    const initialDoc = activeNote.locked
      ? (unlockedPlaintextsRef.current[activeNote.id] ?? '')
      : activeNote.content;

    setLiveDocText(initialDoc);

    const state = createBaseEditorState(
      initialDoc,
      theme,
      wordWrap,
      compartmentsRef.current,
      (nextDoc) => {
        if (suppressEditorChangeRef.current) return;
        setLiveDocText(nextDoc);
        scheduleSave(activeNote.id, nextDoc);
      },
    );

    const view = new EditorView({ state, parent: host });
    editorViewRef.current = view;

    return () => {
      view.destroy();
      if (editorViewRef.current === view) {
        editorViewRef.current = null;
      }
    };
    // Intentionally recreate editor when switching note, changing lock view, or replacing via import/sync
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeNoteId, isLockedView, docResetNonce]);

  // Update CodeMirror theme compartment smoothly
  useEffect(() => {
    const view = editorViewRef.current;
    if (!view) return;
    view.dispatch({
      effects: compartmentsRef.current.theme.reconfigure(createEditorTheme(theme)),
    });
  }, [theme]);

  // Update CodeMirror line wrapping compartment smoothly
  useEffect(() => {
    const view = editorViewRef.current;
    if (!view) return;
    view.dispatch({
      effects: compartmentsRef.current.wrapping.reconfigure(
        wordWrap ? EditorView.lineWrapping : [],
      ),
    });
  }, [wordWrap]);

  // Debounced language auto-detection when set to 'auto'
  useEffect(() => {
    if (!activeNote || activeNote.language !== 'auto' || isLockedView) return;
    const timer = window.setTimeout(() => {
      setDetectedLang(detectNoteLanguage(liveDocText));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [liveDocText, activeNote, isLockedView]);

  // Dynamically load CodeMirror language extension for effectiveLang
  useEffect(() => {
    const view = editorViewRef.current;
    if (!view || isLockedView) return;
    let active = true;
    loadLanguageExtension(effectiveLang)
      .then((ext) => {
        if (!active || editorViewRef.current !== view) return;
        view.dispatch({
          effects: compartmentsRef.current.language.reconfigure(ext),
        });
      })
      .catch(() => {
        // Fallback to plaintext silently
      });
    return () => {
      active = false;
    };
  }, [effectiveLang, activeNoteId, isLockedView]);

  // Note CRUD actions
  const selectNote = (noteId: string) => {
    if (activeIdRef.current && activeIdRef.current !== noteId) {
      flushNoteSave(activeIdRef.current);
    }
    setActiveId(noteId);
    setUnlockPassword('');
    setUnlockError(null);
  };

  const handleNewNote = () => {
    flushAllPendingSaves();
    const n = createBlankNote(`Note ${notesRef.current.length + 1}`);
    const next = [n, ...notesRef.current];
    persistNotes(next);
    postSync({ tabId: tabIdRef.current, type: 'note_upsert', note: n });
    setActiveId(n.id);
    setUnlockPassword('');
    setUnlockError(null);
  };

  const handleRename = (newTitle: string) => {
    if (!activeNote) return;
    if (pendingSavesRef.current.has(activeNote.id)) {
      flushNoteSave(activeNote.id);
    }
    const latest = notesRef.current.find((n) => n.id === activeNote.id) ?? activeNote;
    const updated: StoredNote = {
      ...latest,
      title: newTitle,
      rev: latest.rev + 1,
      updatedAt: Date.now(),
    };
    const next = notesRef.current.map((n) => (n.id === activeNote.id ? updated : n));
    persistNotes(next);
    postSync({ tabId: tabIdRef.current, type: 'note_upsert', note: updated });
  };

  const handleLanguageChange = (lang: NoteLanguageOption) => {
    if (!activeNote) return;
    if (pendingSavesRef.current.has(activeNote.id)) {
      flushNoteSave(activeNote.id);
    }
    const latest = notesRef.current.find((n) => n.id === activeNote.id) ?? activeNote;
    const updated: StoredNote = {
      ...latest,
      language: lang,
      rev: latest.rev + 1,
      updatedAt: Date.now(),
    };
    const next = notesRef.current.map((n) => (n.id === activeNote.id ? updated : n));
    persistNotes(next);
    postSync({ tabId: tabIdRef.current, type: 'note_upsert', note: updated });
  };

  const handleDeleteNote = (note: StoredNote) => {
    if (!window.confirm(`Delete "${note.title || 'Untitled Note'}"? This cannot be undone.`)) {
      return;
    }
    cancelPendingSave(note.id);
    const remaining = notesRef.current.filter((n) => n.id !== note.id);
    unlockedSessionsRef.current.delete(note.id);
    setUnlockedPlaintexts((curr) => {
      const copy = { ...curr };
      delete copy[note.id];
      return copy;
    });
    if (remaining.length === 0) {
      const fresh = createBlankNote('Scratch Note');
      persistNotes([fresh]);
      postSync({ tabId: tabIdRef.current, type: 'notes_replace', notes: [fresh] });
      setActiveId(fresh.id);
    } else {
      persistNotes(remaining);
      postSync({
        tabId: tabIdRef.current,
        type: 'note_delete',
        noteId: note.id,
        updatedAt: Date.now(),
      });
      if (activeId === note.id) setActiveId(remaining[0].id);
    }
  };

  // Unlock a locked note into RAM
  const handleUnlock = async () => {
    if (!activeNote) return;
    setUnlockError(null);
    setUnlockBusy(true);
    try {
      const { plaintext, session } = await unlockNoteWithPassword(activeNote, unlockPassword);
      unlockedSessionsRef.current.set(activeNote.id, session);
      setUnlockedPlaintexts((curr) => ({ ...curr, [activeNote.id]: plaintext }));
      setLiveDocText(plaintext);
      setUnlockPassword('');
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : 'Wrong password or corrupted ciphertext.');
    } finally {
      setUnlockBusy(false);
    }
  };

  // Lock Now (flush any unsaved edits while session is alive, then evict RAM session & plaintext)
  const handleLockNow = async () => {
    if (!activeNote || !activeNote.locked) return;
    const noteId = activeNote.id;
    const pendingText = pendingSavesRef.current.get(noteId);
    cancelPendingSave(noteId);
    if (pendingText !== undefined) {
      const session = unlockedSessionsRef.current.get(noteId);
      if (session) {
        try {
          const updated = await saveUnlockedProtectedNote(activeNote, pendingText, session);
          const nextList = notesRef.current.map((n) => (n.id === noteId ? updated : n));
          persistNotes(nextList);
          postSync({ tabId: tabIdRef.current, type: 'note_upsert', note: updated });
        } catch {
          // Proceed with locking even if persistence failed
        }
      }
    }
    unlockedSessionsRef.current.delete(noteId);
    setUnlockedPlaintexts((curr) => {
      const copy = { ...curr };
      delete copy[noteId];
      return copy;
    });
    setLiveDocText('');
    setUnlockPassword('');
    setUnlockError(null);
  };

  // Submit Set / Change / Remove password modal
  const handlePasswordModalSubmit = async () => {
    if (!activeNote || !lockModalMode) return;
    setModalError(null);

    if (lockModalMode === 'set' || lockModalMode === 'change') {
      if (!modalPassword) {
        setModalError('Enter a password.');
        return;
      }
      if (modalPassword !== modalConfirm) {
        setModalError('Passwords do not match.');
        return;
      }
      cancelPendingSave(activeNote.id);
      setModalBusy(true);
      try {
        const plain = editorViewRef.current
          ? editorViewRef.current.state.doc.toString()
          : liveDocText;
        const { storedNote, session } = await lockNoteWithPassword(
          activeNote,
          plain,
          modalPassword,
        );
        unlockedSessionsRef.current.set(activeNote.id, session);
        setUnlockedPlaintexts((curr) => ({ ...curr, [activeNote.id]: plain }));
        const next = notesRef.current.map((n) => (n.id === activeNote.id ? storedNote : n));
        persistNotes(next);
        postSync({ tabId: tabIdRef.current, type: 'note_upsert', note: storedNote });
        setLockModalMode(null);
        setModalPassword('');
        setModalConfirm('');
      } catch (err) {
        setModalError(err instanceof Error ? err.message : 'Failed to lock note.');
      } finally {
        setModalBusy(false);
      }
    } else if (lockModalMode === 'remove') {
      cancelPendingSave(activeNote.id);
      const plain = editorViewRef.current
        ? editorViewRef.current.state.doc.toString()
        : liveDocText;
      const updated = removeNotePassword(activeNote, plain);
      unlockedSessionsRef.current.delete(activeNote.id);
      setUnlockedPlaintexts((curr) => {
        const copy = { ...curr };
        delete copy[activeNote.id];
        return copy;
      });
      const next = notesRef.current.map((n) => (n.id === activeNote.id ? updated : n));
      persistNotes(next);
      postSync({ tabId: tabIdRef.current, type: 'note_upsert', note: updated });
      setLockModalMode(null);
      setModalPassword('');
      setModalConfirm('');
    }
  };

  const handleExportBackup = () => {
    flushAllPendingSaves();
    const json = exportNotesBackupJson(notesRef.current);
    downloadText(json, 'rbmj-notepad-backup.json', 'application/json;charset=utf-8');
  };

  const handleImportBackup = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const imported = parseNotesBackupJson(await f.text());
      if (imported.length === 0) {
        setStatusError('Backup contained no valid notes.');
        return;
      }
      // Evict RAM sessions, plaintexts, and pending saves for all replaced note IDs before merge
      const replacedIds = imported.map((n) => n.id);
      evictSessionsForIds(replacedIds);

      // Flush any pending saves for non-replaced notes so nothing is dropped
      flushAllPendingSaves();

      // Merge imported notes by ID (prefer imported)
      const byId = new Map<string, StoredNote>();
      for (const n of notesRef.current) byId.set(n.id, n);
      for (const n of imported) byId.set(n.id, n);
      const merged = Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
      persistNotes(merged);
      postSync({ tabId: tabIdRef.current, type: 'notes_replace', notes: merged });
      setActiveId(imported[0].id);
      // Force mounted CodeMirror editor to remount cleanly with imported note state
      setDocResetNonce((n) => n + 1);
      setUnlockPassword('');
      setUnlockError(null);
      setStatusError(null);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Failed to import backup JSON.');
    } finally {
      e.target.value = '';
    }
  };

  const filteredNotes = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    const sorted = [...notes].sort((a, b) => b.updatedAt - a.updatedAt);
    if (!q) return sorted;
    return sorted.filter(
      (n) =>
        n.title.toLowerCase().includes(q) ||
        (!n.locked && n.content.toLowerCase().includes(q)),
    );
  }, [notes, searchFilter]);

  const effectiveViewMode: ViewMode = supportsPreview ? viewMode : 'edit';

  return (
    <div className="stack" style={{ gap: 10, flex: 1, minHeight: 0 }}>
      <div className="row-between">
        <div className="row" style={{ gap: 10 }}>
          <h1 className="tool-title" style={{ fontSize: 19 }}>
            <ToolIcon id="notepad" size={20} />
            Notepad
          </h1>
          <span className={`badge ${saveState === 'saving' ? 'badge-accent' : 'badge-success'}`}>
            {saveState === 'saving' ? 'Saving...' : 'Saved'}
          </span>
        </div>

        <div className="row">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            data-testid="notepad-new-btn"
            onClick={handleNewNote}
          >
            <IconPlus />
            <span>New Note</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleExportBackup}
          >
            <IconDownload />
            <span>Export JSON</span>
          </button>
          <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
            Import JSON
            <input
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={(e) => void handleImportBackup(e)}
            />
          </label>
        </div>
      </div>

      {statusError && <div className="alert alert-error">{statusError}</div>}

      <div className="notepad-shell">
        <aside className="notepad-list-panel" aria-label="Notes list">
          <div style={{ padding: 8, borderBottom: '1px solid var(--border-muted)' }}>
            <input
              type="search"
              className="input"
              placeholder="Search notes..."
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
              aria-label="Search notes"
            />
          </div>
          <div className="notepad-list-scroll">
            {filteredNotes.map((note) => (
              <button
                key={note.id}
                type="button"
                className={`note-item${note.id === activeNote?.id ? ' active' : ''}`}
                data-testid={`note-item-${note.id}`}
                onClick={() => selectNote(note.id)}
              >
                <div className="row-between" style={{ width: '100%' }}>
                  <span
                    style={{
                      fontWeight: 600,
                      fontSize: 13,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {note.locked ? '🔒 ' : ''}
                    {note.title || 'Untitled Note'}
                  </span>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)', flexShrink: 0 }}>
                    {formatShortTime(note.updatedAt)}
                  </span>
                </div>
                <div className="row-between" style={{ width: '100%' }}>
                  <span className="badge" style={{ fontSize: 10.5, padding: '1px 6px' }}>
                    {LANGUAGE_LABELS[note.language] ?? note.language}
                  </span>
                  {note.locked && (
                    <span style={{ fontSize: 10.5, color: 'var(--warning)' }}>
                      {note.id in unlockedPlaintexts ? 'Unlocked' : 'Locked'}
                    </span>
                  )}
                </div>
              </button>
            ))}
          </div>
        </aside>

        <section className="notepad-editor-panel">
          {activeNote ? (
            <>
              <div className="notepad-toolbar">
                <input
                  type="text"
                  className="input"
                  style={{ width: 200, flex: '1 1 160px', fontWeight: 600 }}
                  aria-label="Note title"
                  data-testid="notepad-title-input"
                  value={activeNote.title}
                  onChange={(e) => handleRename(e.target.value)}
                  placeholder="Note title..."
                />

                <div className="row" style={{ gap: 6 }}>
                  <select
                    className="select"
                    style={{ width: 'auto', minWidth: 145 }}
                    aria-label="Syntax language"
                    data-testid="notepad-lang-select"
                    value={activeNote.language}
                    onChange={(e) => handleLanguageChange(e.target.value as NoteLanguageOption)}
                  >
                    {LANGUAGE_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt === 'auto'
                          ? `Auto (${LANGUAGE_LABELS[detectedLang]})`
                          : LANGUAGE_LABELS[opt]}
                      </option>
                    ))}
                  </select>

                  {supportsPreview && !isLockedView && (
                    <div className="segmented" role="group" aria-label="Preview layout">
                      <button
                        type="button"
                        className={viewMode === 'edit' ? 'active' : ''}
                        onClick={() => setViewMode('edit')}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className={viewMode === 'split' ? 'active' : ''}
                        onClick={() => setViewMode('split')}
                      >
                        Split
                      </button>
                      <button
                        type="button"
                        className={viewMode === 'preview' ? 'active' : ''}
                        onClick={() => setViewMode('preview')}
                      >
                        Preview
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    className={`btn btn-sm ${wordWrap ? 'btn-secondary' : 'btn-ghost'}`}
                    onClick={() => setWordWrap((w) => !w)}
                    title="Toggle word wrap"
                  >
                    Wrap
                  </button>

                  {!activeNote.locked ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      data-testid="notepad-lock-btn"
                      onClick={() => {
                        setLockModalMode('set');
                        setModalPassword('');
                        setModalConfirm('');
                        setModalError(null);
                      }}
                    >
                      <IconLock />
                      <span>Lock</span>
                    </button>
                  ) : !isLockedView ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        data-testid="notepad-lock-now-btn"
                        onClick={() => void handleLockNow()}
                      >
                        <IconLock />
                        <span>Lock Now</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          setLockModalMode('change');
                          setModalPassword('');
                          setModalConfirm('');
                          setModalError(null);
                        }}
                      >
                        Change PW
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          setLockModalMode('remove');
                          setModalError(null);
                        }}
                      >
                        <IconUnlock />
                        <span>Remove Lock</span>
                      </button>
                    </>
                  ) : null}

                  <button
                    type="button"
                    className="btn btn-danger btn-sm btn-icon"
                    title="Delete note"
                    aria-label="Delete note"
                    onClick={() => handleDeleteNote(activeNote)}
                  >
                    <IconTrash />
                  </button>
                </div>
              </div>

              {isLockedView ? (
                <div
                  style={{
                    flex: 1,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: 24,
                  }}
                >
                  <div className="card stack" style={{ width: '100%', maxWidth: 400 }}>
                    <div className="row" style={{ gap: 8 }}>
                      <IconLock size={20} />
                      <strong>This note is password-protected</strong>
                    </div>
                    <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
                      Note body is encrypted with AES-256-GCM (zero body plaintext on disk). Note
                      title and syntax setting remain visible in your local list.
                    </p>
                    <input
                      type="password"
                      className="input"
                      data-testid="notepad-unlock-input"
                      placeholder="Enter note password..."
                      value={unlockPassword}
                      onChange={(e) => setUnlockPassword(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleUnlock();
                      }}
                      autoFocus
                    />
                    {unlockError && (
                      <div className="alert alert-error" data-testid="notepad-unlock-error">
                        {unlockError}
                      </div>
                    )}
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={unlockBusy}
                      data-testid="notepad-unlock-submit"
                      onClick={() => void handleUnlock()}
                    >
                      {unlockBusy ? 'Unlocking...' : 'Unlock Note'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className={`notepad-panes mode-${effectiveViewMode}`}>
                  <div
                    ref={editorHostRef}
                    className="notepad-cm-host"
                    data-testid="notepad-editor"
                    style={{
                      display: effectiveViewMode === 'preview' ? 'none' : 'block',
                    }}
                  />
                  {supportsPreview && effectiveViewMode !== 'edit' && (
                    <div className="notepad-preview-pane">
                      {effectiveLang === 'markdown' ? (
                        <MarkdownPreviewPane source={liveDocText} theme={theme} />
                      ) : (
                        <Suspense
                          fallback={
                            <div className="route-loading">
                              <div className="spinner" />
                              <span>Loading Mermaid renderer...</span>
                            </div>
                          }
                        >
                          <MermaidPreview code={liveDocText} theme={theme} />
                        </Suspense>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div style={{ padding: 24, color: 'var(--text-secondary)' }}>
              Create a new note to start writing.
            </div>
          )}
        </section>
      </div>

      {lockModalMode && (
        <div
          className="modal-backdrop"
          onClick={() => !modalBusy && setLockModalMode(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Note password protection"
        >
          <div className="modal-box" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
            <div className="stack" style={{ padding: 18 }}>
              <strong style={{ fontSize: 15 }}>
                {lockModalMode === 'set'
                  ? 'Lock Note with Password'
                  : lockModalMode === 'change'
                    ? 'Change Note Password'
                    : 'Remove Password Protection'}
              </strong>
              {lockModalMode === 'remove' ? (
                <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
                  This will store the note body as unencrypted plaintext in localStorage.
                </p>
              ) : (
                <>
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
                    Encrypts the note body with AES-256-GCM (PBKDF2-SHA256) so zero body plaintext
                    is stored in localStorage. Note title and syntax setting remain visible in your
                    local list.
                  </p>
                  <input
                    type="password"
                    className="input"
                    data-testid="notepad-lock-password"
                    placeholder="New password..."
                    value={modalPassword}
                    onChange={(e) => setModalPassword(e.target.value)}
                    autoFocus
                  />
                  <input
                    type="password"
                    className="input"
                    data-testid="notepad-lock-confirm"
                    placeholder="Confirm password..."
                    value={modalConfirm}
                    onChange={(e) => setModalConfirm(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handlePasswordModalSubmit();
                    }}
                  />
                </>
              )}
              {modalError && <div className="alert alert-error">{modalError}</div>}
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={modalBusy}
                  onClick={() => setLockModalMode(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className={lockModalMode === 'remove' ? 'btn btn-danger' : 'btn btn-primary'}
                  disabled={modalBusy}
                  data-testid="notepad-lock-submit"
                  onClick={() => void handlePasswordModalSubmit()}
                >
                  {modalBusy
                    ? 'Encrypting...'
                    : lockModalMode === 'remove'
                      ? 'Remove Password'
                      : 'Encrypt & Lock'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
