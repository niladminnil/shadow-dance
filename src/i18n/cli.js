import { defaultLocale, languages, normalizeLocale, productName } from './index.js'

const languageCodes = Object.keys(languages)
export const cliLanguageOptions = languageCodes.join('|')
const introduction = (name) => [
  name + '命令行工具',
  name + ' command-line tool',
  name + ' コマンドラインツール',
  'Командная строка «' + name + '»',
  name + ' – Kommandozeilenwerkzeug',
]
const commandsTitle = ['命令', 'Commands', 'コマンド', 'Команды', 'Befehle']
const optionsTitle = ['通用选项', 'Common options', '共通オプション', 'Общие параметры', 'Allgemeine Optionen']

const commands = [
  ['dst check <dir|file> ... [--together]', ['独立检查每个饥荒分包目录。末尾加 --together 合并检查', 'Check DST folders independently or combine inputs with --together', 'DST フォルダーを個別に検査。末尾の --together で結合', 'Проверить папки DST по отдельности или вместе с --together', 'DST-Ordner einzeln oder mit --together gemeinsam prüfen']],
  ['server start [--allow <dir>] [--allow-write <dir>] [--desktop]', ['启动实例，可指定读写工作区', 'Start an instance with optional read and write workspaces', 'インスタンスを起動し、読み取り・書き込み先を指定', 'Запустить экземпляр с указанными каталогами чтения и записи', 'Instanz starten und optional Arbeitsordner zum Lesen und Schreiben angeben']],
  ['server status | server stop', ['查看或停止实例', 'Inspect or stop the instance', 'インスタンスの状態を表示、または停止', 'Проверить или остановить экземпляр', 'Status der Instanz anzeigen oder die Instanz beenden']],
  ['health', ['查看实例健康状态', 'Check instance health', 'インスタンスの稼働状況を確認', 'Проверить состояние экземпляра', 'Prüfen, ob die Instanz betriebsbereit ist']],
  ['project open <file> [--split]', ['打开工程，--split 将 CDR 按对象分拆', 'Open a project. --split imports CDR by object', 'プロジェクトを開く。--split で CDR をオブジェクトごとに読み込む', 'Открыть проект. --split разделяет CDR по объектам', 'Projekt öffnen. Mit --split wird eine CDR-Datei nach Objekten aufgeteilt']],
  ['project save <file> [--dry-run]', ['保存 .ossa.json 工程', 'Save an .ossa.json project', '.ossa.json プロジェクトを保存', 'Сохранить проект .ossa.json', '.ossa.json-Projekt speichern']],
  ['project export-skel --out <file.skel|file.zip> [--version 4.2|4.3] [--omit-studio] [--dry-run]', ['导出 Spine 4.2 / 4.3 二进制或图集包', 'Export Spine 4.2 / 4.3 binary or atlas bundle', 'Spine 4.2 / 4.3 バイナリまたはアトラス一式', 'Экспорт Spine 4.2 / 4.3 или архива с атласом', 'Spine 4.2 / 4.3 als Binärdatei oder Atlaspaket exportieren']],
  ['project export-dst [--out <file>] [--name <name>] [--fps <n>] [--max-size <n>] [--padding <n>]', ['导出饥荒联机版动画 ZIP', 'Export a Don’t Starve Together animation ZIP', 'Don’t Starve Together のアニメーションを ZIP で書き出す', 'Экспортировать анимацию Don’t Starve Together в ZIP', 'Animation für Don’t Starve Together als ZIP exportieren']],
  ['scene query [--depth <n>] [--select <kind>]', ['查询场景结构', 'Query the scene structure', 'シーン構造を照会', 'Запросить структуру сцены', 'Szenenstruktur abfragen']],
  ['render frame [--anim <name>] [--time <seconds>] [--width <n>] [--height <n>] [--flip] [--out <png>]', ['渲染当前或指定动画帧', 'Render the current frame or a specified animation frame', '現在または指定したアニメーションフレームを描画', 'Отрисовать текущий или указанный кадр анимации', 'Aktuelles Bild oder angegebenes Animationsbild rendern']],
  ['validate', ['验证当前工程', 'Validate the current project', '現在のプロジェクトを検証', 'Проверить текущий проект', 'Aktuelles Projekt prüfen']],
  ['tool list | openapi', ['列出工具或输出 OpenAPI 定义', 'List tools or print the OpenAPI definition', 'ツール一覧または OpenAPI 定義を表示', 'Вывести список инструментов или описание OpenAPI', 'Werkzeuge auflisten oder die OpenAPI-Definition ausgeben']],
  ['plugin run <recipe.json> [--args <json>] [--dry-run]', ['运行声明式动画插件', 'Run a declarative animation plugin', '宣言型アニメーションプラグインを実行', 'Запустить декларативный плагин анимации', 'Deklaratives Animationsplugin ausführen']],
  ['exec <command> [--args <json> | --file <file>] [--dry-run]', ['运行工具命令', 'Run a tool command', 'ツールコマンドを実行', 'Выполнить команду инструмента', 'Einen Werkzeugbefehl ausführen']],
  ['batch --args <json> | batch --file <file>', ['批量运行工具命令', 'Run a batch of tool commands', 'ツールコマンドを一括実行', 'Выполнить пакет команд', 'Mehrere Werkzeugbefehle gesammelt ausführen']],
  ['txn begin | txn commit --token <token> | txn rollback --token <token>', ['开始、提交或回滚事务', 'Begin, commit, or roll back a transaction', 'トランザクションを開始、コミット、またはロールバック', 'Начать, подтвердить или откатить транзакцию', 'Transaktion beginnen, übernehmen oder zurückrollen']],
  ['log list [--limit <n>]', ['查看实例日志', 'List instance logs', 'インスタンスのログを表示', 'Показать журналы экземпляра', 'Protokoll der Instanz anzeigen']],
  ['agent brief | agent chat [--goal <text>] [--permission <mode>] [--budget <n>]', ['生成助手简报或请求对话。chat 支持 --confirm-writes', 'Get an assistant brief or request a chat. chat accepts --confirm-writes', 'アシスタントの概要を取得、またはチャットを開始。chat は --confirm-writes に対応', 'Получить сводку помощника или начать диалог. chat принимает --confirm-writes', 'Übersicht des Assistenten abrufen oder einen Chat starten. chat unterstützt --confirm-writes']],
  ['agent runs | agent replay <runId>', ['列出或回放助手运行记录', 'List or replay assistant runs', 'アシスタントの実行履歴を一覧表示、または再生', 'Показать или воспроизвести сеансы помощника', 'Ausführungen des Assistenten auflisten oder wiedergeben']],
]

