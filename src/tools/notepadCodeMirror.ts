import { Compartment, EditorState, Transaction, type Extension } from '@codemirror/state';
import { EditorView, drawSelection, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import {
  HighlightStyle,
  StreamLanguage,
  bracketMatching,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import type { DetectedLanguage } from '../lib/notepadStorage';
import type { ResolvedTheme } from '../lib/theme';

const githubDarkHighlight = HighlightStyle.define([
  { tag: [t.comment, t.lineComment, t.blockComment], color: '#8b949e', fontStyle: 'italic' },
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword], color: '#ff7b72' },
  { tag: [t.string, t.special(t.string), t.regexp], color: '#a5d6ff' },
  { tag: [t.number, t.bool, t.null, t.atom], color: '#79c0ff' },
  { tag: [t.function(t.variableName), t.definition(t.variableName)], color: '#d2a8ff' },
  { tag: [t.typeName, t.className, t.namespace], color: '#ffa657' },
  { tag: [t.tagName, t.attributeName], color: '#7ee787' },
  { tag: [t.heading], color: '#58a6ff', fontWeight: 'bold' },
  { tag: [t.strong], fontWeight: 'bold' },
  { tag: [t.emphasis], fontStyle: 'italic' },
  { tag: [t.link, t.url], color: '#58a6ff', textDecoration: 'underline' },
  { tag: [t.inserted], color: '#aff5b4' },
  { tag: [t.deleted], color: '#ffdcd7' },
]);

const githubLightHighlight = HighlightStyle.define([
  { tag: [t.comment, t.lineComment, t.blockComment], color: '#6e7781', fontStyle: 'italic' },
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword], color: '#cf222e' },
  { tag: [t.string, t.special(t.string), t.regexp], color: '#0a3069' },
  { tag: [t.number, t.bool, t.null, t.atom], color: '#0550ae' },
  { tag: [t.function(t.variableName), t.definition(t.variableName)], color: '#8250df' },
  { tag: [t.typeName, t.className, t.namespace], color: '#953800' },
  { tag: [t.tagName, t.attributeName], color: '#116329' },
  { tag: [t.heading], color: '#0969da', fontWeight: 'bold' },
  { tag: [t.strong], fontWeight: 'bold' },
  { tag: [t.emphasis], fontStyle: 'italic' },
  { tag: [t.link, t.url], color: '#0969da', textDecoration: 'underline' },
  { tag: [t.inserted], color: '#116329' },
  { tag: [t.deleted], color: '#82071e' },
]);

export function createEditorTheme(theme: ResolvedTheme): Extension {
  const isDark = theme === 'dark';
  return [
    EditorView.theme(
      {
        '&': {
          backgroundColor: 'var(--bg-canvas)',
          color: 'var(--text-primary)',
          height: '100%',
        },
        '.cm-content': {
          caretColor: 'var(--accent)',
          padding: '12px 0',
        },
        '.cm-cursor, .cm-dropCursor': {
          borderLeftColor: 'var(--accent)',
        },
        '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
          backgroundColor: isDark ? 'rgba(88, 166, 255, 0.28)' : 'rgba(9, 105, 218, 0.18)',
        },
        '.cm-gutters': {
          backgroundColor: 'var(--bg-surface)',
          color: 'var(--text-muted)',
          borderRight: '1px solid var(--border-muted)',
        },
        '.cm-activeLineGutter': {
          backgroundColor: 'var(--bg-hover)',
          color: 'var(--text-primary)',
        },
        '.cm-activeLine': {
          backgroundColor: isDark ? 'rgba(177, 186, 196, 0.05)' : 'rgba(31, 35, 40, 0.035)',
        },
        '.cm-panels': {
          backgroundColor: 'var(--bg-surface)',
          color: 'var(--text-primary)',
          borderTop: '1px solid var(--border-default)',
        },
      },
      { dark: isDark },
    ),
    syntaxHighlighting(isDark ? githubDarkHighlight : githubLightHighlight),
  ];
}

