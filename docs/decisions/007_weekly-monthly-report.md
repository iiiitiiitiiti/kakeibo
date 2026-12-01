## 007. 週と月のまとめは、GitHub Actions が毎朝 Firestore を読んで Discord へ送る

- 日付: 2026-12-01
- 対象: 新しく足した `.github/workflows/report.yml`・`scripts/report.ts`・`scripts/send-report.ts`・`tests/report.test.ts`、`tsconfig.app.json`

### 決定

週と月のまとめを Discord へ送る。`report.yml` が毎朝 22:55（世界時。日本の 7:55）に `node scripts/send-report.ts` を動かし、日本の日付で月曜なら先週（月〜日）、1日なら先月のまとめを送る。ほかの日は何もせずに終わる。

- 家計簿は Firestore の REST を鍵つきの場所（`books/{鍵}/…`）で読む。`firestore.rules` は鍵が合えば読むことを許すので、ログインの仕組みは足さない。書き込みはしない。
- 鍵は GitHub のシークレット `BOOK_KEY`、送り先は公開の知らせと同じ `DISCORD_WEBHOOK_URL`。
- スクリプトは Node の標準の機能だけで動かす（`fetch` と、`.ts` をそのまま読む機能。Node 24）。`npm ci` はしない。
- 計算と文面は `scripts/report.ts` の関数に分け、`tests/report.test.ts` で確かめる。合計・カテゴリ別・予算は `src/model.ts` の関数を使う。

本人に3点を聞いて決めた（2026-12-01）: 中身は「合計・カテゴリ別・残り・未精算」で記録の1件ずつや店名は載せない／送るのは月曜の朝8時と毎月1日の朝8時／鍵は GitHub に預ける。

### 比較した代替案

| 案 | 却下理由 |
|---|---|
| Oracle の VM の bot から送る | 家計簿の鍵を VM にも置くことになる。かけいぼは bot とつながない決まり（DESIGN.md） |
| この Mac の定期実行で送る | Mac が眠っている朝は送れない |
| Firebase の定期実行（Cloud Functions） | 有料の契約（Blaze）が要る |
| 月曜用と1日用に cron を2つ書く | 月の最後の日は cron で書けない。2つが同じ日に重なったときの動きも読みにくい。毎朝1回動かしてスクリプトが日本の日付で決める方が確かめやすい |
| `tsx` などを足して TypeScript を動かす | シークレットを持つ流れで `npm ci` をすることになり、入れた部品に鍵を読まれる余地ができる。標準の機能で足りる |
| `notify-discord.sh` に足す | 公開の知らせは3つのリポで同じ中身にする決まり（005）。かけいぼだけの機能を混ぜない |

### 本人の指定から変えた点

週の「今月の予算の残り」は、月の予算の残り1行のつもりで聞いた。作る途中で本物の家計簿を数だけ確かめると、月の予算は決めておらず、カテゴリごとの予算だけが決めてあった。そのままでは残りの行が出ない。月の予算とカテゴリごとの予算のうち、決めてあるものを「今月の残り」として並べる形にした。

### 影響範囲

- リポは公開で、Actions の記録も誰でも読める。`send-report.ts` は「送った」「送る日ではない」と失敗の番号（HTTP の番号）だけを出す。鍵の入った URL や Firestore の文書の `name`（鍵を含む）は出さない。`fetch` の失敗も中身を出さずに言い換える。
- `BOOK_KEY` が無いとき、毎朝の分は何も送らず成功で終わる（公開の知らせと同じ扱い）。手で動かしたときは失敗にする。
- GitHub の時刻で動く流れは遅れることがあり、混んでいると飛ばされることもある。飛ばされた分は `gh workflow run report.yml -f kind=week`（または `month`）で送り直す。送ったかどうかは覚えていないので、同じ日に2回動かすと2通届く。
- 公開のリポでは、60日コミットが無いと時刻で動く流れが止められる。毎朝の最後に、流れを有効にし直す API（`PUT …/actions/workflows/report.yml/enable`）を呼んで防ぐ。これで止まらなくなるかは未確認（60日たたないと確かめられない）。止まったら GitHub の Actions の画面で有効にし直す。
- `tsconfig.app.json` に `scripts` と `allowImportingTsExtensions` を足した。Node が読めるよう、`scripts/` の import は `.ts` を付けて書く。`src/model.ts` に Node が読めない書き方（`enum` など）を足すとまとめが動かなくなる。`tests/report.test.ts` は Vite が読むので、これには気づけない。
- 鍵を作り直したら `BOOK_KEY` も入れ直す（DESIGN.md「鍵を作り直すとき」に足した）。

### 検証

- `tests/report.test.ts`（送る日・先週の範囲・年またぎ・週と月の文面・名前の記号・保存先から読んだ形）。
- 手元で `send-report.ts` を動かし、送る日でない・鍵が無い（毎朝と手動）・違う鍵（403 で失敗し、番号だけ出る）を確かめた。
- 本物の鍵で週と月を `DRY_RUN` で作り、行数と見出しだけを数えて読めることを確かめた（中身は見ていない）。
- GitHub Actions の上で動かして Discord に届くことは、`BOOK_KEY` の登録のあとに確かめる。
