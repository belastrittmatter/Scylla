"use client";

import * as React from "react";
import DOMPurify from "isomorphic-dompurify";

/**
 * Strips HTML tags to produce a clean plain-text string,
 * suitable for compact multi-line card previews.
 */
export function stripHtml(html?: string | null): string {
  if (!html) return "";
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

const ALLOWED_TAGS = [
  "a",
  "b",
  "blockquote",
  "br",
  "code",
  "del",
  "div",
  "em",
  "i",
  "li",
  "ol",
  "p",
  "pre",
  "s",
  "span",
  "strong",
  "u",
  "ul",
];
// DOMPurify's default URI pattern, narrowed to http(s), mailto and tel (relative URLs still pass).
const ALLOWED_URI_REGEXP =
  /^(?:(?:https?|mailto|tel):|[^a-z]|[a-z0-9+.-]+(?:[^a-z0-9+.\-:]|$))/i;

DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer");
  }
});

/**
 * Parser-based HTML sanitizer (DOMPurify) with an explicit tag, attribute and
 * URL-protocol allowlist. Descriptions can contain guest-authored booking notes.
 */
export function sanitizeHtml(html: string): string {
  if (!html) return "";
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR: ["href"],
    ALLOWED_URI_REGEXP,
  });
}

interface HtmlDescriptionViewerProps {
  html?: string | null;
  className?: string;
  emptyPlaceholder?: string;
}

export function HtmlDescriptionViewer({
  html,
  className = "",
  emptyPlaceholder = "No agenda or notes provided.",
}: HtmlDescriptionViewerProps) {
  if (!html || !html.trim()) {
    return (
      <p
        className={`text-xs italic text-neutral-400 dark:text-neutral-500 ${className}`}
      >
        {emptyPlaceholder}
      </p>
    );
  }

  const sanitized = sanitizeHtml(html);

  return (
    <div
      className={`prose prose-xs max-w-none leading-relaxed text-neutral-700 dark:text-neutral-300 [&_a]:font-medium [&_a]:text-orange-600 [&_a]:underline [&_a]:underline-offset-2 [&_a]:dark:text-orange-400 [&_b]:font-semibold [&_b]:text-neutral-900 [&_b]:dark:text-neutral-100 [&_blockquote]:border-l-2 [&_blockquote]:border-orange-500/60 [&_blockquote]:pl-3 [&_blockquote]:italic [&_code]:rounded [&_code]:bg-neutral-100 [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-[11px] [&_code]:dark:bg-neutral-800 [&_li]:my-0.5 [&_ol]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-1.5 [&_strong]:font-semibold [&_strong]:text-neutral-900 [&_strong]:dark:text-neutral-100 [&_ul]:my-1.5 [&_ul]:list-disc [&_ul]:pl-5 ${className}`}
      dangerouslySetInnerHTML={{ __html: sanitized }}
    />
  );
}
