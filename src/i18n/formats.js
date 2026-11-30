import { SUPPORT_LIST } from '../core/sniff.js'
import { createTranslator } from './index.js'

const supportedFormats = [
  'Spine JSON + atlas, SCML, SVG, FLA/XFL, PSD, AI/CDR/PDF, GIF, PNG/JPG/WebP, ZIP',
  'Spine JSON + atlas、SCML、SVG、FLA/XFL、PSD、AI/CDR/PDF、GIF、PNG/JPG/WebP、ZIP',
  'Spine JSON + atlas, SCML, SVG, FLA/XFL, PSD, AI/CDR/PDF, GIF, PNG/JPG/WebP, ZIP',
  'Spine-JSON + Atlas, SCML, SVG, FLA/XFL, PSD, AI/CDR/PDF, GIF, PNG/JPG/WebP, ZIP',
]

export const formatMessages = {
  'PNG 图片': ['PNG image', 'PNG 画像', 'Изображение PNG', 'PNG-Bild'],
  'JPEG 图片': ['JPEG image', 'JPEG 画像', 'Изображение JPEG', 'JPEG-Bild'],
  'WebP 图片': ['WebP image', 'WebP 画像', 'Изображение WebP', 'WebP-Bild'],
  'GIF（会拆成序列帧）': ['GIF (imported as individual frames)', 'GIF（フレームごとに読み込み）', 'GIF (импорт отдельных кадров)', 'GIF (Import als einzelne Frames)'],
  'SVG 矢量': ['SVG vector graphic', 'SVG ベクター画像', 'Векторное изображение SVG', 'SVG-Vektorgrafik'],
  'PDF 矢量': ['PDF vector graphic', 'PDF ベクター画像', 'Векторное изображение PDF', 'PDF-Vektorgrafik'],
  'Illustrator（按 PDF 兼容解析）': ['Illustrator (uses PDF-compatible data)', 'Illustrator（PDF 互換データを使用）', 'Illustrator (используются данные, совместимые с PDF)', 'Illustrator (PDF-kompatible Daten)'],
  'Photoshop 分层': ['Layered Photoshop file', 'Photoshop レイヤーファイル', 'Многослойный файл Photoshop', 'Photoshop-Datei mit Ebenen'],
  'zip 工程包（自动解包再识别）': ['ZIP project archive (extracts and detects contents)', 'ZIP プロジェクト（展開して内容を判別）', 'ZIP-архив проекта (распаковка и распознавание содержимого)', 'ZIP-Projektarchiv (Inhalt wird entpackt und erkannt)'],
  'Animate FLA / XFL': ['Animate FLA / XFL', 'Animate FLA / XFL', 'Animate FLA / XFL', 'Animate FLA / XFL'],
  'CorelDRAW（整图预览，不解析矢量）': ['CorelDRAW (imports the full-image preview)', 'CorelDRAW（全体のプレビュー画像を読み込み）', 'CorelDRAW (импорт изображения предпросмотра целиком)', 'CorelDRAW (Import des vollständigen Vorschaubilds)'],
  'JSON（自动判断 Spine / DragonBones 工程）': ['JSON (auto-detects Spine or DragonBones)', 'JSON（Spine / DragonBones を自動判別）', 'JSON (автоопределение Spine или DragonBones)', 'JSON (Spine oder DragonBones automatisch erkennen)'],
  'DragonBones 骨架 JSON（需配套图集 JSON + 贴图）': ['DragonBones skeleton JSON (requires atlas JSON and textures)', 'DragonBones スケルトン JSON（アトラス JSON とテクスチャが必要）', 'JSON скелета DragonBones (нужны JSON атласа и текстуры)', 'DragonBones-Skelett als JSON (Atlas-JSON und Texturen erforderlich)'],
  'Spine 图集描述': ['Spine atlas descriptor', 'Spine アトラス定義', 'Файл описания атласа Spine', 'Spine-Atlasbeschreibung'],
  'Spriter 工程': ['Spriter project', 'Spriter プロジェクト', 'Проект Spriter', 'Spriter-Projekt'],
  'SWF 编译后动画': ['Compiled SWF animation', 'コンパイル済み SWF アニメーション', 'Скомпилированная анимация SWF', 'Kompilierte SWF-Animation'],
  '请从 Animate 导出 GIF / PNG 序列再拖入': ['Export a GIF or PNG sequence from Animate, then drag it here.', 'Animate から GIF または PNG 連番を書き出して、ここにドラッグしてください。', 'Экспортируйте GIF или последовательность PNG из Animate и перетащите сюда.', 'Ein GIF oder eine PNG-Sequenz aus Animate exportieren und hier ablegen.'],
  'FairyGUI 包（.skel 实为 FGUI 资源包）': ['FairyGUI archive (.skel contains FGUI assets)', 'FairyGUI パッケージ（.skel の内容は FGUI アセット）', 'Архив FairyGUI (.skel содержит ресурсы FGUI)', 'FairyGUI-Archiv (.skel enthält FGUI-Ressourcen)'],
  '需在 FairyGUI 编辑器导出图片/序列帧后拖入': ['Export images or a frame sequence from the FairyGUI editor, then drag them here.', 'FairyGUI エディターから画像または連番フレームを書き出して、ここにドラッグしてください。', 'Экспортируйте изображения или последовательность кадров из редактора FairyGUI и перетащите сюда.', 'Bilder oder eine Frame-Sequenz aus dem FairyGUI-Editor exportieren und hier ablegen.'],
  'Spine 二进制 .skel（3.8 / 4.x）': ['Spine binary .skel (3.8 / 4.x)', 'Spine バイナリ .skel（3.8 / 4.x）', 'Двоичный файл Spine .skel (3.8 / 4.x)', 'Spine-Binärdatei .skel (3.8 / 4.x)'],
  'XML（可能是 SVG/SCML）': ['XML (possibly SVG or SCML)', 'XML（SVG / SCML の可能性あり）', 'XML (возможно, SVG или SCML)', 'XML (möglicherweise SVG oder SCML)'],
  '请确认导出格式，或改名为 .svg / .scml': ['Check the export format or rename the file to .svg or .scml.', '書き出し形式を確認するか、拡張子を .svg または .scml に変更してください。', 'Проверьте формат экспорта или измените расширение файла на .svg либо .scml.', 'Exportformat prüfen oder die Dateiendung in .svg oder .scml ändern.'],
  'RIFF 容器': ['RIFF container', 'RIFF コンテナー', 'Контейнер RIFF', 'RIFF-Container'],
  '暂不支持该 RIFF 子类型': ['This RIFF subtype is unsupported.', 'この RIFF サブタイプには対応していません。', 'Этот подтип RIFF не поддерживается.', 'Dieser RIFF-Untertyp wird nicht unterstützt.'],
  '未知格式': ['Unknown format', '不明な形式', 'Неизвестный формат', 'Unbekanntes Format'],
  ['支持：' + SUPPORT_LIST]: supportedFormats.map((list, i) => ['Supported formats: ', '対応形式：', 'Поддерживаемые форматы: ', 'Unterstützte Formate: '][i] + list),
  [SUPPORT_LIST]: supportedFormats,

  '导入 CDR 矢量': ['Import CDR vector artwork', 'CDR ベクター画像の読み込み', 'Импорт векторного изображения CDR', 'CDR-Vektorgrafik importieren'],
  '检测到 {paths} 条矢量路径，可选择整图或独立图层。': [
    'Vector paths found: {paths}. Import as a single image or as separate layers.',
    'ベクターパスを {paths} 個検出しました。1 枚の画像、または個別のレイヤーとして読み込めます。',
    'Найдено векторных контуров: {paths}. Импортируйте их одним изображением или отдельными слоями.',
    '{paths} Vektorpfade gefunden. Der Import ist als Einzelbild oder in separaten Ebenen möglich.',
  ],
  '整图导入': ['Import as one image', '1 枚の画像として読み込む', 'Импортировать одним изображением', 'Als Einzelbild importieren'],
  '生成一张贴图和一个图层': ['Creates one texture and one layer', '1 枚のテクスチャと 1 つのレイヤーを作成します', 'Создаёт одну текстуру и один слой', 'Erstellt eine Textur und eine Ebene'],
  '按对象分拆': ['Split by object', 'オブジェクトごとに分割', 'Разделить по объектам', 'Nach Objekten aufteilen'],
  '每个对象成为独立图层': ['Creates a separate layer for each object', 'オブジェクトごとに個別のレイヤーを作成します', 'Создаёт отдельный слой для каждого объекта', 'Erstellt für jedes Objekt eine Ebene'],
  '每个对象成为独立图层，处理时间较长': ['Creates a separate layer for each object. This may take a while.', 'オブジェクトごとに個別のレイヤーを作成します。処理に時間がかかる場合があります。', 'Создаёт отдельный слой для каждого объекта. Обработка может занять некоторое время.', 'Erstellt für jedes Objekt eine Ebene. Das kann eine Weile dauern.'],
  '取消': ['Cancel', 'キャンセル', 'Отмена', 'Abbrechen'],

  '不是有效的 zip 文件': ['This is not a valid ZIP archive.', '有効な ZIP アーカイブではありません。', 'Некорректный ZIP-архив.', 'Ungültiges ZIP-Archiv.'],
  '此浏览器不支持 deflate 解压': ['This browser cannot decompress Deflate data.', 'このブラウザーは Deflate の展開に対応していません。', 'Этот браузер не поддерживает распаковку Deflate.', 'Dieser Browser kann keine Deflate-Daten entpacken.'],
  'CDR zip 里没有 riffData.cdr': ['The CDR archive has no riffData.cdr file.', 'CDR アーカイブに riffData.cdr がありません。', 'В архиве CDR отсутствует файл riffData.cdr.', 'Im CDR-Archiv fehlt die Datei riffData.cdr.'],
  '不是 RIFF/CDR 文件': ['This is not a RIFF/CDR file.', 'RIFF/CDR ファイルではありません。', 'Это не файл RIFF/CDR.', 'Ungültige RIFF/CDR-Datei.'],
  'CDR 压缩块不足': ['The CDR compression blocks are incomplete.', 'CDR の圧縮ブロックが不足しています。', 'В CDR не хватает блоков сжатых данных.', 'Die komprimierten CDR-Datenblöcke sind unvollständig.'],
  'CDR 里没有页面记录': ['The CDR file contains no page records.', 'CDR ファイルにページの情報がありません。', 'В файле CDR нет записей о страницах.', 'Die CDR-Datei enthält keine Seiteneinträge.'],
  'CDR 里没有可解析的矢量路径': ['No supported vector paths were found in the CDR file.', 'CDR ファイルに読み取れるベクターパスがありません。', 'В файле CDR нет поддерживаемых векторных контуров.', 'Die CDR-Datei enthält keine unterstützten Vektorpfade.'],
  '群组没有包围盒': ['This group has no bounding box.', 'このグループに境界ボックスがありません。', 'У группы нет ограничивающей рамки.', 'Diese Gruppe hat keinen Begrenzungsrahmen.'],
  'SVG 解析失败': ['Could not parse the SVG file.', 'SVG ファイルを解析できませんでした。', 'Не удалось разобрать файл SVG.', 'SVG-Datei konnte nicht gelesen werden.'],
  '当前环境不支持解压 PDF 流': ['This environment cannot decompress PDF streams.', 'この環境では PDF ストリームを展開できません。', 'В этой среде нельзя распаковать потоки PDF.', 'In dieser Umgebung lassen sich PDF-Datenströme nicht entpacken.'],
  '不是 PDF/AI 文件（缺少 %PDF 头）': ['This is not a PDF/AI file. The %PDF header is missing.', 'PDF/AI ファイルではありません。%PDF ヘッダーがありません。', 'Это не файл PDF/AI. Отсутствует заголовок %PDF.', 'Ungültige PDF/AI-Datei. Der %PDF-Header fehlt.'],
  '没有解析到 PDF 对象': ['No PDF objects could be read.', 'PDF オブジェクトを読み取れませんでした。', 'Не удалось прочитать объекты PDF.', 'Es konnten keine PDF-Objekte gelesen werden.'],
  'PDF 里没有页面对象': ['The PDF contains no page object.', 'PDF にページオブジェクトがありません。', 'В PDF отсутствует объект страницы.', 'Die PDF-Datei enthält kein Seitenobjekt.'],
  '页面没有可解析的内容流': ['The page has no readable content stream.', 'ページに読み取れるコンテンツストリームがありません。', 'На странице нет доступного для чтения потока содержимого.', 'Die Seite hat keinen lesbaren Inhaltsstrom.'],
  '内容流里没有解析到矢量路径（可能只有文字）': ['No vector paths were read. The content may contain only text.', 'ベクターパスを読み取れませんでした。テキストだけが含まれている可能性があります。', 'Векторные контуры не найдены. Возможно, содержимое состоит только из текста.', 'Es konnten keine Vektorpfade gelesen werden. Der Inhalt besteht möglicherweise nur aus Text.'],
  'AI 的 AIPrivateData 解析失败：{detail}': ['Could not read Illustrator AIPrivateData: {detail}', 'Illustrator の AIPrivateData を解析できませんでした：{detail}', 'Не удалось разобрать AIPrivateData Illustrator: {detail}', 'Illustrator-Daten (AIPrivateData) konnten nicht gelesen werden: {detail}'],
  '没有找到 DOMDocument.xml（不是 XFL/FLA？）': ['DOMDocument.xml was not found. Check that the file is in XFL/FLA format.', 'DOMDocument.xml が見つかりません。XFL/FLA 形式か確認してください。', 'Файл DOMDocument.xml не найден. Проверьте формат XFL/FLA.', 'DOMDocument.xml fehlt. Prüfen, ob die Datei im XFL/FLA-Format vorliegt.'],
  'DOMDocument.xml 解析失败': ['Could not parse DOMDocument.xml.', 'DOMDocument.xml を解析できませんでした。', 'Не удалось разобрать DOMDocument.xml.', 'DOMDocument.xml konnte nicht gelesen werden.'],
  'SCML XML 解析失败': ['Could not parse the SCML XML.', 'SCML の XML を解析できませんでした。', 'Не удалось разобрать XML файла SCML.', 'SCML-XML konnte nicht gelesen werden.'],
  '不是 Spriter SCML 文件': ['This is not a Spriter SCML file.', 'Spriter の SCML ファイルではありません。', 'Это не файл SCML Spriter.', 'Ungültige Spriter-SCML-Datei.'],
  'SCML 里没有 entity': ['The SCML file has no entity.', 'SCML ファイルに entity がありません。', 'В файле SCML нет элемента entity.', 'In der SCML-Datei fehlt das Element „entity“.'],
  'SCML 里没有 animation': ['The SCML file has no animation.', 'SCML ファイルに animation がありません。', 'В файле SCML нет элемента animation.', 'In der SCML-Datei fehlt das Element „animation“.'],
  '不是 DragonBones 骨架 JSON（缺 armature）': ['This is not a DragonBones skeleton JSON file. The armature field is missing.', 'DragonBones のスケルトン JSON ではありません。armature がありません。', 'Это не JSON скелета DragonBones. Отсутствует поле armature.', 'Ungültige DragonBones-Skelettdatei. Das Feld „armature“ fehlt.'],
  '找不到 armature: {name}': ['Armature not found: {name}', 'armature が見つかりません：{name}', 'Арматура не найдена: {name}', 'Skelett {name} nicht gefunden'],
  '不是 PSD 文件（缺少 8BPS 签名）': ['This is not a PSD file. The 8BPS signature is missing.', 'PSD ファイルではありません。8BPS シグネチャーがありません。', 'Это не файл PSD. Отсутствует сигнатура 8BPS.', 'Ungültige PSD-Datei. Die 8BPS-Signatur fehlt.'],
  '不支持 PSB（版本 2），请另存为 PSD': ['PSB (version 2) is unsupported. Save the file as PSD.', 'PSB（バージョン 2）には対応していません。PSD 形式で保存し直してください。', 'PSB (версия 2) не поддерживается. Сохраните файл в формате PSD.', 'PSB (Version 2) wird nicht unterstützt. Die Datei als PSD speichern.'],
  '只支持 8 位/通道，当前 {depth} 位': ['Only 8 bits per channel are supported. This file uses {depth}.', '対応するのは 8 ビット/チャンネルのみです。このファイルは {depth} ビットです。', 'Поддерживается только 8 бит на канал. В файле используется {depth}.', 'Unterstützt werden 8 Bit pro Kanal. Diese Datei verwendet {depth} Bit.'],
  '只支持 RGB / 灰度 PSD': ['Only RGB and grayscale PSD files are supported.', '対応する PSD は RGB またはグレースケールのみです。', 'Поддерживаются только PSD в RGB и градациях серого.', 'Unterstützt werden PSD-Dateien in RGB oder Graustufen.'],
  '图层记录损坏（缺 8BIM）': ['The layer record is corrupt. The 8BIM signature is missing.', 'レイヤーの情報が破損しています。8BIM シグネチャーがありません。', 'Запись слоя повреждена. Отсутствует сигнатура 8BIM.', 'Der Ebeneneintrag ist beschädigt. Die 8BIM-Signatur fehlt.'],
  '不支持的通道压缩方式 {compression}': ['Unsupported channel compression: {compression}', '未対応のチャンネル圧縮方式：{compression}', 'Неподдерживаемый способ сжатия канала: {compression}', 'Nicht unterstützte Kanalkomprimierung: {compression}'],
  '不是 GIF 文件': ['This is not a GIF file.', 'GIF ファイルではありません。', 'Это не файл GIF.', 'Ungültige GIF-Datei.'],
  'GIF 里没有可解码的帧': ['No frames could be decoded in this GIF.', 'この GIF にはデコードできるフレームがありません。', 'В этом GIF не удалось декодировать ни одного кадра.', 'In diesem GIF konnten keine Frames dekodiert werden.'],
  '不是饥荒 build.bin（缺少 BILD 头）': ["This is not a Don't Starve Together build.bin file. The BILD header is missing.", 'Don’t Starve Together の build.bin ではありません。BILD ヘッダーがありません。', 'Это не файл build.bin для Don’t Starve Together. Отсутствует заголовок BILD.', 'Ungültige Don’t Starve Together-Datei (build.bin). Der BILD-Header fehlt.'],
  '不是饥荒 anim.bin（缺少 ANIM 头）': ["This is not a Don't Starve Together anim.bin file. The ANIM header is missing.", 'Don’t Starve Together の anim.bin ではありません。ANIM ヘッダーがありません。', 'Это не файл anim.bin для Don’t Starve Together. Отсутствует заголовок ANIM.', 'Ungültige Don’t Starve Together-Datei (anim.bin). Der ANIM-Header fehlt.'],
  'build.bin 里没有图集': ['The build.bin file references no atlases.', 'build.bin にアトラスの参照がありません。', 'В файле build.bin нет ссылок на атласы.', 'Die Datei build.bin verweist auf keine Atlasseiten.'],
  'build.bin 顶点数不是 6 的倍数': ['The build.bin vertex count is not a multiple of 6.', 'build.bin の頂点数が 6 の倍数ではありません。', 'Число вершин в build.bin не кратно 6.', 'Die Anzahl der Eckpunkte in build.bin ist kein Vielfaches von 6.'],
  'build.bin 顶点总数不一致（声明 {declared}，实际 {actual}）': ['The build.bin vertex count does not match ({declared} declared, {actual} found).', 'build.bin の頂点数が一致しません（宣言 {declared}、実際 {actual}）。', 'Число вершин в build.bin не совпадает: объявлено {declared}, найдено {actual}.', 'Die Anzahl der Eckpunkte in build.bin stimmt nicht überein ({declared} angegeben, {actual} gefunden).'],
  'build.bin 顶点数据不完整': ['The build.bin vertex data is incomplete.', 'build.bin の頂点データが不完全です。', 'Данные о вершинах в build.bin неполные.', 'Die Eckpunktdaten in build.bin sind unvollständig.'],
  'build.bin 帧顶点偏移无效': ['A frame in build.bin has an invalid vertex offset.', 'build.bin に頂点オフセットが無効なフレームがあります。', 'Один из кадров build.bin содержит недопустимое смещение вершин.', 'Ein Frame in build.bin hat einen ungültigen Eckpunktversatz.'],
  'anim.bin 元素总数不一致': ['The anim.bin element count does not match.', 'anim.bin の要素数が一致しません。', 'Количество элементов в anim.bin не совпадает.', 'Die Anzahl der Elemente in anim.bin stimmt nicht überein.'],
  'anim.bin 帧总数不一致': ['The anim.bin frame count does not match.', 'anim.bin のフレーム数が一致しません。', 'Количество кадров в anim.bin не совпадает.', 'Die Anzahl der Frames in anim.bin stimmt nicht überein.'],
  'anim.bin 事件总数不一致': ['The anim.bin event count does not match.', 'anim.bin のイベント数が一致しません。', 'Количество событий в anim.bin не совпадает.', 'Die Anzahl der Ereignisse in anim.bin stimmt nicht überein.'],
  '不是 KTEX 纹理': ['This is not a KTEX texture.', 'KTEX テクスチャではありません。', 'Это не текстура KTEX.', 'Ungültige KTEX-Textur.'],
  'KTEX 没有 mipmap': ['The KTEX texture has no mipmap.', 'KTEX テクスチャにミップマップがありません。', 'В текстуре KTEX нет mipmap.', 'Die KTEX-Textur enthält keine Mipmap.'],
  'KTEX 图集尺寸非法': ['The KTEX atlas dimensions are invalid.', 'KTEX アトラスの寸法が無効です。', 'Недопустимые размеры атласа KTEX.', 'Ungültige KTEX-Atlasabmessungen.'],
  'KTEX 纹理数据不完整': ['The KTEX texture data is incomplete.', 'KTEX テクスチャデータが不完全です。', 'Данные текстуры KTEX неполные.', 'Die KTEX-Texturdaten sind unvollständig.'],
  'KTEX 尺寸非法': ['The KTEX dimensions are invalid.', 'KTEX の寸法が無効です。', 'Недопустимые размеры KTEX.', 'Ungültige KTEX-Abmessungen.'],
  '暂不支持 KTEX 压缩类型 {compression}': ['Unsupported KTEX compression: {compression}', '未対応の KTEX 圧縮方式：{compression}', 'Неподдерживаемый способ сжатия KTEX: {compression}', 'Nicht unterstützte KTEX-Komprimierung: {compression}'],
  '饥荒动画需要 anim.bin、build.bin 和配套图集': ["A Don't Starve Together animation needs anim.bin, build.bin, and the matching atlases.", 'Don’t Starve Together のアニメーションには anim.bin、build.bin、対応するアトラスが必要です。', 'Для анимации Don’t Starve Together нужны anim.bin, build.bin и соответствующие атласы.', 'Eine Animation für Don’t Starve Together erfordert anim.bin, build.bin und die zugehörigen Atlasseiten.'],
  '饥荒分包的数据不完整': ['This DST file contains incomplete data.', 'この DST ファイルのデータが不完全です。', 'Этот файл DST содержит неполные данные.', 'Diese DST-Datei enthält unvollständige Daten.'],
  '饥荒文件中没有可导入的动画或图集素材': ['These DST files contain no animations or atlas regions to import.', 'この DST ファイルにはインポートできるアニメーションやアトラス領域がありません。', 'В этих файлах DST нет анимаций или областей атласа для импорта.', 'Diese DST-Dateien enthalten keine importierbaren Animationen oder Atlasbereiche.'],
  '缺少饥荒动画图集 {name}': ['Missing animation atlas: {name}', 'アニメーション用アトラスがありません：{name}', 'Отсутствует атлас анимации: {name}', 'Atlasseite der Animation fehlt: {name}'],
  '无效的饥荒图集页序号 {page}（{name}）': ['Invalid animation atlas page {page} for {name}.', 'アニメーション用アトラスのページ番号 {page} が無効です（{name}）。', 'Недопустимый номер страницы атласа {page} для {name}.', 'Ungültige Atlasseite {page} für {name}.'],
  '暂不支持一个饥荒图形帧跨多张图集': ['DST frames split across atlas pages are unsupported.', '複数のアトラスページにまたがる DST フレームには対応していません。', 'Кадры DST, распределённые по нескольким страницам атласа, не поддерживаются.', 'Ein DST-Frame darf nur auf einer Atlasseite liegen.'],
  '当前环境没有 canvas': ['Canvas is unavailable in this environment.', 'この環境では Canvas を利用できません。', 'В этой среде Canvas недоступен.', 'In dieser Umgebung ist keine Leinwand verfügbar.'],
  '饥荒符号名哈希冲突：{first} / {second}': ['DST symbol names share the same hash: {first} / {second}', 'DST シンボル名のハッシュが重複しています：{first} / {second}', 'Имена символов DST имеют одинаковый хеш: {first} / {second}', 'DST-Symbole {first} und {second} haben denselben Hashwert.'],
  '贴图 {name} 加边距后超过图集页上限 {size}': ['Texture {name} exceeds the atlas page limit of {size} after padding.', 'テクスチャ {name} は余白を含めるとアトラスページの上限 {size} を超えます。', 'С учётом отступов текстура {name} превышает предел страницы атласа в {size}.', 'Textur {name} überschreitet mit Rand die Atlasgrenze von {size}.'],
  '无效的饥荒网格顶点或 UV：{name}': ['Invalid DST mesh vertices or UV coordinates: {name}', 'DST メッシュの頂点または UV 座標が無効です：{name}', 'Недопустимые вершины или UV-координаты сетки DST: {name}', 'Ungültige DST-Eckpunkte oder UV-Koordinaten: {name}'],
  '无效的饥荒网格三角面：{name}': ['Invalid DST mesh triangles: {name}', 'DST メッシュの三角形が無効です：{name}', 'Недопустимые треугольники сетки DST: {name}', 'Ungültige DST-Mesh-Dreiecke: {name}'],
  '没有动画可导出': ['There are no animations to export.', '書き出せるアニメーションがありません。', 'Нет анимаций для экспорта.', 'Keine Animationen zum Exportieren vorhanden.'],
  '没有可导出的区域贴图': ['There are no region textures to export.', '書き出せる領域テクスチャがありません。', 'Нет текстур областей для экспорта.', 'Keine Bereichstexturen zum Exportieren vorhanden.'],
  '图集页超过 16 张，饥荒不支持': ["Don't Starve Together supports up to 16 atlas pages.", 'Don’t Starve Together で使用できるアトラスは最大 16 ページです。', 'Don’t Starve Together поддерживает до 16 страниц атласа.', 'Don’t Starve Together unterstützt bis zu 16 Atlasseiten.'],
}

