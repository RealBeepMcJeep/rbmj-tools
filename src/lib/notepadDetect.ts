import hljs from 'highlight.js/lib/core';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import python from 'highlight.js/lib/languages/python';
import json from 'highlight.js/lib/languages/json';
import xml from 'highlight.js/lib/languages/xml';
import css from 'highlight.js/lib/languages/css';
import sql from 'highlight.js/lib/languages/sql';
import bash from 'highlight.js/lib/languages/bash';
import yaml from 'highlight.js/lib/languages/yaml';
import rust from 'highlight.js/lib/languages/rust';
import go from 'highlight.js/lib/languages/go';
import cpp from 'highlight.js/lib/languages/cpp';
import java from 'highlight.js/lib/languages/java';
import diff from 'highlight.js/lib/languages/diff';
import markdown from 'highlight.js/lib/languages/markdown';
import c from 'highlight.js/lib/languages/c';
import csharp from 'highlight.js/lib/languages/csharp';
import php from 'highlight.js/lib/languages/php';
import ruby from 'highlight.js/lib/languages/ruby';
import swift from 'highlight.js/lib/languages/swift';
import kotlin from 'highlight.js/lib/languages/kotlin';
import ini from 'highlight.js/lib/languages/ini';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import makefile from 'highlight.js/lib/languages/makefile';
import graphql from 'highlight.js/lib/languages/graphql';

import type { DetectedLanguage, NoteLanguageOption } from './notepadStorage';

hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('python', python);
hljs.registerLanguage('json', json);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('css', css);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('bash', bash);
hljs.registerLanguage('yaml', yaml);
hljs.registerLanguage('rust', rust);
hljs.registerLanguage('go', go);
hljs.registerLanguage('cpp', cpp);
hljs.registerLanguage('java', java);
hljs.registerLanguage('diff', diff);
hljs.registerLanguage('markdown', markdown);
hljs.registerLanguage('c', c);
hljs.registerLanguage('csharp', csharp);
hljs.registerLanguage('php', php);
hljs.registerLanguage('ruby', ruby);
hljs.registerLanguage('swift', swift);
hljs.registerLanguage('kotlin', kotlin);
hljs.registerLanguage('ini', ini);
hljs.registerLanguage('dockerfile', dockerfile);
hljs.registerLanguage('makefile', makefile);
hljs.registerLanguage('graphql', graphql);

export { hljs };

export const LANGUAGE_LABELS: Record<NoteLanguageOption, string> = {
  auto: 'Auto',
  plaintext: 'Plain Text',
  markdown: 'Markdown',
  mermaid: 'Mermaid',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  python: 'Python',
  json: 'JSON',
  html: 'HTML',
  css: 'CSS',
  sql: 'SQL',
  bash: 'Bash',
  yaml: 'YAML',
  rust: 'Rust',
  go: 'Go',
  cpp: 'C++',
  java: 'Java',
  xml: 'XML',
  diff: 'Diff',
};

export const LANGUAGE_OPTIONS: NoteLanguageOption[] = [
  'auto',
  'plaintext',
  'markdown',
  'mermaid',
  'javascript',
  'typescript',
  'python',
  'json',
  'html',
  'css',
  'sql',
  'bash',
  'yaml',
  'rust',
  'go',
  'cpp',
  'java',
  'xml',
  'diff',
];

const MERMAID_HEADER_RE =
  /^(?:flowchart(?:\s+(?:TB|TD|BT|RL|LR))?\b|graph\s+(?:TB|TD|BT|RL|LR)\b|sequenceDiagram\b|classDiagram(?:-v2)?\b|stateDiagram(?:-v2)?\b|erDiagram\b|gantt\b|pie(?:\s+showData|\s+title\b|\s*$)|mindmap\b|gitGraph\b|journey\b|timeline\b|xychart-beta\b|quadrantChart\b|sankey-beta\b|block-beta\b|C4(?:Context|Container|Component|Dynamic|Deployment)\b)/;

function stripMermaidPreamble(text: string): string {
  const lines = text.split(/\r?\n/);
  let i = 0;
  // Skip optional YAML frontmatter (--- ... ---)
  if (lines[0]?.trim() === '---') {
    for (let j = 1; j < lines.length; j++) {
      if (lines[j].trim() === '---') {
        i = j + 1;
        break;
      }
    }
  }
  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('%%')) {
      i++;
      continue;
    }
    return trimmed;
  }
  return '';
}

