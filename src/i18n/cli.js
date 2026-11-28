const languages = ['zh-CN', 'en', 'ja', 'ru']
const introduction = ['影舞命令行工具', 'Yingwu command-line tool', '影舞コマンドラインツール', 'Командная строка Yingwu']
const commandsTitle = ['命令', 'Commands', 'コマンド', 'Команды']
const optionsTitle = ['通用选项', 'Common options', '共通オプション', 'Общие параметры']

const commands = [
  ['server start [--allow <dir>] [--allow-write <dir>] [--desktop]', ['启动实例，可指定读写工作区', 'Start an instance with optional read and write workspaces', 'インスタンスを起動し、読み取り・書き込み先を指定', 'Запустить экземпляр с указанными каталогами чтения и записи']],
  ['server status | server stop', ['查看或停止实例', 'Inspect or stop the instance', 'インスタンスの状態を表示、または停止', 'Проверить или остановить экземпляр']],
  ['health', ['查看实例健康状态', 'Check instance health', 'インスタンスの稼働状況を確認', 'Проверить состояние экземпляра']],
  ['project open <file> [--split]', ['打开工程，--split 将 CDR 按对象分拆', 'Open a project. --split imports CDR by object', 'プロジェクトを開く。--split で CDR をオブジェクトごとに読み込む', 'Открыть проект. --split разделяет CDR по объектам']],
  ['project save <file> [--dry-run]', ['保存 .ossa.json 工程', 'Save an .ossa.json project', '.ossa.json プロジェクトを保存', 'Сохранить проект .ossa.json']],
  ['project export-dst [--out <file>] [--name <name>] [--fps <n>] [--max-size <n>] [--padding <n>]', ['导出饥荒联机版动画 ZIP', 'Export a Don’t Starve Together animation ZIP', 'Don’t Starve Together のアニメーションを ZIP で書き出す', 'Экспортировать анимацию Don’t Starve Together в ZIP']],
  ['scene query [--depth <n>] [--select <kind>]', ['查询场景结构', 'Query the scene structure', 'シーン構造を照会', 'Запросить структуру сцены']],
  ['render frame [--anim <name>] [--time <seconds>] [--width <n>] [--height <n>] [--flip] [--out <png>]', ['渲染当前或指定动画帧', 'Render the current frame or a specified animation frame', '現在または指定したアニメーションフレームを描画', 'Отрисовать текущий или указанный кадр анимации']],
  ['validate', ['验证当前工程', 'Validate the current project', '現在のプロジェクトを検証', 'Проверить текущий проект']],
  ['tool list | openapi', ['列出工具或输出 OpenAPI 定义', 'List tools or print the OpenAPI definition', 'ツール一覧または OpenAPI 定義を表示', 'Вывести список инструментов или описание OpenAPI']],
  ['exec <command> [--args <json>] [--dry-run]', ['运行工具命令', 'Run a tool command', 'ツールコマンドを実行', 'Выполнить команду инструмента']],
  ['batch --args <json> | batch --file <file>', ['批量运行工具命令', 'Run a batch of tool commands', 'ツールコマンドを一括実行', 'Выполнить пакет команд']],
  ['txn begin | txn commit --token <token> | txn rollback --token <token>', ['开始、提交或回滚事务', 'Begin, commit, or roll back a transaction', 'トランザクションを開始、コミット、またはロールバック', 'Начать, подтвердить или откатить транзакцию']],
  ['log list [--limit <n>]', ['查看实例日志', 'List instance logs', 'インスタンスのログを表示', 'Показать журналы экземпляра']],
  ['agent brief | agent chat [--goal <text>] [--permission <mode>] [--budget <n>]', ['生成助手简报或请求对话。chat 支持 --confirm-writes', 'Get an assistant brief or request a chat. chat accepts --confirm-writes', 'アシスタントの概要を取得、またはチャットを開始。chat は --confirm-writes に対応', 'Получить сводку помощника или начать диалог. chat принимает --confirm-writes']],
  ['agent runs | agent replay <runId>', ['列出或回放助手运行记录', 'List or replay assistant runs', 'アシスタントの実行履歴を一覧表示、または再生', 'Показать или воспроизвести сеансы помощника']],
]

const options = [
  ['--app <dir>', ['指定应用目录', 'Select the application directory', 'アプリのフォルダーを指定', 'Указать каталог приложения']],
  ['--token-file <file>', ['选择本地实例的令牌文件', 'Select the local instance token file', 'ローカルインスタンスのトークンファイルを指定', 'Выбрать файл токена локального экземпляра']],
  ['--txn <token>', ['在已开始的事务中执行命令', 'Run a command inside an existing transaction', '既存のトランザクション内でコマンドを実行', 'Выполнить команду в существующей транзакции']],
  ['--help [--lang zh-CN|en|ja|ru]', ['显示帮助，可选显示语言', 'Show help, optionally in a selected language', '指定した言語でヘルプを表示', 'Показать справку на выбранном языке']],
]

export function cliHelp(language = 'zh-CN') {
  const column = languages.indexOf(language)
  if (column < 0) return null
  const format = (rows) => rows.flatMap(([syntax, descriptions]) => [`  ${syntax}`, `      ${descriptions[column]}`])
  return [
    `animcli — ${introduction[column]}`, '',
    `${commandsTitle[column]} (animcli …)`, ...format(commands), '',
    optionsTitle[column], ...format(options), '',
  ].join('\n')
}
