// @vitest-environment jsdom
/**
 * Panel markdown rendering cases PM1–PM8 (pp-00021, Tech Spec §4.4, §6 FR-3).
 *
 * The renderer is a security boundary: it produces sanitized, deterministic
 * HTML from the frozen CommonMark subset, strips arbitrary HTML, and only lets
 * `img` reference `assets/` paths declared in the panel's `assetPaths`.
 */
import { describe, expect, it } from 'vitest';
import { renderPanelMarkdown } from '../../../src/ui/panels/panelMarkdown.js';

const ASSETS = ['assets/map.png', 'assets/plan.webp'] as const;

function render(body: string, options?: Parameters<typeof renderPanelMarkdown>[1]): string {
  return renderPanelMarkdown(body, { assetPaths: ASSETS, ...options });
}

function dom(html: string): HTMLElement {
  const container = document.createElement('div');
  container.innerHTML = html;
  return container;
}

describe('renderPanelMarkdown', () => {
  it('PM1 renders the frozen CommonMark subset faithfully', () => {
    const html = render(
      [
        '# Heading 1',
        '',
        '## Heading 2',
        '',
        'Text with *emphasis*, **strong**, `inline code`, and [a link](https://example.com/path).',
        '',
        '- one',
        '- two',
        '  - nested',
        '',
        '1. first',
        '2. second',
        '',
        '> quoted **text**',
        '',
        '```ts',
        'const x = 1;',
        '```',
        '',
        '![The map](assets/map.png)',
      ].join('\n'),
      { resolveImageSrc: (path) => `data:image/png;base64,AAAA-${path}` },
    );
    const container = dom(html);

    expect(container.querySelector('h1')?.textContent).toBe('Heading 1');
    expect(container.querySelector('h2')?.textContent).toBe('Heading 2');
    expect(container.querySelector('em')?.textContent).toBe('emphasis');
    expect(container.querySelector('strong')?.textContent).toBe('strong');
    expect(container.querySelector('code')?.textContent).toBe('inline code');
    expect(container.querySelector('a')?.getAttribute('href')).toBe('https://example.com/path');
    expect(container.querySelectorAll('ul li')).toHaveLength(3);
    expect(container.querySelectorAll('ol li')).toHaveLength(2);
    expect(container.querySelector('blockquote')?.textContent.trim()).toBe('quoted text');
    expect(container.querySelector('pre code')?.textContent).toBe('const x = 1;\n');
    const image = container.querySelector('img');
    expect(image?.getAttribute('src')).toBe('data:image/png;base64,AAAA-assets/map.png');
    expect(image?.getAttribute('alt')).toBe('The map');
  });

  it('PM2 rendering is deterministic: same input yields identical output', () => {
    const body = '# Title\n\n- a\n- b\n\n**bold** and ![x](assets/map.png)';
    const options = { assetPaths: ASSETS, resolveImageSrc: (path: string) => path };
    const first = renderPanelMarkdown(body, options);
    const second = renderPanelMarkdown(body, options);
    expect(second).toBe(first);

    expect(renderPanelMarkdown('', options)).toBe('');
  });

  it('PM3 strips arbitrary HTML, scripts and event handlers', () => {
    const attempts = [
      '<script>window.pwned = true</script>',
      '<img src=x onerror="window.pwned = true">',
      '<svg onload="window.pwned = true"></svg>',
      '<iframe src="https://evil.example"></iframe>',
      '<style>body { display: none }</style>',
      '<div onclick="window.pwned = true">block</div>',
      '<a href="javascript:alert(1)">click</a>',
      '<a href="JaVaScRiPt:alert(1)">click</a>',
      '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">click</a>',
      '<a href="vbscript:msgbox(1)">click</a>',
      '[click](javascript:alert(1))',
      '[click](&#106;avascript:alert(1))',
      '![x](javascript:alert(1))',
      '<form action="https://evil.example"><input name="q"></form>',
    ];
    for (const attempt of attempts) {
      const html = render(attempt);
      const container = dom(html);
      expect(html, attempt).not.toMatch(/<script|<iframe|<svg|<style|<form|<input/i);
      expect(html, attempt).not.toMatch(/\son\w+\s*=/i);
      expect(html, attempt).not.toMatch(/javascript:|vbscript:|data:text\/html/i);
      expect(container.querySelector('script, iframe, svg, style, form, input')).toBeNull();
    }
  });

  it('PM4 prevents DOM clobbering and keeps only allowlisted tags/attributes', () => {
    const html = render(
      '<a id="defaultView">x</a><img name="body" src="assets/map.png"><base href="https://evil.example/">',
    );
    const container = dom(html);
    expect(container.querySelector('[id]')).toBeNull();
    expect(container.querySelector('[name]')).toBeNull();
    expect(container.querySelector('base')).toBeNull();
    for (const element of container.querySelectorAll('*')) {
      for (const attribute of element.attributes) {
        expect(['href', 'src', 'alt', 'title', 'rel'], attribute.name).toContain(attribute.name);
      }
    }
  });

  it('PM5 images must be declared in assetPaths and inside assets/', () => {
    const allowed = render('![ok](assets/map.png)', { resolveImageSrc: (path) => path });
    expect(dom(allowed).querySelector('img')?.getAttribute('src')).toBe('assets/map.png');

    for (const source of [
      '../secret.png',
      'assets/../secret.png',
      'maps/image.png',
      '/assets/map.png',
      'C:/assets/map.png',
      'assets\\map.png',
      'assets/anim.gif',
      'https://evil.example/tracker.png',
      'assets/not-declared.png',
    ]) {
      const html = render(`![bad](${source})`);
      expect(dom(html).querySelector('img'), source).toBeNull();
      expect(html, source).not.toContain('secret.png');
    }

    // Raw HTML images are stripped even when they name a declared asset.
    const raw = render('<img src="assets/map.png">', { resolveImageSrc: (path) => path });
    expect(dom(raw).querySelector('img')).toBeNull();
  });

  it('PM6 an allowed image without a resolved URL is omitted, not shown broken', () => {
    const html = render('![pending](assets/map.png)', { resolveImageSrc: () => null });
    expect(dom(html).querySelector('img')).toBeNull();
  });

  it('PM7 links allow only http(s) and internal plotpin entity URIs', () => {
    const entityId = '11111111-1111-4111-8111-111111111111';
    const html = render(
      [
        '[site](https://example.com)',
        '[local](http://localhost:8080/x)',
        `[entity](plotpin://entity/${entityId})`,
        '[file](file:///etc/passwd)',
        '[mail](mailto:gm@example.com)',
        '[entity bad](plotpin://entity/not-a-uuid)',
      ].join(' '),
    );
    const hrefs = Array.from(dom(html).querySelectorAll('a')).map((anchor) =>
      anchor.getAttribute('href'),
    );
    expect(hrefs).toEqual([
      'https://example.com',
      'http://localhost:8080/x',
      `plotpin://entity/${entityId}`,
    ]);
  });

  it('PM8 GFM-only constructs are not rendered as HTML', () => {
    const html = render('~~strike~~\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n- [ ] task');
    const container = dom(html);
    expect(container.querySelector('del, table, input')).toBeNull();
    expect(html).not.toContain('<del');
    expect(html).not.toContain('<table');
  });
});
