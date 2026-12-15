import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { assistantEn, assistantZh } from "@/i18n/assistant-i18n";
import { networkEn, networkZh } from "@/i18n/network-i18n";
import { portalExtraEn, portalExtraZh } from "@/i18n/portal-extra-i18n";
import { spaceEn, spaceZh } from "@/i18n/space-i18n";

type Dictionary = Readonly<Record<string, string>>;

function parseDictionary(
  source: string,
  startMarker: string,
  endMarker: string,
): Map<string, string> {
  const start = source.indexOf(startMarker);
  expect(start, `missing ${startMarker}`).toBeGreaterThanOrEqual(0);
  const end = source.indexOf(endMarker, start + startMarker.length);
  expect(end, `missing ${endMarker}`).toBeGreaterThan(start);
  const block = source.slice(start, end);
  const entries = [...block.matchAll(/^ {2}([A-Za-z0-9_]+):/gm)];
  expect(entries.length).toBeGreaterThan(0);
  const dictionary = new Map<string, string>();
  entries.forEach((entry, index) => {
    const startOffset = entry.index + entry[0].length;
    const endOffset =
      index + 1 < entries.length ? entries[index + 1].index : block.length;
    const raw = block.slice(startOffset, endOffset).trim().replace(/,$/, "").trim();
    expect(raw, `empty value for ${entry[1]}`).not.toBe("");
    expect(raw, `non-literal value for ${entry[1]}`).toMatch(/^"(?:[^"\\]|\\.)*"$/);
    const value = JSON.parse(raw) as string;
    expect(value.trim().length, `blank value for ${entry[1]}`).toBeGreaterThan(0);
    expect(dictionary.has(entry[1]), `duplicate key ${entry[1]}`).toBe(false);
    dictionary.set(entry[1], value);
  });
  return dictionary;
}

function expectSameNonEmptyStrings(zh: Dictionary, en: Dictionary) {
  const zhKeys = Object.keys(zh).sort();
  const enKeys = Object.keys(en).sort();
  expect(enKeys).toEqual(zhKeys);
  for (const key of zhKeys) {
    expect(typeof zh[key], `zh ${key}`).toBe("string");
    expect(zh[key].trim().length, `zh ${key}`).toBeGreaterThan(0);
    expect(typeof en[key], `en ${key}`).toBe("string");
    expect(en[key].trim().length, `en ${key}`).toBeGreaterThan(0);
  }
}

describe("network text dictionary", () => {
  it("pairs every Chinese key with one non-empty English string", () => {
    expect(Object.keys(networkZh).length).toBeGreaterThan(100);
    expectSameNonEmptyStrings(networkZh, networkEn);
  });
});

describe("assistant text dictionary", () => {
  it("pairs every Chinese key with one non-empty English string", () => {
    expect(Object.keys(assistantZh).length).toBeGreaterThan(30);
    expectSameNonEmptyStrings(assistantZh, assistantEn);
  });
});

describe("space text dictionary", () => {
  it("pairs every Chinese key with one non-empty English string and preserves activity copy", () => {
    expect(Object.keys(spaceZh).length).toBeGreaterThan(40);
    expectSameNonEmptyStrings(spaceZh, spaceEn);
    expect(spaceZh.activityActive).toBe("最近 5 分钟在 Soha 活跃");
  });
});

describe("portal extra text dictionary", () => {
  it("pairs every Chinese key with one non-empty English string", () => {
    expect(Object.keys(portalExtraZh).length).toBeGreaterThan(100);
    expectSameNonEmptyStrings(portalExtraZh, portalExtraEn);
  });
});

describe("main text dictionary", () => {
  it("keeps every src/i18n.ts key non-empty in both languages", () => {
    const source = readFileSync(resolve(process.cwd(), "src/i18n.ts"), "utf8");
    const zh = parseDictionary(source, "const zh = {", "} as const;");
    const en = parseDictionary(
      source,
      "const en: Record<keyof typeof zh, string> = {",
      "};",
    );
    expect(zh.size).toBeGreaterThan(100);
    expectSameNonEmptyStrings(
      Object.fromEntries(zh),
      Object.fromEntries(en),
    );
  });
});