const options = [
  ['--app <dir>', ['指定应用目录', 'Select the application directory', 'アプリのフォルダーを指定', 'Указать каталог приложения', 'Anwendungsordner angeben']],
  ['--token-file <file>', ['选择本地实例的令牌文件', 'Select the local instance token file', 'ローカルインスタンスのトークンファイルを指定', 'Выбрать файл токена локального экземпляра', 'Token-Datei der lokalen Instanz auswählen']],
  ['--txn <token>', ['在已开始的事务中执行命令', 'Run a command inside an existing transaction', '既存のトランザクション内でコマンドを実行', 'Выполнить команду в существующей транзакции', 'Befehl in einer laufenden Transaktion ausführen']],
  ['--help [--lang ' + cliLanguageOptions + ']', ['显示帮助，可选显示语言', 'Show help, optionally in a selected language', '指定した言語でヘルプを表示', 'Показать справку на выбранном языке', 'Hilfe anzeigen, optional in der gewählten Sprache']],
]

export function cliHelp(language = defaultLocale) {
  const selected = normalizeLocale(language)
  const column = languageCodes.indexOf(selected)
  if (column < 0) return null
  const format = (rows) => rows.flatMap(([syntax, descriptions]) => [`  ${syntax}`, `      ${descriptions[column]}`])
  return [
    `animcli — ${introduction(productName(selected))[column]}`, '',
    `${commandsTitle[column]} (animcli …)`, ...format(commands), '',
    optionsTitle[column], ...format(options), '',
  ].join('\n')
}
