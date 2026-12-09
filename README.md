# 班級職務分配表

[正式網站](https://class-accounts-zoe-20261206.web.app/roles/)與班級權限中心共用登入、名冊和觀看權限。管理員會即時取得 Firestore 名冊的座號和姓名，可分配班級幹部與小老師、管理職務，並匯出完整總表。每項職務可指派給一位學生，同一位學生可以兼任。已開通觀看權限的訪客、家長和學生會依職務看到指派座號。家長與學生須先經權限中心核准。

## 批次名單與職務維護

- **整班貼上**可輸入一行一個姓名，名單會依座號排列。也可從試算表複製「座號、姓名」兩欄。
- **匯入 CSV**接受「姓名」單欄或「座號、姓名」兩欄，支援 UTF-8 和 Big5。正式站會依班級權限中心規則登錄未填寫的姓名。
- **匯出 CSV**會下載包含座號、姓名、班級幹部與小老師的完整學生總表。
- 職務的更名會保留指派。確認刪除時會一併取消該職務的指派。

## 本機預覽

在此目錄執行 `python3 -m http.server 8765 --bind 127.0.0.1 --directory public`，開啟[本機預覽](http://127.0.0.1:8765/)。示範資料只儲存於瀏覽器。

## 部署

正式職務表與 Firestore 規則由相鄰的 `class_accounts` 專案部署。該專案會將此處的 `public` 打包到 `/roles/`。若不是相鄰目錄，可使用 `CLASS_ROLE_SOURCE` 指定本專案路徑。

```sh
cd ../class_accounts
firebase deploy --only firestore:rules,hosting --project class-accounts-zoe-20261206
```

原本的 Hosting 網址會重新導向班級權限中心的職務表。更新舊網址的轉址時，在本專案執行 `firebase deploy --only hosting --project class-role-board-6e92`。