function isMermaidSource(text: string): boolean {
  const firstMeaningful = stripMermaidPreamble(text);
  return MERMAID_HEADER_RE.test(firstMeaningful);
}

function isStrongMarkdown(text: string): boolean {
  const trimmed = text.trim();
  // Exclude shell shebangs or obvious Python/Bash scripts
  if (trimmed.startsWith('#!/')) return false;
  if (/^\s*(?:import\s+\w+|from\s+\w+\s+import|def\s+\w+\s*\(|class\s+\w+\s*[:(])/m.test(trimmed)) {
    // Only treat as markdown if it also has fenced code blocks or markdown links
    if (!/```/.test(trimmed)) return false;
  }

  let signals = 0;
  if (/^#{1,6}\s+\S+/m.test(trimmed)) signals += 2;
  if (/^-\s+\[[ xX]\]\s+/m.test(trimmed)) signals += 2;
  if (/\[[^\]\n]+\]\((?:https?:\/\/|\/|#)[^)\s]+\)/.test(trimmed)) signals += 2;
  if (/^```[\w-]*\s*$/m.test(trimmed)) signals += 2;
  if (/^\|.+\|\s*\n\|[\s:|-]+\|/m.test(trimmed)) signals += 2;
  if (/\*\*[^*\n]+\*\*/.test(trimmed)) signals += 1;
  if (/^>\s+\S+/m.test(trimmed)) signals += 1;
  if (/^[-*+]\s+\S+/m.test(trimmed)) signals += 1;

  return signals >= 2;
}

const HLJS_SUBSET = [
  'javascript',
  'typescript',
  'python',
  'json',
  'xml',
  'css',
  'sql',
  'bash',
  'yaml',
  'rust',
  'go',
  'cpp',
  'java',
  'diff',
];

function mapHljsToDetected(lang: string | undefined, sample: string): DetectedLanguage {
  if (!lang) return 'plaintext';
  if (lang === 'xml') {
    if (/<!doctype\s+html|<html\b|<body\b|<div\b|<span\b|<head\b/i.test(sample)) {
      return 'html';
    }
    return 'xml';
  }
  switch (lang) {
    case 'javascript':
    case 'typescript':
    case 'python':
    case 'json':
    case 'css':
    case 'sql':
    case 'bash':
    case 'yaml':
    case 'rust':
    case 'go':
    case 'cpp':
    case 'java':
    case 'diff':
      return lang;
    default:
      return 'plaintext';
  }
}

export function detectNoteLanguage(text: string): DetectedLanguage {
  const trimmed = text.trim();
  if (trimmed.length < 4) return 'plaintext';

  // 1. Front-check Mermaid
  if (isMermaidSource(trimmed)) {
    return 'mermaid';
  }

  // 2. Fast exact JSON check
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      JSON.parse(trimmed);
      return 'json';
    } catch {
      // fall through
    }
  }

  // 3. Front-check strong SQL
  if (
    /^\s*(?:SELECT\b[\s\S]+?\bFROM\b|CREATE\s+(?:TABLE|VIEW|INDEX|TRIGGER)\b|INSERT\s+INTO\b|UPDATE\s+\w+\s+SET\b|DELETE\s+FROM\b|WITH\s+\w+\s+AS\s*\()/i.test(
      trimmed,
    )
  ) {
    return 'sql';
  }

  // 4. Front-check Diff
  if (/^(?:diff --git |--- .+\n\+\+\+ |@@ -\d+)/m.test(trimmed)) {
    return 'diff';
  }

  // 5. Front-check strong Markdown signals
  if (isStrongMarkdown(trimmed)) {
    return 'markdown';
  }

  // 6. Front-check Shebang Bash
  if (/^#!\/(?:usr\/bin\/env\s+)?(?:ba|z|k)?sh\b/.test(trimmed)) {
    return 'bash';
  }

  // 7. Curated highlight.js auto-detect on bounded sample
  const sample = trimmed.slice(0, 6000);
  const auto = hljs.highlightAuto(sample, HLJS_SUBSET);
  if (!auto.language || auto.relevance < 3) {
    return 'plaintext';
  }
  return mapHljsToDetected(auto.language, sample);
}
