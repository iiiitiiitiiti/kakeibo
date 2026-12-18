/*
 * Discord へ送る週と月のまとめの中身を作る（docs/decisions/007）。
 * ここは計算と文面だけで、読みに行く・送るのは send-report.ts。
 * Node がそのまま読めるよう、import には .ts を付け、型だけの import は import type で書く。
 */
import {
  budgetFor,
  categoryBudgetsFor,
  dateLabel,
  isDate,
  monthLabel,
  monthOf,
  OTHER_ID,
  parseCategoryBudgetId,
  sum,
  totalsByCategory,
  yen,
} from "../src/model.ts";
import type { Budget, Category, CategoryBudget, Entry } from "../src/model.ts";

/* ---------- 日付（GitHub の機械は世界時で動くので、日本の日付に直して使う） ---------- */

/** その瞬間の日本の日付 YYYY-MM-DD */
export function jstDate(now: Date): string {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** 今日より前で、いちばん新しい「月曜〜日曜」の1週間 */
export function lastWeek(today: string): [string, string] {
  const [y, m, d] = today.split("-").map(Number);
  const sinceMonday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  const monday = addDays(today, -sinceMonday);
  return [addDays(monday, -7), addDays(monday, -1)];
}

export type ReportKind = "week" | "month";

/** その日に送るまとめ。月曜は先週分、1日は先月分（重なった日は両方） */
export function kindsDue(today: string): ReportKind[] {
  const due: ReportKind[] = [];
  if (lastWeek(today)[1] === addDays(today, -1)) due.push("week");
  if (today.endsWith("-01")) due.push("month");
  return due;
}

/* ---------- 保存先（Firestore の REST）の返す形から、アプリと同じ形へ ---------- */

export interface RestValue {
  stringValue?: string;
  /** 整数は文字列で返る */
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
}

export interface RestDoc {
  /** 文書の場所。家計簿の鍵が入っているので、画面にも記録にも出さない */
  name: string;
  fields?: Record<string, RestValue>;
}

const idOf = (d: RestDoc): string => d.name.slice(d.name.lastIndexOf("/") + 1);
const str = (v: RestValue | undefined): string | undefined => v?.stringValue;
const num = (v: RestValue | undefined): number | undefined =>
  v?.integerValue !== undefined ? Number(v.integerValue) : v?.doubleValue;

/** まとめに要る所だけを写す。メモと記録した人は載せないので読まない */
export function entryFromDoc(d: RestDoc): Entry {
  const f = d.fields ?? {};
  const date = str(f.date);
  const settled = f.settled?.booleanValue;
  return {
    id: idOf(d),
    amount: num(f.amount) ?? 0,
    categoryId: str(f.categoryId) ?? OTHER_ID,
    date: isDate(date) ? date : "1970-01-01",
    memo: "",
    addedBy: "",
    createdAt: 0,
    ...(typeof settled === "boolean" ? { settled, paidBy: str(f.paidBy) ?? "" } : {}),
  };
}

/** 収入。金額と日付だけを写す（メモと記録した人は載せない） */
export function incomeFromDoc(d: RestDoc): Entry {
  const f = d.fields ?? {};
  const date = str(f.date);
  return {
    id: idOf(d),
    amount: num(f.amount) ?? 0,
    categoryId: "",
    date: isDate(date) ? date : "1970-01-01",
    memo: "",
    addedBy: "",
    createdAt: 0,
    income: true,
  };
}

export function categoryFromDoc(d: RestDoc): Category {
  const f = d.fields ?? {};
  return {
    id: idOf(d),
    name: str(f.name) || "（名前なし）",
    order: num(f.order) ?? 999,
    hidden: f.hidden?.booleanValue === true,
  };
}

export function budgetFromDoc(d: RestDoc): Budget[] {
  const amount = num(d.fields?.amount);
  return amount === undefined ? [] : [{ month: idOf(d), amount }];
}

export function categoryBudgetFromDoc(d: RestDoc): CategoryBudget[] {
  const id = parseCategoryBudgetId(idOf(d));
  const amount = num(d.fields?.amount);
  return id && amount !== undefined ? [{ ...id, amount }] : [];
}

/* ---------- 文面（Discord の書式） ---------- */

/** 2人が付けた名前の中の、Discord に飾りとして読まれる記号を逃がす */
const plain = (s: string): string => s.replace(/[\\*_~`|]/g, "\\$&");

/** アプリの「今月」のカテゴリ別と同じ言い方 */
const againstBudget = (total: number, limit: number): string =>
  `予算 ${yen(limit)}・${total > limit ? `${yen(total - limit)} 超え` : `残り ${yen(limit - total)}`}`;

const OVER_MARK = " ⚠️";

/** その月に使うカテゴリごとの予算。アプリと同じく、隠しているカテゴリの予算は使わない */
function limitsFor(month: string, list: readonly CategoryBudget[], cats: readonly Category[]): Map<string, number> {
  const limits = categoryBudgetsFor(month, list);
  for (const c of cats) if (c.hidden) limits.delete(c.id);
  return limits;
}

/** 「今月の残り」に並べる1行。使った額が予算を超えていれば超えた額と印 */
const leftLine = (name: string, spent: number, limit: number): string =>
  `- ${name} ${spent > limit ? `${yen(spent - limit)} 超え` : yen(limit - spent)}（予算 ${yen(limit)}）${spent > limit ? OVER_MARK : ""}`;

const NO_ENTRIES = "記録はありませんでした";

export interface WeekData {
  /** 送る日（日本の日付） */
  today: string;
  /** 先週（lastWeek(today)）の記録 */
  weekEntries: readonly Entry[];
  /** 今月の記録（残りを出すため） */
  monthEntries: readonly Entry[];
  categories: readonly Category[];
  budgets: readonly Budget[];
  categoryBudgets: readonly CategoryBudget[];
}

export function weekText(p: WeekData): string {
  const [from, to] = lastWeek(p.today);
  const lines = ["## かけいぼ 先週のまとめ", `-# ${dateLabel(from, p.today)}〜${dateLabel(to, p.today)}`];
  if (p.weekEntries.length === 0) {
    lines.push(NO_ENTRIES);
  } else {
    lines.push(`合計 **${yen(sum(p.weekEntries))}**`);
    for (const t of totalsByCategory(p.weekEntries, p.categories)) {
      lines.push(`- ${plain(t.category.name)} ${yen(t.total)}`);
    }
  }
  // 今月の残り。月の予算と、カテゴリごとの予算のうち、決めてあるものだけ並べる（まだ使っていないカテゴリも出す）
  const month = monthOf(p.today);
  const left: string[] = [];
  const budget = budgetFor(month, p.budgets);
  if (budget !== null) left.push(leftLine("全体", sum(p.monthEntries), budget));
  const limits = limitsFor(month, p.categoryBudgets, p.categories);
  const spent = new Map(totalsByCategory(p.monthEntries, p.categories).map((t) => [t.category.id, t.total]));
  for (const c of p.categories) {
    const limit = limits.get(c.id);
    if (limit !== undefined) left.push(leftLine(plain(c.name), spent.get(c.id) ?? 0, limit));
  }
  if (left.length) lines.push("**今月の残り**", ...left);
  return lines.join("\n");
}

export interface MonthData {
  /** まとめる月 YYYY-MM */
  month: string;
  entries: readonly Entry[];
  categories: readonly Category[];
  budgets: readonly Budget[];
  categoryBudgets: readonly CategoryBudget[];
  /** 送る時点で未精算の記録（月をまたいだ全部） */
  unsettled: readonly Entry[];
  /** その月の収入（共通の財布に入ったお金） */
  incomes: readonly Entry[];
}

export function monthText(p: MonthData): string {
  const lines = [`## かけいぼ ${monthLabel(p.month)}のまとめ`];
  const income = sum(p.incomes);
  if (p.entries.length === 0) {
    // 収入だけある月は、何も記録が無いように読めないよう「支出の」と書く
    lines.push(income > 0 ? "支出の記録はありませんでした" : NO_ENTRIES);
  } else {
    const total = sum(p.entries);
    const budget = budgetFor(p.month, p.budgets);
    lines.push(`合計 **${yen(total)}**${budget !== null ? `（${againstBudget(total, budget)}）` : ""}`);
    const limits = limitsFor(p.month, p.categoryBudgets, p.categories);
    for (const t of totalsByCategory(p.entries, p.categories)) {
      const limit = limits.get(t.category.id);
      const note = limit !== undefined ? `（${againstBudget(t.total, limit)}）` : "";
      const mark = limit !== undefined && t.total > limit ? OVER_MARK : "";
      lines.push(`- ${plain(t.category.name)} ${yen(t.total)}${note}${mark}`);
    }
  }
  // 収入の無い月は今までと同じ文面にする。「収入−支出」は未精算の支出も引くので、財布の残高とは呼ばない
  if (income > 0) lines.push(`収入 **${yen(income)}**`, `収入−支出 **${yen(income - sum(p.entries))}**`);
  const unsettled = sum(p.unsettled.filter((e) => e.settled === false));
  if (unsettled > 0) lines.push(`未精算 **${yen(unsettled)}**`);
  return lines.join("\n");
}
