# 班級職務分配表

預設提供 1 至 30 號學生、22 項班級幹部與 18 項小老師職務。可以編輯學生姓名、依座號或姓名搜尋，以及新增兩個類別的職務。每項職務可指派給一位學生，也可取消指派。同一位學生可以兼任多項職務，學生總表會即時反映結果。

## 本機預覽

在專案目錄執行：

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory public
```

開啟 [本機預覽](http://127.0.0.1:8080)。這個模式的資料保存在瀏覽器內，與雲端分配表各自獨立。

## 部署到 Firebase

1. 在 [Firebase Console](https://console.firebase.google.com/) 建立或選擇專案，並註冊一個 Web 應用程式。
2. 建立 Cloud Firestore 的預設資料庫。在 Authentication 的登入方式中啟用 Google，並設定專案支援電子郵件。
3. 安裝 Firebase CLI 並登入，然後在專案目錄執行以下命令。將 `YOUR_PROJECT_ID` 換成 Firebase 專案 ID。

   ```sh
   firebase login
   firebase deploy --only hosting,firestore:rules --project YOUR_PROJECT_ID
   ```

4. 開啟 CLI 輸出的 Hosting 網址，選擇「以 Google 登入」。使用同一個帳號可跨裝置同步分配表。

Hosting 透過預留路徑 `/__/firebase/init.json` 提供 Web 設定。Firestore 規則只允許登入者讀寫自己 UID 底下的分配表。登入後首次儲存時會建立該帳號的資料文件。
