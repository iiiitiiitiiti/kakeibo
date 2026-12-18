import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AMOUNT_MAX,
  BUDGET_MAX,
  CAT_NAME_MAX,
  categoryBudgetId,
  incomeCreate,
  incomeUpdate,
  MEMO_MAX,
  parseCategoryBudgetId,
  PERSON_MAX,
} from "../src/model";

const rules = readFileSync(resolve(process.cwd(), "firestore.rules"), "utf8");
const pick = (re: RegExp): number => {
  const m = rules.match(re);
  expect(m, String(re)).not.toBeNull();
  return Number(m![1]);
};

describe("firestore.rules の上限がアプリと揃っている", () => {
  it("金額", () => expect(pick(/d\.amount >= 1 && d\.amount <= (\d+)/)).toBe(AMOUNT_MAX));
  it("メモ", () => expect(pick(/shortString\(d\.memo, 0, (\d+)\)/)).toBe(MEMO_MAX));
  it("呼び名", () => expect(pick(/shortString\(d\.addedBy, 0, (\d+)\)/)).toBe(PERSON_MAX));
  it("カテゴリ名", () => expect(pick(/shortString\(d\.name, 1, (\d+)\)/)).toBe(CAT_NAME_MAX));
  it("予算", () => expect(pick(/d\.amount >= 0 && d\.amount <= (\d+)/)).toBe(BUDGET_MAX));
  describe("収入（validIncome）", () => {
    const body = rules.match(/function validIncome\(d\) \{([\s\S]*?)\n    \}/)?.[1] ?? "";
    const list = (name: string): string[] => {
      const m = body.match(new RegExp(`${name}\\(\\[([^\\]]*)\\]\\)`));
      expect(m, name).not.toBeNull();
      return [...m![1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
    };
    const inBody = (re: RegExp): number => {
      const m = body.match(re);
      expect(m, String(re)).not.toBeNull();
      return Number(m![1]);
    };
    it("上限がアプリと揃っている", () => {
      expect(body).not.toBe("");
      expect(inBody(/d\.amount >= 1 && d\.amount <= (\d+)/)).toBe(AMOUNT_MAX);
      expect(inBody(/shortString\(d\.memo, 0, (\d+)\)/)).toBe(MEMO_MAX);
      expect(inBody(/shortString\(d\.addedBy, 0, (\d+)\)/)).toBe(PERSON_MAX);
    });
    it("アプリが書く中身が、足すときも直すときも決まりに収まる", () => {
      const only = list("hasOnly");
      const all = list("hasAll");
      const e = { amount: 1, date: "2026-12-18", memo: "" };
      const created = Object.keys(incomeCreate(e, "たろう", 0));
      expect(created.every((k) => only.includes(k)), created.join()).toBe(true);
      expect(all.every((k) => created.includes(k)), all.join()).toBe(true);
      // 直すときは前の中身に重ねるので、足りない項目は前の文書が持っている
      const updated = Object.keys(incomeUpdate(e, 0));
      expect(updated.every((k) => only.includes(k)), updated.join()).toBe(true);
    });
  });
  it("カテゴリごとの予算の文書名", () => {
    const m = rules.match(/catBudgets\/\{id\}[\s\S]*?id\.matches\('([^']+)'\)/);
    expect(m).not.toBeNull();
    const re = new RegExp(m![1]);
    for (const id of ["2026-11_food", "2026-01_AbC123xyz0AbC123xyz0", "2026-13_food", "2026-11_", "2026-11_a_b", "202611_food"]) {
      expect(re.test(id), id).toBe(parseCategoryBudgetId(id) !== null);
    }
    expect(re.test(categoryBudgetId("2026-11", "other"))).toBe(true);
  });
});