const t = createTranslator(formatMessages)

export function localizeFormat(result) {
  return { ...result, label: t(result.label), hint: result.hint ? t(result.hint) : '' }
}

export function localizedSupportList() {
  return t(SUPPORT_LIST)
}

const variableErrors = [
  [/^AI 的 AIPrivateData 解析失败：(.+)$/s, 'AI 的 AIPrivateData 解析失败：{detail}', ['detail']],
  [/^找不到 armature: (.+)$/s, '找不到 armature: {name}', ['name']],
  [/^只支持 8 位\/通道，当前 (\d+) 位$/, '只支持 8 位/通道，当前 {depth} 位', ['depth']],
  [/^不支持的通道压缩方式 (\d+)$/, '不支持的通道压缩方式 {compression}', ['compression']],
  [/^build\.bin 顶点总数不一致（声明 (\d+)，实际 (\d+)）$/, 'build.bin 顶点总数不一致（声明 {declared}，实际 {actual}）', ['declared', 'actual']],
  [/^暂不支持 KTEX 压缩类型 (\d+)$/, '暂不支持 KTEX 压缩类型 {compression}', ['compression']],
  [/^缺少饥荒动画图集 (.+)$/s, '缺少饥荒动画图集 {name}', ['name']],
  [/^无效的饥荒图集页序号 (\d+)（(.+)）$/s, '无效的饥荒图集页序号 {page}（{name}）', ['page', 'name']],
  [/^饥荒符号名哈希冲突：(.+) \/ (.+)$/s, '饥荒符号名哈希冲突：{first} / {second}', ['first', 'second']],
  [/^贴图 (.+) 加边距后超过图集页上限 (\d+)$/s, '贴图 {name} 加边距后超过图集页上限 {size}', ['name', 'size']],
  [/^无效的饥荒网格顶点或 UV：(.+)$/s, '无效的饥荒网格顶点或 UV：{name}', ['name']],
  [/^无效的饥荒网格三角面：(.+)$/s, '无效的饥荒网格三角面：{name}', ['name']],
]

/** Translate known parser details for display while keeping original machine-readable errors. */
export function localizedFormatError(error) {
  const message = String(error?.message ?? error ?? '')
  for (const [pattern, key, names] of variableErrors) {
    const match = pattern.exec(message)
    if (match) return t(key, Object.fromEntries(names.map((name, i) => [name, match[i + 1]])))
  }
  return t(message)
}
