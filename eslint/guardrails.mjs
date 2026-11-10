// Mechanical guardrails (issue #115): file size + layer boundaries. See docs/guardrails.md.
import { builtinRules } from "eslint/use-at-your-own-risk";
import {
  MAX_LINES_ALLOWLIST,
  MAX_LINES_ERROR,
  MAX_LINES_VENDORED,
  MAX_LINES_WARN,
} from "./max-lines-allowlist.mjs";

const coreMaxLines = builtinRules.get("max-lines");

/** Core max-lines re-registered with a message that states the fix. */
function withMessage(exceed) {
  return {
    ...coreMaxLines,
    meta: { ...coreMaxLines.meta, messages: { exceed } },
  };
}

const sizeRules = {
  "max-lines": withMessage(
    "File has {{actual}} lines (soft limit {{max}}). Consider splitting it by responsibility before it grows; see docs/guardrails.md.",
  ),
  "max-lines-hard": withMessage(
    "File has {{actual}} lines (hard limit {{max}}). Split it by responsibility (one module per concern; see docs/guardrails.md). Do not raise the limit: eslint/max-lines-allowlist.mjs only shrinks.",
  ),
};

const CODE = ["**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"];

export const maxLinesConfig = [
  { plugins: { guardrails: { rules: sizeRules } } },
  {
    files: CODE,
    rules: {
      "guardrails/max-lines": ["warn", MAX_LINES_WARN],
      "guardrails/max-lines-hard": ["error", MAX_LINES_ERROR],
    },
  },
  ...Object.entries(MAX_LINES_ALLOWLIST).map(([file, { max }]) => ({
    files: [file],
    rules: { "guardrails/max-lines-hard": ["error", max] },
  })),
  {
    files: MAX_LINES_VENDORED,
    rules: {
      "guardrails/max-lines": "off",
      "guardrails/max-lines-hard": "off",
    },
  },
];
