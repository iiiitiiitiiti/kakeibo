/*
 * 週と月のまとめを Discord へ送る（docs/decisions/007）。.github/workflows/report.yml が毎朝呼ぶ。
 * 家計簿は読むだけで、何も書かない。
 *
 * このリポは公開で、GitHub Actions の記録も誰でも読める。
 * そのため金額・カテゴリの名前・鍵・鍵の入った場所（URL や文書の name）は console に出さない。
 * 出してよいのは「送った」「送る日ではない」と、失敗したときの番号だけ。
 *
 * 環境変数:
 *   BOOK_KEY             家計簿の鍵（共有リンクの #k= の後ろ）。GitHub のシークレットから渡す
 *   DISCORD_REPORT_WEBHOOK_URL  送り先。まとめ用のチャンネル（公開の知らせとは別。docs/decisions/009）
 *   REPORT_KIND          auto（月曜なら週・1日なら月。既定）／week／month
 * 手元で確かめるとき:
 *   DRY_RUN=1            送らずに文面を出す（Actions では使わない。記録に残るため）
 *   REPORT_TODAY         今日の日付を YYYY-MM-DD で指定する
 */
import { addMonths, isDate, mergeCategories, monthOf, monthRange } from "../src/model.ts";
import {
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
} from "./report.ts";
import type { ReportKind, RestDoc, RestValue } from "./report.ts";

const DOCS = "https://firestore.googleapis.com/v1/projects/kakeibo-c2f4e1/databases/(default)/documents";

/** 記録に出してよい文だけを持つ失敗。ほかの失敗は中身を出さない */
class Failure extends Error {}

async function call(what: string, url: string, init?: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new Failure(`${what}につながりませんでした`);
  }
  if (!res.ok) throw new Failure(`${what}に失敗しました（${res.status}）`);
  return res.status === 204 ? null : res.json();
}

interface Filter {
  field: string;
  op: "EQUAL" | "GREATER_THAN_OR_EQUAL" | "LESS_THAN_OR_EQUAL";
  value: RestValue;
}

/** 記録を条件で読む（アプリが今月・未精算を読むのと同じ条件）。収入は incomes から読む */
async function entries(book: string, filters: Filter[], collectionId: "entries" | "incomes" = "entries") {
  const fieldFilters = filters.map((f) => ({ fieldFilter: { field: { fieldPath: f.field }, op: f.op, value: f.value } }));
  const rows = (await call("記録の読み込み", `${book}:runQuery`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        where: fieldFilters.length === 1 ? fieldFilters[0] : { compositeFilter: { op: "AND", filters: fieldFilters } },
      },
    }),
  })) as { document?: RestDoc }[];
  const read = collectionId === "incomes" ? incomeFromDoc : entryFromDoc;
  return rows.flatMap((r) => (r.document ? [read(r.document)] : []));
}

// 収入が読めなければ、収入の抜けたまとめを送らずに止める（読み込みの失敗で全体が止まる）
const between = (book: string, from: string, to: string, collectionId: "entries" | "incomes" = "entries") =>
  entries(
    book,
    [
      { field: "date", op: "GREATER_THAN_OR_EQUAL", value: { stringValue: from } },
      { field: "date", op: "LESS_THAN_OR_EQUAL", value: { stringValue: to } },
    ],
    collectionId,
  );

/** カテゴリや予算を全部読む */
async function list(book: string, name: string): Promise<RestDoc[]> {
  const docs: RestDoc[] = [];
  let token = "";
  do {
    const page = (await call("設定の読み込み", `${book}/${name}?pageSize=300${token && `&pageToken=${encodeURIComponent(token)}`}`)) as {
      documents?: RestDoc[];
      nextPageToken?: string;
    };
    docs.push(...(page.documents ?? []));
    token = page.nextPageToken ?? "";
  } while (token);
  return docs;
}

async function textFor(kind: ReportKind, book: string, today: string): Promise<string> {
  const categories = mergeCategories((await list(book, "categories")).map(categoryFromDoc));
  const budgets = (await list(book, "budgets")).flatMap(budgetFromDoc);
  const categoryBudgets = (await list(book, "catBudgets")).flatMap(categoryBudgetFromDoc);
  if (kind === "week") {
    const [from, to] = lastWeek(today);
    return weekText({
      today,
      weekEntries: await between(book, from, to),
      monthEntries: await between(book, ...monthRange(monthOf(today))),
      categories,
      budgets,
      categoryBudgets,
    });
  }
  const month = addMonths(monthOf(today), -1);
  return monthText({
    month,
    entries: await between(book, ...monthRange(month)),
    categories,
    budgets,
    categoryBudgets,
    unsettled: await entries(book, [{ field: "settled", op: "EQUAL", value: { booleanValue: false } }]),
    incomes: await between(book, ...monthRange(month), "incomes"),
  });
}

async function main(): Promise<void> {
  const env = process.env;
  const today = isDate(env.REPORT_TODAY) ? env.REPORT_TODAY : jstDate(new Date());
  const asked = env.REPORT_KIND;
  const manual = asked === "week" || asked === "month";
  const kinds: ReportKind[] = manual ? [asked] : kindsDue(today);
  if (kinds.length === 0) {
    console.log("今日は送る日ではありません");
    return;
  }

  const dryRun = Boolean(env.DRY_RUN);
  const key = /[0-9a-f]{32}/.exec(env.BOOK_KEY ?? "")?.[0];
  const webhook = (env.DISCORD_REPORT_WEBHOOK_URL ?? "").replace(/\s/g, "");
  const missing = !key ? "BOOK_KEY" : !webhook && !dryRun ? "DISCORD_REPORT_WEBHOOK_URL" : "";
  if (missing) {
    // 毎朝の分は、シークレットを入れる前でも失敗にしない（公開の知らせと同じ扱い）。手で動かしたときは失敗にして気づけるようにする
    if (manual) throw new Failure(`${missing} が無いので送れません`);
    console.log(`${missing} が無いので送りません`);
    return;
  }

  const book = `${DOCS}/books/${key}`;
  for (const kind of kinds) {
    const text = await textFor(kind, book, today);
    if (dryRun) {
      console.log(text);
      continue;
    }
    await call("Discord への送信", webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: [...text].slice(0, 1900).join(""), allowed_mentions: { parse: [] } }),
    });
    console.log(kind === "week" ? "先週のまとめを送りました" : "先月のまとめを送りました");
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Failure ? e.message : "途中で失敗しました");
  process.exitCode = 1;
});
