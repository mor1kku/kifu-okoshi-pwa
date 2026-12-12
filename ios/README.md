# 棋譜おこし · iPhone ライブ試作 0.2.0

iOS 27の全画面共有で受信できた映像を端末内で読みます。固定された2D盤の平手初期配置から一局ずつが対象です。中継の実物盤、途中からの再生、指し直し、盤の切り替え、画面回転には対応していません。YouTube・ABEMAでの実機動作は未確認です。保護された映像は黒くなることがあります。映像を取得できない場合は共有を止めてください。

1. 視聴する動画を一手目の直前で止め、盤の向きが分かれば「先手が下」「後手が下」を選びます。自動では最初に動いた側から判定します。
2. 「画面共有を開始」で全画面共有に同意します。通知なども画面に含まれます。別アプリへ切り替えて初期配置を2秒ほど映し、再生してください。実際の初期配置が長く映るほど検出しやすくなります。
3. このアプリへ戻ると、それまでの指し手と要確認の印が見られます。「終了して確認」から「KIFを保存・共有」を選びます。共有が終了していれば最新の一局を再起動時に確認できます。次の共有で前の結果が置き換わるので先に書き出してください。

映像と音声は保存・送信しません。最長1時間で停止を試みます。iOSの共有表示からも停止できます。端末には途中までの棋譜・診断を保存します。画面の受信状況は冒頭の最大2400サンプルまで集計します。共有できる診断文には指し手を含めません。

## Macを持っていない場合の工程

1. この公開リポジトリのGitHub ActionsでiOSアプリをビルドします。標準の `xcode-27` runnerを使い、Appleのアカウント・証明書・秘密鍵は渡しません。
2. WindowsのAltStore Classicで自分のiPhone用に署名し直して入れられるかを試します。
3. アプリ内で署名プロファイルの画面取得権限を確認し、別アプリ中に変化する映像が届くかを調べます。
4. 初手、先後、駒の成り、持ち駒の打ち、手数を映像で照合してください。ライブ時の発熱・速度・取りこぼしは実機確認が必要です。

**無料のAppleアカウントでScreen Recording権限を付与できるかは未確認です。** AltStoreがIPAをインストールできても、必要な権限がなく開始できない可能性があります。現時点で有料のApple Developer Programへの登録は不要です。登録しても動作を確認したことにはなりません。

GitHubの[公開リポジトリ向け標準runner](https://docs.github.com/en/actions/how-tos/write-workflows/choose-where-workflows-run/choose-the-runner-for-a-job)は無料です。`xcode-27` はpreviewのため、提供状況・SDKが変わることがあります。大型runnerや有料のMacレンタルは使いません。

## Windowsから入れる手順

対象は **iOS 27以降の実機iPhone** です。AppleのサンプルではSimulator非対応とされているため、PC上の試験だけで画面取得成功とは判定しません。

1. GitHubの **Actions → Build iPhone capture probe → 成功した実行 → Artifacts** から `KifuCaptureProbe-0.2.0-resign` をダウンロードします。GitHubへのログインが必要です。ZIPの中の `KifuCaptureProbe-0.2.0-resign.ipa` を取り出してください。
2. [AltStore Classicの公式Windows手順](https://faq.altstore.io/altstore-classic/how-to-install-altstore-windows)に沿ってAltServerを用意します。Windows 10以降、Appleが配布するiTunes・iCloud、USB接続が前提です。Microsoft Store版との違いを公式手順で確認してください。
3. iPhoneをUSB接続して信頼し、AltServerからAltStore Classicを入れます。Appleアカウントは自分でAltServerに入力します。このリポジトリやGitHubには入力しません。iPhoneで開発元を信頼し、必要に応じてDeveloper Modeを有効にします。
4. IPAをiPhoneの「ファイル」に移し、AltStore Classicの **My Apps → ＋** から選んでインストールします。AltServerが動くWindowsとの接続が必要です。
5. 「棋譜・取得テスト」を開きます。インストールでエラーになる場合は、その文面を記録してください。アカウント情報・証明書・プロファイル全体を共有する必要はありません。

無料署名は通常[7日ごとの更新、AltStoreを含め3アプリまで](https://faq.altstore.io/altstore-classic/your-altstore)という制限があります。この試作は拡張を含まない1アプリです。成果物のGitHub保存は7日間です。期限が切れた場合はworkflowを再実行できます。

IPAは再署名に権限情報を渡すためのad-hoc署名付きです。Appleの有効な配布署名やprovisioning profileは含みません。IPAをタップするだけでインストールすることはできません。AltStore等での再署名後にも必要な権限が残るかは別途確認が必要です。

## 認識の仕組み

共有中に別アプリで受け取った画像を、最大辺1080画素の輝度画像に変換します。格子線・平手の配置から盤を見つけ、駒字の見本をその場で作ります。JavaScriptCoreで同梱の認識処理とtsshogi（MIT）を実行し、合法な候補と照合します。画面の大半が変化した場合や候補が競合した場合は保留します。高速再生・特殊効果・配信の編集で手が抜けた場合には、途中で追跡が止まることがあります。映像を取得できても、正確な棋譜とは限りません。

## ビルドと試験

リポジトリのルートで、Node.js 22とXcode 27を用意して実行します。

```sh
npm ci --ignore-scripts
npm run build:live
node --test tests/live.test.mjs
swift ios/check_engine.swift
swift test --package-path ios/ProbeCore
xcodebuild -project ios/KifuCaptureProbe.xcodeproj -scheme KifuCaptureProbe \
  -configuration Release -destination 'generic/platform=iOS' \
  -derivedDataPath build-ios CODE_SIGNING_ALLOWED=NO build
```

テストは、切替映像だけで成功にしないこと、フレームの凍結、短時間の受信後の途絶、複数の非表示区間、画像比較、診断の保存形式を検証します。Swiftコードのビルド・集計テストと実機の画面取得・署名・速度確認は別です。

## 採用したAPIと署名の制約

- [Apple公式サンプル：Capturing screen content on iOS](https://developer.apple.com/documentation/screencapturekit/capturing-screen-content-on-ios)：`SCContentSharingPicker`、`SCStream`、`screen-capture` background mode、`com.apple.developer.screen-recording`。
- [AltSignの署名処理](https://github.com/rileytestut/AltSign/blob/5b216f45162e2896df5f5927b373d26d66cb05ae/AltSign/Signing/ALTSigner.mm#L335-L375)：元IPAに権限を書くだけでは、Appleのプロファイルが許可しない権限は付与できません。
- [Apple：RPBroadcastSampleHandler](https://developer.apple.com/documentation/replaykit/rpbroadcastsamplehandler)：iOS 27の旧方式の制約。

Appleのサンプルを参考にした画面共有のライフサイクルは、同梱の `APPLE-SAMPLE-LICENSE.txt` に従います。独自の診断コードを含め、映像・音声を外部へ送る処理はありません。
