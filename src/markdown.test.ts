import { describe, expect, it } from 'vitest';
import { parseListItem, sanitizeLinkUrl, tokenizeInline } from './markdown.js';

describe('markdown helpers', () => {
  it('allows only http/https links and blocks unsafe schemes', () => {
    expect(sanitizeLinkUrl('https://github.com/CUM4R1NJ053/vsc-m')).toBe(
      'https://github.com/CUM4R1NJ053/vsc-m'
    );
    expect(sanitizeLinkUrl('http://127.0.0.1:5173/')).toBe('http://127.0.0.1:5173/');
    expect(sanitizeLinkUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeLinkUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(sanitizeLinkUrl('file:///etc/passwd')).toBeNull();
  });

  it('tokenizes links, code spans, bold, and italic without cross-contamination', () => {
    expect(
      tokenizeInline('Ver [APK](https://example.com/a.apk), **listo**, *rápido* y `[no](https://x)`')
    ).toEqual([
      { kind: 'text', text: 'Ver ' },
      { kind: 'link', label: 'APK', href: 'https://example.com/a.apk' },
      { kind: 'text', text: ', ' },
      { kind: 'strong', text: 'listo' },
      { kind: 'text', text: ', ' },
      { kind: 'em', text: 'rápido' },
      { kind: 'text', text: ' y ' },
      { kind: 'code', text: '[no](https://x)' }
    ]);

    expect(tokenizeInline('[bad](javascript:alert(1))')).toEqual([
      { kind: 'text', text: '[bad](javascript:alert(1))' }
    ]);
  });

  it('parses bullet (*, -, •) and numbered list items', () => {
    expect(parseListItem('- Primer item')).toEqual({ marker: '·', content: 'Primer item' });
    expect(parseListItem('* Segundo item')).toEqual({ marker: '·', content: 'Segundo item' });
    expect(parseListItem('• Tercer item')).toEqual({ marker: '·', content: 'Tercer item' });
    expect(parseListItem('1. Paso uno')).toEqual({ marker: '1.', content: 'Paso uno' });
    expect(parseListItem('Texto normal')).toBeNull();
  });
});
