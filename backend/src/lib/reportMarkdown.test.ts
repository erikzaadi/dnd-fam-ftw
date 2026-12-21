import { describe, expect, it } from 'vitest';
import { renderReportMarkdown } from './reportMarkdown.js';

// The inner HTML without the wrapper and inline styles, so assertions stay readable.
const body = (markdown: string): string => renderReportMarkdown(markdown)
  .replace(/^.*?<div[^>]*>/, '')
  .replace(/<\/div><\/body><\/html>$/, '')
  .replace(/ style="[^"]*"/g, '');

describe('renderReportMarkdown', () => {
  it('renders bold, italic and code inline', () => {
    expect(body('**Bold** and *italic* and _also_ and `code`'))
      .toBe('<p><strong>Bold</strong> and <em>italic</em> and <em>also</em> and <code>code</code></p>');
  });

  it('leaves underscores inside words and emphasis markers inside code alone', () => {
    expect(body('snake_case_name `**not bold**`')).toBe('<p>snake_case_name <code>**not bold**</code></p>');
  });

  it('renders headings', () => {
    expect(body('# One\n## Two\n### Three')).toBe('<h1>One</h1><h2>Two</h2><h3>Three</h3>');
  });

  it('groups bullet and numbered lists and makes each other line its own paragraph', () => {
    expect(body('Realms that played:\n- Alpha\n* Beta\n\n1. First\n2. Second\nDone'))
      .toBe('<p>Realms that played:</p><ul><li>Alpha</li><li>Beta</li></ul><ol><li>First</li><li>Second</li></ol><p>Done</p>');
  });

  it('escapes HTML in the text before formatting', () => {
    const html = body('<script>alert(1)</script>\n- <img src=x onerror=alert(1)>\n**a < b & c > d**');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p><ul><li>&lt;img src=x onerror=alert(1)&gt;</li></ul><p><strong>a &lt; b &amp; c &gt; d</strong></p>');
  });

  it('links only http and https URLs', () => {
    expect(body('[x](javascript:alert(1))')).toBe('<p>[x](javascript:alert(1))</p>');
    expect(body('[docs](https://example.com/a_b_?q=1&r="2")'))
      .toBe('<p><a href="https://example.com/a_b_?q=1&amp;r=&quot;2&quot;">docs</a></p>');
    expect(body('[**site**](http://example.com/_x_)')).toBe('<p><a href="http://example.com/_x_"><strong>site</strong></a></p>');
  });

  it('wraps the output in a minimal inline-styled document', () => {
    const html = renderReportMarkdown('Hi');
    expect(html).toMatch(/^<!doctype html><html><body[^>]*><div style="[^"]*font-family:sans-serif[^"]*max-width:640px/);
    expect(html).not.toContain('<style');
    expect(html).not.toContain('class=');
  });
});
