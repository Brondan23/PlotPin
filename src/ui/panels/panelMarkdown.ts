/**
 * Sanitized CommonMark subset renderer for panel bodies (pp-00021, Tech Spec
 * §4.4, Architecture Doc §5.8/§6).
 *
 * Pipeline: `marked` parses the frozen CommonMark subset (no GFM) and drops raw
 * HTML at parse time, `DOMPurify` strips everything outside the tag/attribute
 * allowlist, then a short policy pass enforces link schemes and confines images
 * to `assets/` paths declared in the panel's `assetPaths`. The result is
 * deterministic for the same input and options.
 *
 * This is the only module in the UI allowed to feed `dangerouslySetInnerHTML`.
 */
import DOMPurify from 'dompurify';
import { Marked } from 'marked';
import { isPanelAssetPath } from '../../store/index.js';

const ALLOWED_TAGS = [
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'br',
  'em',
  'strong',
  'ul',
  'ol',
  'li',
  'blockquote',
  'code',
  'pre',
  'a',
  'img',
] as const;

const ALLOWED_ATTR = ['href', 'src', 'alt', 'title'] as const;

const ENTITY_URI = /^plotpin:\/\/entity\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * DOMPurify's default URI guard plus the internal `plotpin:` scheme. The policy
 * pass below narrows links to http(s) and entity URIs and images to `assets/`.
 */
const ALLOWED_URI_REGEXP = /^(?:(?:(?:https?|plotpin):)|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;

const markdown = new Marked({
  gfm: false,
  async: false,
  renderer: {
    // Raw HTML never reaches DOMPurify: both block and inline tags are dropped.
    html() {
      return '';
    },
  },
});

export interface PanelMarkdownOptions {
  /** Asset paths the panel declares; an image outside this set is removed. */
  readonly assetPaths?: readonly string[];
  /** Maps a declared `assets/` path to a displayable URL; `null` omits the image. */
  readonly resolveImageSrc?: (assetPath: string) => string | null;
}

/** Render one panel body as sanitized, deterministic HTML. */
export function renderPanelMarkdown(
  bodyMarkdown: string,
  options: PanelMarkdownOptions = {},
): string {
  if (bodyMarkdown.length === 0) return '';

  const raw = markdown.parse(bodyMarkdown);
  if (typeof raw !== 'string') {
    throw new Error('Panel markdown parsing must stay synchronous');
  }

  const sanitized = DOMPurify.sanitize(raw, {
    ALLOWED_TAGS: [...ALLOWED_TAGS],
    ALLOWED_ATTR: [...ALLOWED_ATTR],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    ALLOW_UNKNOWN_PROTOCOLS: false,
    ALLOWED_URI_REGEXP,
    FORBID_TAGS: ['style', 'script', 'iframe', 'svg', 'form', 'input', 'base'],
    FORBID_ATTR: ['id', 'name', 'style', 'class', 'onerror', 'onload'],
  });

  const template = document.createElement('template');
  template.innerHTML = sanitized;

  const declaredAssets = new Set(options.assetPaths ?? []);
  for (const image of Array.from(template.content.querySelectorAll('img'))) {
    const source = image.getAttribute('src');
    if (source === null || !isPanelAssetPath(source) || !declaredAssets.has(source)) {
      image.remove();
      continue;
    }
    const resolved = options.resolveImageSrc?.(source) ?? null;
    if (resolved === null) {
      image.remove();
      continue;
    }
    image.setAttribute('src', resolved);
  }

  for (const anchor of Array.from(template.content.querySelectorAll('a'))) {
    const href = anchor.getAttribute('href');
    if (href === null || !isAllowedLink(href)) {
      anchor.replaceWith(...Array.from(anchor.childNodes));
      continue;
    }
    if (/^https?:\/\//i.test(href)) {
      anchor.setAttribute('rel', 'noopener noreferrer');
    }
  }

  return template.innerHTML;
}

function isAllowedLink(href: string): boolean {
  const trimmed = href.trim();
  if (/^https?:\/\//i.test(trimmed)) return true;
  return ENTITY_URI.test(trimmed);
}
