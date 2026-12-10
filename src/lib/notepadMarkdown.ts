import { Marked, Renderer } from 'marked';
import DOMPurify from 'dompurify';
import { hljs } from './notepadDetect';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface RenderedMarkdown {
  html: string;
  mermaidBlocks: Array<{ id: string; code: string }>;
}

let linkHookInstalled = false;

function ensureExternalLinkHook(): void {
  if (linkHookInstalled) return;
  linkHookInstalled = true;
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      const href = (node.getAttribute('href') || '').trim();
      if (/^https?:\/\//i.test(href)) {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      } else {
        node.removeAttribute('target');
      }
    }
  });
}

export function renderSafeMarkdown(source: string): RenderedMarkdown {
  ensureExternalLinkHook();
  const mermaidBlocks: Array<{ id: string; code: string }> = [];

  const renderer = new Renderer();
  renderer.code = ({ text, lang }) => {
    const cleanLang = (lang || '').trim().toLowerCase().split(/\s+/)[0];
    if (cleanLang === 'mermaid') {
      const id = `md-mermaid-${mermaidBlocks.length}`;
      mermaidBlocks.push({ id, code: text });
      return `<div class="md-mermaid-slot" data-mermaid-id="${id}"></div>`;
    }

    if (cleanLang && hljs.getLanguage(cleanLang)) {
      const highlighted = hljs.highlight(text, { language: cleanLang }).value;
      return `<pre><code class="hljs language-${escapeHtml(cleanLang)}">${highlighted}</code></pre>`;
    }

    return `<pre><code class="hljs">${escapeHtml(text)}</code></pre>`;
  };

  const markedInstance = new Marked({
    gfm: true,
    breaks: false,
    renderer,
  });

  const rawHtml = String(markedInstance.parse(source));

  const cleanHtml = DOMPurify.sanitize(rawHtml, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus'],
    ADD_ATTR: ['data-mermaid-id', 'target', 'rel'],
  });

  return { html: cleanHtml, mermaidBlocks };
}
