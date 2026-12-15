# 影の舞（Shadow Dance）

[简体中文](../../README.md) · [English](en.md) · **日本語** · [Русский](ru.md) · [Deutsch](de.md)

影の舞は、Spine を使った制作フローに対応する、無料のオープンソース 2D ボーンアニメーションエディターです。既存のプロジェクトを読み込んでスライスに直接描き込み、繰り返し作業を CLI、ヘッドレス API、MCP で自動化できます。

[Windows x64 ポータブル版をダウンロード](https://github.com/niladminnil/shadow-dance/releases/download/v0.7.0/Shadow-Dance-v0.7.0-Windows-x64.zip) · [v0.7.0 のリリースノート](https://github.com/niladminnil/shadow-dance/releases/tag/v0.7.0#日本語)

## v0.7.0 の新機能

「ファイル」から「**星の配達員 · パーティクルと軌跡**」を開き、`walk` を約 0.48 秒まで進めます。足元に火花が散り、アンテナの先が光ります。`wave` に切り替えると花びらが舞います。

![星の配達員のボーン表示。丸い根元の中心に回転軸があり、選択中のボーンは金色で表示される](../images/bones-070.png)

- ボーンは根元が丸く、先端に向かって細くなります。回転中心は濃い色の点、選択中のボーンは金色で表示されます。「**ボーンの外観**」で太さや不透明度を調整できます。重なったボーンは Ctrl＋クリックで順に選択できます。
- 「**ポーズライブラリ**」には全身、選択したボーンとその子孫、または単一のボーンを登録できます。左右反転やブレンドの結果を確認してから、別のアニメーションにキーフレームを書き込めます。
- エミッターをボーンに取り付けるか、ワールド空間に置きます。着地のたびに火花を出すには、連続発生率を 0 にして `step` イベントで一斉発生させます。

## ゲーム向けの書き出し方法

**Unity／Godot 4 のリアルタイムボーン**では、ゲーム内でスキンの切り替え、アニメーションのブレンド、イベントの受信、ボーンの操作ができます。パッケージにはボーンとメッシュのウェイトが含まれます。IK と物理演算は書き出し時にサンプリングされ、ゲーム内でボーンを変更しても再計算されません。

**ゲーム再生パック**では、パーティクルや軌跡を各フレームに焼き込みます。書き出した後でボーン単位の操作はできません。リアルタイムボーンにはパーティクルは含まれません。

回帰テストは全 66 件に合格しました。Godot 4.5.1 でベイク済みの 180 フレームを描画し、抽出した 11,692,800 ピクセルすべてが許容誤差内に収まりました。Unity 用 C# コードはオフラインで 1,290 ポーズを照合し、2 組の UnityEngine アセンブリに対してコンパイルできました。**Unity Editor での読み込み、シェーダー、描画は未検証です。** 各 ZIP にベイク用の `Verify-Unity.ps1` またはリアルタイム用の `Verify-UnityRig.ps1` が入っています。

![影の舞で紙箱の配達ロボットのアニメーションをプレビューしている画面。ボーン、スロット、タイムラインが表示されている](../ui.png)

## 素材からアニメーションまで

- **リギングとキーフレーム**。ボーン、スロット、スキン、メッシュ、ウェイト、IK、キーフレームを編集できます。タイムラインの表示は秒とフレームで切り替えられ、再生速度も個別に調整できます。
- **スライスに直接描画**。編集対象のスライスをロックし、筆圧対応ブラシ、消しゴム、スポイト、カラーパレットで描画できます。Photoshop の `.abr` サンプルブラシ先端と `.aco` スウォッチを読み込めます。描きやすい角度にスライスの表示を回転できます。
- **プレビューと書き出し**。同じプロジェクトから透過 PNG、連番 PNG、GIF、スプライトシート、スキン差し替え用の情報を含むレイヤー付き PSD を書き出せます。Spine、SCML、Don’t Starve Together のアニメーションパッケージにも出力できます。
- **テンプレートから始める**。「ファイル」メニューの「紙箱の配達ロボット」には待機、歩行、手を振る動作、「潮のランタン」には浮遊、遊泳、発光のアニメーションが入っています。どちらにも編集できるボーン、アトラス、アニメーション、生成用のソースファイルが付属します。[テンプレートのライセンス](../../samples/LICENSE.md)

## 読み込みと形式変換

Don’t Starve Together のアニメーションパッケージと Spriter SCML プロジェクトは、どちらも Spine の汎用形式（JSON、`.atlas`、テクスチャ）と相互変換できます。Spriter の `.scml` を対応するテクスチャと一緒に読み込むと、ゲーム用のアニメーション ZIP を影の舞から直接ビルドできます。

| 形式 | 対応範囲 |
| --- | --- |
| Spine | Spine 3.8～4.3 の JSON と対応する `.skel` をアトラス、テクスチャと一緒に読み込めます。書き出しは 3.8.75／4.2.0／4.3.0 の JSON とアトラス、テクスチャに対応します。`.skel` の書き出しと `.spine` の直接編集には対応していません。 |
| Spriter / DragonBones | Spriter SCML と DragonBones JSON の読み込み・書き出しに対応。SCML ではキャラクターマップを扱い、メッシュをスプライトにベイクできます。 |
| Live2D Cubism | `motion3.json` と `exp3.json` のパラメーターを読み込み、書き出せます。モデルのプレビューとベイクには、モデル一式と対応する Cubism Core for Web を別途用意してください。 |
| Don’t Starve Together | アニメーション ZIP と暗号化されていない DYN を直接読み込めます。複数のパッケージから `anim.bin`、`build.bin`、`.tex` を順に追加することもできます。読み込んだアニメーションや素材を編集し、利用可能な外観（Build）を切り替え、`anim.bin`、`build.bin`、`atlas-*.tex` を含むゲーム用アニメーション ZIP に再ビルドできます。 |
| ベクター画像とビットマップ | SVG、PNG、JPEG、WebP、GIF、レイヤー付き PSD をウィンドウに直接ドロップできます。AI と PDF は一部のベクター要素に対応しています。対応する CDR は画像全体として読み込むか、オブジェクトごとに分割できます。 |
| Flash / Animate | FLA／XFL からビットマップのインスタンスとキーフレームを読み込めます。一部の SWF からは埋め込まれたビットマップを取り出せます。 |

影の舞のネイティブ形式 `.ossa.json` では、アニメーションとテクスチャをプロジェクトにまとめて保存できます。変換結果の再現性は、形式のバージョンや変換できるオブジェクトの種類によって異なります。[ファイル形式と座標の規約](../FORMATS.md)

Ctrl＋S で単一の `.ossa.json` に保存し、Ctrl＋Alt＋S でフォルダーに差分保存できます。`.ossadir.json` と `objects` フォルダーは一緒に保管してください。インタラクティブ HTML には元のプロジェクトとテクスチャも含まれます。

## Windows ポータブル版

1. `Shadow-Dance-v0.7.0-Windows-x64.zip` をダウンロードし、すべて展開します。
2. `Shadow Dance.exe` をダブルクリックします。同じフォルダーにある 3 つの WebView2 DLL もそのまま配置してください。対応 OS は Windows 10／11 x64 です。デスクトップアプリの起動には Microsoft Edge WebView2 Runtime が必要です。
3. 素材をウィンドウにドロップするか、「ファイル」メニューからテンプレートを開きます。上部の 🌐 から表示言語を切り替えられます。選んだ言語はデスクトップ版に保存されます。

`animcli.exe` が付属しています。ヘッドレスレンダリングには、ローカルの Microsoft Edge を使用します。

## 表示言語

| 言語 | アプリ名 |
| --- | --- |
| 简体中文 | 影舞 |
| English | Shadow Dance |
| 日本語 | 影の舞 |
| Русский | Танец теней |
| Deutsch | Schattentanz |

CLI のヘルプも各言語で表示できます。日本語の場合は `animcli.exe --help --lang ja` を実行します。

## MCP とヘッドレス API

スクリプトからプロジェクトを開いて内容を調べたり、ボーンやキーフレームを編集したり、コマンドの一括実行や PNG レンダリングを行ったりできます。ヘッドレスホストは、トークン認証付きの `/v1` HTTP/JSON API をローカルで提供します。MCP では、`ossa_open_project`、`ossa_render`、`ossa_batch` などのツールを stdio 経由で利用できます。

MCP クライアントの `command` に展開先の `animcli.exe` を指定し、引数を `mcp` のみに設定します。ワークスペース外にあるプロジェクトのフォルダーには、必要に応じてアクセスを許可できます。[MCP クライアントの設定と API の例](../MCP.md)

リポジトリのルートで実行する CLI の例です。

```powershell
New-Item -ItemType Directory -Force exports | Out-Null
node cli/animcli.mjs server start --app . --allow-write exports
node cli/animcli.mjs project open samples/paper-robot/paper-robot.json
node cli/animcli.mjs render frame --anim idle --time 0.4 --out exports/paper-robot-idle.png
node cli/animcli.mjs server stop
```

## ソースコードから実行・ビルド

Node.js 22 以降を使い、リポジトリのルートで `node serve.mjs . 8730` を実行します。続いて WebGL2 対応ブラウザーで [ローカルエディター](http://127.0.0.1:8730/) を開きます。

Windows ポータブル版のビルドには、x64 版の Node.js と対応するライセンスファイル、.NET Framework の C# コンパイラ、WebView2 SDK が必要です。既定の出力先は `dist/` です。[ビルドオプション](../../pack/README.txt)

```powershell
powershell -ExecutionPolicy Bypass -File pack/fetch-webview2.ps1
powershell -ExecutionPolicy Bypass -File pack/build.ps1
powershell -ExecutionPolicy Bypass -File pack/build-cli.ps1
```

## ライセンス

影の舞のソースコードは [GPL-3.0-only](../../LICENSE) で公開しています。オリジナルのアニメーションテンプレートは [CC0 1.0](../../samples/LICENSE.md) です。Windows ポータブル版には Node.js と WebView2 のライセンスおよび通知文書が付属します。
