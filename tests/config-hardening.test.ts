import { describe, expect, it } from "vitest";
import { isSafeRegexPattern, validateConfig } from "../src/core/config.js";

describe("P0/P2: Config & Custom Regex Hardening", () => {
  it("rejects unknown keys, Infinity, NaN, overflow numbers, and ignore traversal", () => {
    const res = validateConfig({
      typoField: 123,
      maxFiles: Number.POSITIVE_INFINITY,
      maxFileSizeKb: 999_999_999,
      ignore: ["../outside/**"],
    });

    expect(res.errors.some((e) => e.includes('Unknown configuration property: "typoField"'))).toBe(true);
    expect(res.errors.some((e) => e.includes("config.maxFiles"))).toBe(true);
    expect(res.errors.some((e) => e.includes("config.maxFileSizeKb"))).toBe(true);
    expect(res.errors.some((e) => e.includes("path traversal"))).toBe(true);
    expect(res.config.ignore).toEqual([]);
  });

  it("rejects invalid regex flags explicitly instead of silently stripping them", () => {
    const res = validateConfig({
      customSecretRules: [
        {
          id: "bad-flags",
          name: "Bad Flags",
          pattern: "ABC_[A-Z0-9]{10}",
          flags: "gz",
        },
      ],
    });
    expect(res.errors.some((e) => e.includes('unsupported flag(s): "z"'))).toBe(true);
    expect(res.compiledSecretRules).toHaveLength(0);
  });

  it("blocks duplicate custom rule IDs and advanced ReDoS patterns", () => {
    expect(isSafeRegexPattern("(a+)+$")).toBe(false);
    expect(isSafeRegexPattern("([a-z]+){2,}")).toBe(false);
    expect(isSafeRegexPattern("(a|aa)+")).toBe(false);
    expect(isSafeRegexPattern("TOKEN_[A-Z0-9]{16}")).toBe(true);

    const res = validateConfig({
      customSecretRules: [
        { id: "dup", name: "First", pattern: "TOK_[A-Z0-9]{10}" },
        { id: "dup", name: "Second", pattern: "TOK2_[A-Z0-9]{10}" },
      ],
    });
    expect(res.errors.some((e) => e.includes("duplicated"))).toBe(true);
    expect(res.compiledSecretRules).toHaveLength(1);
  });
});