export async function loadLanguageExtension(lang: DetectedLanguage): Promise<Extension> {
  switch (lang) {
    case 'javascript': {
      const { javascript } = await import('@codemirror/lang-javascript');
      return javascript({ jsx: true });
    }
    case 'typescript': {
      const { javascript } = await import('@codemirror/lang-javascript');
      return javascript({ typescript: true, jsx: true });
    }
    case 'python': {
      const { python } = await import('@codemirror/lang-python');
      return python();
    }
    case 'json': {
      const { json } = await import('@codemirror/lang-json');
      return json();
    }
    case 'html': {
      const { html } = await import('@codemirror/lang-html');
      return html();
    }
    case 'css': {
      const { css } = await import('@codemirror/lang-css');
      return css();
    }
    case 'sql': {
      const { sql } = await import('@codemirror/lang-sql');
      return sql();
    }
    case 'markdown': {
      const { markdown } = await import('@codemirror/lang-markdown');
      return markdown();
    }
    case 'rust': {
      const { rust } = await import('@codemirror/lang-rust');
      return rust();
    }
    case 'go': {
      const { go } = await import('@codemirror/lang-go');
      return go();
    }
    case 'cpp': {
      const { cpp } = await import('@codemirror/lang-cpp');
      return cpp();
    }
    case 'java': {
      const { java } = await import('@codemirror/lang-java');
      return java();
    }
    case 'xml': {
      const { xml } = await import('@codemirror/lang-xml');
      return xml();
    }
    case 'yaml': {
      const { yaml } = await import('@codemirror/lang-yaml');
      return yaml();
    }
    case 'bash': {
      const { shell } = await import('@codemirror/legacy-modes/mode/shell');
      return StreamLanguage.define(shell);
    }
    case 'diff': {
      const { diff } = await import('@codemirror/legacy-modes/mode/diff');
      return StreamLanguage.define(diff);
    }
    case 'mermaid':
    case 'plaintext':
    default:
      return [];
  }
}

export interface EditorCompartments {
  theme: Compartment;
  language: Compartment;
  wrapping: Compartment;
}

export function createBaseEditorState(
  doc: string,
  theme: ResolvedTheme,
  wordWrap: boolean,
  compartments: EditorCompartments,
  onDocChange: (nextDoc: string) => void,
): EditorState {
  return EditorState.create({
    doc,
    extensions: [
      lineNumbers(),
      highlightActiveLine(),
      history(),
      drawSelection(),
      indentOnInput(),
      bracketMatching(),
      highlightSelectionMatches(),
      keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
      compartments.theme.of(createEditorTheme(theme)),
      compartments.language.of([]),
      compartments.wrapping.of(wordWrap ? EditorView.lineWrapping : []),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          onDocChange(update.state.doc.toString());
        }
      }),
    ],
  });
}

/**
 * Applies a remote text update while preserving local cursor/selection safely
 * and without shifting focus.
 */
export function applyRemoteTextPreservingSelection(view: EditorView, nextText: string): void {
  const current = view.state.doc.toString();
  if (current === nextText) return;

  // Compute minimal common prefix & suffix so cursor outside the edited region maps smoothly
  let prefix = 0;
  const minLen = Math.min(current.length, nextText.length);
  while (prefix < minLen && current.charCodeAt(prefix) === nextText.charCodeAt(prefix)) {
    prefix++;
  }

  let currentEnd = current.length;
  let nextEnd = nextText.length;
  while (
    currentEnd > prefix &&
    nextEnd > prefix &&
    current.charCodeAt(currentEnd - 1) === nextText.charCodeAt(nextEnd - 1)
  ) {
    currentEnd--;
    nextEnd--;
  }

  const sel = view.state.selection.main;
  const delta = nextEnd - currentEnd;

  const mapPos = (pos: number): number => {
    if (pos <= prefix) return pos;
    if (pos >= currentEnd) return Math.max(0, Math.min(nextText.length, pos + delta));
    return Math.min(nextText.length, prefix + (nextEnd - prefix));
  };

  const anchor = mapPos(sel.anchor);
  const head = mapPos(sel.head);

  view.dispatch({
    changes: {
      from: prefix,
      to: currentEnd,
      insert: nextText.slice(prefix, nextEnd),
    },
    selection: { anchor, head },
    annotations: Transaction.addToHistory.of(false),
  });
}
