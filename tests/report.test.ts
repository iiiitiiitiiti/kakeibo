import { describe, expect, it } from "vitest";
import { mergeCategories, type Entry } from "../src/model";
import {
  addDays,
  budgetFromDoc,
  categoryBudgetFromDoc,
  categoryFromDoc,
  entryFromDoc,
  incomeFromDoc,
  jstDate,
  kindsDue,
  lastWeek,
  monthText,
  weekText,
} from "../scripts/report";

const entry = (p: Partial<Entry>): Entry => ({
  id: Math.random().toString(36),
  amount: 100,
  categoryId: "food",
  date: "2026-11-25",
  memo: "みせの名前",
  addedBy: "たろう",
  createdAt: 0,
  ...p,
});

describe("送る日", () => {
  it("GitHub の時刻（世界時）を日本の日付に直す", () => {
    expect(jstDate(new Date("2026-12-06T22:55:00Z"))).toBe("2026-12-07");
    expect(jstDate(new Date("2026-12-31T15:00:00Z"))).toBe("2027-01-01");
    expect(jstDate(new Date("2026-12-31T14:59:59Z"))).toBe("2026-12-31");
  });

  it("日をずらすと月と年をまたぐ", () => {
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("先週は、今日より前でいちばん新しい月曜〜日曜", () => {
    expect(lastWeek("2026-12-07")).toEqual(["2026-11-30", "2026-12-06"]);
    // 週の途中や日曜に手で動かしても、終わった週を指す
    expect(lastWeek("2026-12-09")).toEqual(["2026-11-30", "2026-12-06"]);
    expect(lastWeek("2026-12-13")).toEqual(["2026-11-30", "2026-12-06"]);
    expect(lastWeek("2027-01-04")).toEqual(["2026-12-28", "2027-01-03"]);
  });

  it("月曜は週、1日は月。重なれば両方、ほかの日は送らない", () => {
    expect(kindsDue("2026-12-07")).toEqual(["week"]);
    expect(kindsDue("2026-12-01")).toEqual(["month"]);
    expect(kindsDue("2026-06-01")).toEqual(["week", "month"]);
    expect(kindsDue("2026-12-02")).toEqual([]);
  });
});

describe("保存先から読んだ形", () => {
  const doc = (id: string, fields: Record<string, object>) => ({ name: `projects/p/databases/(default)/documents/books/k/x/${id}`, fields });

  it("記録は金額・カテゴリ・日付・精算だけを写し、メモと記録した人は持たない", () => {
    const e = entryFromDoc(
      doc("e1", {
        amount: { integerValue: "1200" },
        categoryId: { stringValue: "daily" },
        date: { stringValue: "2026-11-25" },
        memo: { stringValue: "薬局" },
        addedBy: { stringValue: "たろう" },
        settled: { booleanValue: false },
        paidBy: { stringValue: "はなこ" },
      }),
    );
    expect(e).toEqual({ id: "e1", amount: 1200, categoryId: "daily", date: "2026-11-25", memo: "", addedBy: "", createdAt: 0, settled: false, paidBy: "はなこ" });
    expect(entryFromDoc(doc("e2", { amount: { integerValue: "5" } })).settled).toBeUndefined();
  });

  it("収入は金額と日付だけを写し、収入の印を付ける", () => {
    const e = incomeFromDoc(
      doc("i1", { amount: { integerValue: "80000" }, date: { stringValue: "2026-11-25" }, memo: { stringValue: "給料" }, addedBy: { stringValue: "はなこ" } }),
    );
    expect(e).toEqual({ id: "i1", amount: 80000, categoryId: "", date: "2026-11-25", memo: "", addedBy: "", createdAt: 0, income: true });
  });

  it("カテゴリ・予算・カテゴリごとの予算を読む。形の違う文書は捨てる", () => {
    expect(categoryFromDoc(doc("c1", { name: { stringValue: "おやつ" }, order: { doubleValue: 25.5 }, hidden: { booleanValue: true } }))).toEqual({
      id: "c1",
      name: "おやつ",
      order: 25.5,
      hidden: true,
    });
    expect(budgetFromDoc(doc("2026-11", { amount: { integerValue: "150000" } }))).toEqual([{ month: "2026-11", amount: 150000 }]);
    expect(budgetFromDoc(doc("2026-11", {}))).toEqual([]);
    expect(categoryBudgetFromDoc(doc("2026-11_food", { amount: { integerValue: "50000" } }))).toEqual([
      { month: "2026-11", categoryId: "food", amount: 50000 },
    ]);
    expect(categoryBudgetFromDoc(doc("なにか", { amount: { integerValue: "1" } }))).toEqual([]);
  });
});

describe("週のまとめ", () => {
  const categories = mergeCategories([]);
  const week = [
    entry({ amount: 3000, categoryId: "eatout", date: "2026-12-02" }),
    entry({ amount: 1200, categoryId: "food", date: "2026-11-30" }),
    entry({ amount: 800, categoryId: "food", date: "2026-12-06" }),
  ];

  it("先週の合計とカテゴリ別（カテゴリの並び順）、今月の残りを出す。メモや名前は出さない", () => {
    const text = weekText({
      today: "2026-12-07",
      weekEntries: week,
      monthEntries: [entry({ amount: 40000, date: "2026-12-03" })],
      categories,
      budgets: [{ month: "2026-11", amount: 150000 }],
      categoryBudgets: [],
    });
    expect(text).toBe(
      [
        "## かけいぼ 先週のまとめ",
        "-# 11月30日(月)〜12月6日(日)",
        "合計 **¥5,000**",
        "- 食費 ¥2,000",
        "- 外食 ¥3,000",
        "**今月の残り**",
        "- 全体 ¥110,000（予算 ¥150,000）",
      ].join("\n"),
    );
    expect(text).not.toMatch(/みせの名前|たろう/);
  });

  it("カテゴリごとの予算だけ決めてあれば、カテゴリごとの残りを出す。まだ使っていないカテゴリも、超えたカテゴリも出す", () => {
    const text = weekText({
      today: "2026-12-07",
      weekEntries: week,
      monthEntries: [entry({ amount: 22000, categoryId: "food" }), entry({ amount: 11200, categoryId: "daily" }), entry({ amount: 900, categoryId: "phone" })],
      categories: mergeCategories([{ id: "phone", name: "通信", order: 60, hidden: true }]),
      budgets: [],
      categoryBudgets: [
        { month: "2026-11", categoryId: "food", amount: 50000 },
        { month: "2026-12", categoryId: "daily", amount: 10000 },
        { month: "2026-12", categoryId: "eatout", amount: 8000 },
        // 隠しているカテゴリの予算と、先の月の予算は使わない
        { month: "2026-12", categoryId: "phone", amount: 500 },
        { month: "2027-01", categoryId: "rent", amount: 1 },
      ],
    });
    expect(text.split("\n").slice(5)).toEqual([
      "**今月の残り**",
      "- 食費 ¥28,000（予算 ¥50,000）",
      "- 日用品 ¥1,200 超え（予算 ¥10,000） ⚠️",
      "- 外食 ¥8,000（予算 ¥8,000）",
    ]);
  });

  it("月の予算を超えていれば超えた額を出し、予算が1つも無ければ残りを出さない", () => {
    const base = { today: "2026-12-07", weekEntries: week, monthEntries: [entry({ amount: 160000 })], categories, categoryBudgets: [] };
    expect(weekText({ ...base, budgets: [{ month: "2026-12", amount: 150000 }] })).toContain("- 全体 ¥10,000 超え（予算 ¥150,000） ⚠️");
    expect(weekText({ ...base, budgets: [] })).not.toMatch(/残り|予算/);
  });

  it("記録の無い週はそう書く。年をまたぐ週は年も出す", () => {
    const text = weekText({ today: "2027-01-04", weekEntries: [], monthEntries: [], categories, budgets: [], categoryBudgets: [] });
    expect(text).toBe(["## かけいぼ 先週のまとめ", "-# 2026年12月28日(月)〜1月3日(日)", "記録はありませんでした"].join("\n"));
  });

  it("名前に入った記号は飾りにしない", () => {
    const cats = mergeCategories([{ id: "x1", name: "*おやつ_", order: 15, hidden: false }]);
    const text = weekText({ today: "2026-12-07", weekEntries: [entry({ categoryId: "x1" })], monthEntries: [], categories: cats, budgets: [], categoryBudgets: [] });
    expect(text).toContain("- \\*おやつ\\_ ¥100");
  });
});

describe("月のまとめ", () => {
  const categories = mergeCategories([{ id: "phone", name: "通信", order: 60, hidden: true }]);
  const base = {
    month: "2026-11",
    entries: [
      entry({ amount: 52300, categoryId: "food" }),
      entry({ amount: 8000, categoryId: "daily" }),
      entry({ amount: 7000, categoryId: "eatout" }),
      entry({ amount: 4000, categoryId: "phone" }),
    ],
    categories,
    budgets: [{ month: "2026-10", amount: 150000 }],
    categoryBudgets: [
      { month: "2026-10", categoryId: "food", amount: 50000 },
      { month: "2026-11", categoryId: "daily", amount: 10000 },
      { month: "2026-11", categoryId: "phone", amount: 3000 },
      { month: "2026-12", categoryId: "eatout", amount: 1000 },
    ],
    unsettled: [entry({ amount: 2000, settled: false, paidBy: "たろう" }), entry({ amount: 1200, settled: false, paidBy: "はなこ", date: "2026-10-30" })],
    incomes: [] as Entry[],
  };
  const income = (amount: number): Entry => entry({ amount, categoryId: "", income: true });

  it("先月の合計と予算との差、カテゴリ別、未精算の合計を出す。超えたカテゴリに印を付ける", () => {
    const text = monthText(base);
    expect(text).toBe(
      [
        "## かけいぼ 2026年11月のまとめ",
        "合計 **¥71,300**（予算 ¥150,000・残り ¥78,700）",
        "- 食費 ¥52,300（予算 ¥50,000・¥2,300 超え） ⚠️",
        "- 日用品 ¥8,000（予算 ¥10,000・残り ¥2,000）",
        "- 外食 ¥7,000",
        // 隠しているカテゴリの予算は使わない（アプリと同じ）
        "- 通信 ¥4,000",
        "未精算 **¥3,200**",
      ].join("\n"),
    );
    expect(text).not.toMatch(/みせの名前|たろう|はなこ/);
  });

  it("月の予算を超えたら超えた額を出す。予算も未精算も無ければその行を出さない", () => {
    expect(monthText({ ...base, budgets: [{ month: "2026-11", amount: 70000 }] })).toContain("合計 **¥71,300**（予算 ¥70,000・¥1,300 超え）");
    const plain = monthText({ ...base, budgets: [], categoryBudgets: [], unsettled: [] });
    expect(plain).not.toMatch(/予算|未精算|⚠️/);
  });

  it("収入があれば、支出の行のあとに収入と「収入−支出」を出す", () => {
    const text = monthText({ ...base, incomes: [income(150000), income(20000)] });
    expect(text.split("\n").slice(-3)).toEqual(["収入 **¥170,000**", "収入−支出 **¥98,700**", "未精算 **¥3,200**"]);
    // 支出の方が多ければマイナスで出す
    expect(monthText({ ...base, incomes: [income(50000)] })).toContain("収入−支出 **−¥21,300**");
    // 収入の無い月は今までと同じ文面
    expect(monthText(base)).not.toContain("収入");
  });

  it("支出が無く収入だけある月は「支出の記録はありませんでした」と書く", () => {
    expect(monthText({ ...base, entries: [], unsettled: [], incomes: [income(80000)] })).toBe(
      ["## かけいぼ 2026年11月のまとめ", "支出の記録はありませんでした", "収入 **¥80,000**", "収入−支出 **¥80,000**"].join("\n"),
    );
  });

  it("記録の無い月はそう書く。未精算が残っていればそれは出す", () => {
    expect(monthText({ ...base, entries: [] })).toBe(["## かけいぼ 2026年11月のまとめ", "記録はありませんでした", "未精算 **¥3,200**"].join("\n"));
  });
});
