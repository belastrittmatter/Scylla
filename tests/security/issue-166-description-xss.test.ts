import { describe, it, expect } from "bun:test";
import { sanitizeHtml } from "@/components/ui/html-description-viewer";

// Guest booking notes reach this sanitizer before dangerouslySetInnerHTML.
const PAYLOADS = [
  "<img src=x onerror = alert(1)>",
  "<img src=x onerror\n=alert(1)>",
  "<img src=x/onerror=alert(1)>",
  '<a href="javascript:alert(1)">x</a>',
  '<a href="JaVaScRiPt:alert(1)">x</a>',
  '<a href="&#106;avascript:alert(1)">x</a>',
  '<a href="java&#x09;script:alert(1)">x</a>',
  "<a href=javascript:alert(1)>x</a>",
  '<a href="data:text/html,<script>alert(1)</script>">x</a>',
  "<svg onload=alert(1)></svg>",
  "<svg><script>alert(1)</script></svg>",
  "<script>alert(1)</script>",
  "<iframe src=javascript:alert(1)></iframe>",
  "<p style=\"background:url('javascript:alert(1)')\">x</p>",
  "<details open ontoggle=alert(1)>",
  "<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>",
];

describe("sanitizeHtml XSS payloads", () => {
  for (const payload of PAYLOADS) {
    it(`neutralises ${JSON.stringify(payload)}`, () => {
      const out = sanitizeHtml(payload).toLowerCase();
      expect(out).not.toMatch(/\son[a-z]+\s*=/);
      expect(out).not.toContain("javascript:");
      expect(out).not.toContain("data:");
      expect(out).not.toMatch(/<(script|svg|iframe|style|img|math|details)\b/);
      expect(out).not.toContain("style=");
    });
  }
});

describe("sanitizeHtml keeps normal formatting", () => {
  it("keeps text formatting, lists, code and blockquotes", () => {
    const html =
      "<p>Hi <b>bold</b> <strong>s</strong> <i>i</i> <em>e</em> <u>u</u><br></p><ul><li>a</li></ul><ol><li>b</li></ol><blockquote>q</blockquote><code>c</code>";
    expect(sanitizeHtml(html)).toBe(html);
  });

  it("keeps safe links and forces target/rel", () => {
    const out = sanitizeHtml(
      '<a href="https://example.com/x" target="_self" rel="opener">l</a> <a href="mailto:a@b.c">m</a>',
    );
    expect(out).toBe(
      '<a href="https://example.com/x" target="_blank" rel="noopener noreferrer">l</a> <a href="mailto:a@b.c" target="_blank" rel="noopener noreferrer">m</a>',
    );
  });

  it("drops schemes outside the allowlist but keeps relative paths", () => {
    expect(sanitizeHtml('<a href="h323:123">c</a>')).not.toContain("h323:");
    expect(sanitizeHtml('<a href="docs/v2">d</a>')).toContain('href="docs/v2"');
  });

  it("returns empty string for empty input", () => {
    expect(sanitizeHtml("")).toBe("");
  });
});
