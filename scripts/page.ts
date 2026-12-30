// Builds the project page in three languages: docs/index.html (Ukrainian), docs/en.html, docs/ru.html.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ALL } from './all-features.ts'

const SITE = 'https://kittqatest-cloud.github.io/splyka/'
const REPO = 'https://github.com/kittqatest-cloud/splyka'
const ZIP = `${REPO}/releases/latest/download/Splyka.zip`

interface Page {
  file: string
  name: string
  video: string
  poster: string
  title: string
  about: string
  code: string
  heading: [string, string, string]
  lead: string
  can: string
  features: [string, string][]
  looks: string
  shot: string
  shotAlt: string
  run: string
  download: string
  start: [string, string, string]
  phone: [string, string]
  source: string
  note: string
  footer: string
}

const pages: Record<'uk' | 'en' | 'ru', Page> = {
  uk: {
    file: 'index.html', name: 'Українська', video: 'splyka-promo-en.mp4', poster: 'poster-en.jpg',
    title: 'Splyka: відеоредактор на вашому комп’ютері',
    about: 'Субтитри, видалення фону, стеження за об’єктом, плавне сповільнення та експорт до 4K. Усе рахується на вашому комп’ютері.',
    code: 'Код на GitHub', heading: ['Зняв.', 'Склеїв.', 'Виклав.'],
    lead: 'Splyka це відеоредактор, який працює прямо на вашому комп’ютері: без підписки, без водяних знаків і без надсилання відео в інтернет.',
    can: 'Що вміє',
    features: [
      ['Автомонтаж', 'Виберіть відео й фото, стиль і довжину. Готовий ролик збереться сам.'],
      ['Субтитри самі', 'Розпізнає мовлення 25 європейськими мовами й підсвічує кожне слово.'],
      ['Монтаж за текстом', 'Видаліть слово в розшифровці, і воно зникне з відео. Паузи прибирає одна кнопка.'],
      ['Вертикальна версія', 'Робить копію 9:16, у якій людина сама лишається в кадрі.'],
      ['Потрібна довжина', 'Вкладає ролик у 15, 30, 60 або 90 секунд.'],
      ['Ролик із фото', 'Розставляє знімки під ритм музики, з рухом і переходами.'],
      ['Фон однією кнопкою', 'Вирізає людину з кадру без зеленого екрана.'],
      ['Будь-який предмет без фону', 'Клацніть по собаці, машині чи речі, і вона виріжеться з відео.'],
      ['Напис за спиною', 'Титр стає позаду людини однією кнопкою.'],
      ['Стеження за об’єктом', 'Закриє обличчя мозаїкою, прикріпить напис або втримає в центрі.'],
      ['Рівна камера', 'Прибирає тремтіння, силу можна змінити будь-коли.'],
      ['Плавне сповільнення', 'Нейромережа малює кадри, яких бракує, також і за кривою швидкості.'],
      ['Чистий голос', 'Прибирає шум вулиці та вирівнює гучність.'],
      ['Розумна музика', 'Стихає, коли говорять. Голос можна відділити від музики.'],
      ['Озвучення тексту', 'Чоловічі та жіночі голоси українською, англійською й російською.'],
      ['Краща якість', 'Збільшує відео та зображення до Full HD і 4K.'],
      ['Звичайний монтаж', 'Ключові кадри, маски, колір і LUT, зелений фон, ефекти, стікери, переходи, титри. Експорт до 4K.'],
    ],
    looks: 'Який вигляд має', shot: 'Таймлайн, перегляд і налаштування кліпу в одному вікні. Інтерфейс англійською або російською.', shotAlt: 'Вікно редактора: медіатека, перегляд, налаштування кліпу й таймлайн',
    run: 'Як запустити',
    download: 'Завантажити для Windows',
    start: ['Розпакуйте архів: правою кнопкою, «Видобути все».', 'Двічі клацніть <b>Splyka.cmd</b>. Якщо Windows попередить про невідомого видавця, виберіть «Докладніше», потім «Однаково запустити».', 'Splyka відкриється в окремому вікні й один раз запропонує завантажити FFmpeg, 119 МБ. Моделі для субтитрів, голосу та інших функцій завантажуються, коли ви вперше їх вмикаєте.'],
    phone: ['Монтаж із телефона', 'На головному екрані Splyka натисніть «From a phone» («С телефона») і відскануйте код. Телефон у тій самій мережі Wi‑Fi відкриє редактор у браузері, а всю обробку зробить комп’ютер. Відео та фото можна вибрати з галереї, багато одразу. Splyka відкриється і з іконки на екрані iPhone, якщо додати сторінку на «Початковий екран».'],
    source: `Потрібні Windows 10 або 11 і Chrome чи Edge. Хочете зібрати самі, <a href="${REPO}">код і вказівки на GitHub</a>.`,
    note: 'Це особистий проєкт. Нейромережі працюють на відеокарті або процесорі, тож на слабкому комп’ютері обробка триватиме довше.',
    footer: 'Кадри в ролику: Mixkit. Голос за кадром синтезований. Моделі та їхні ліцензії перелічено в README.',
  },
  en: {
    file: 'en.html', name: 'English', video: 'splyka-promo-en.mp4', poster: 'poster-en.jpg',
    title: 'Splyka: a video editor on your own computer',
    about: 'Captions, background removal, object following, smooth slow motion and export up to 4K. Everything is computed on your own computer.',
    code: 'Code on GitHub', heading: ['Shoot.', 'Splice.', 'Share.'],
    lead: 'Splyka is a video editor that runs on your own computer: no subscription, no watermarks, and your videos are never uploaded.',
    can: 'What it does',
    features: [
      ['Auto edit', 'Choose videos and photos, a style and a length. The finished video makes itself.'],
      ['Captions by themselves', 'Recognises speech in 25 European languages and lights up every word.'],
      ['Editing by text', 'Delete a word in the transcript and it is gone from the video. One button removes the pauses.'],
      ['Vertical version', 'Makes a 9:16 copy in which the person always stays in the frame.'],
      ['The right length', 'Fits a video into 15, 30, 60 or 90 seconds.'],
      ['Video from photos', 'Puts pictures on the beat of the music, with motion and transitions.'],
      ['Background in one click', 'Cuts a person out of the shot without a green screen.'],
      ['Any object without its background', 'Click a dog, a car or a thing, and it is cut out of the video.'],
      ['Titles behind a person', 'One button puts a title behind whoever is in the shot.'],
      ['Follows an object', 'Hides a face with a mosaic, pins a label, or keeps the object centred.'],
      ['Steady camera', 'Takes the shake out, and the strength can be changed at any moment.'],
      ['Smooth slow motion', 'A neural network draws the missing frames, also along a speed curve.'],
      ['Clean voice', 'Removes street noise and evens out the loudness.'],
      ['Smart music', 'Gets quieter while somebody speaks. The voice can be split from the music.'],
      ['Voiceover', 'Male and female voices in English, Ukrainian and Russian.'],
      ['Better quality', 'Enlarges videos and pictures to Full HD and 4K.'],
      ['Everyday editing', 'Keyframes, masks, colour and LUTs, green screen, effects, stickers, transitions, titles. Export up to 4K.'],
    ],
    looks: 'How it looks', shot: 'Timeline, preview and clip settings in one window. The interface is in English or Russian.', shotAlt: 'The editor window: media library, preview, clip settings and timeline',
    run: 'How to run it',
    download: 'Download for Windows',
    start: ['Extract the archive: right-click it and choose “Extract All”.', 'Double-click <b>Splyka.cmd</b>. If Windows warns about an unknown publisher, choose “More info”, then “Run anyway”.', 'Splyka opens in a window of its own and offers to download FFmpeg once, 119 MB. The models for captions, voices and other features are downloaded when you first turn them on.'],
    phone: ['Edit from your phone', 'On the first screen of Splyka press “From a phone” and scan the code. A phone in the same Wi‑Fi network opens the editor in its browser, and the computer does all the processing. Pick videos and photos from the gallery, many at once. Splyka also opens from an icon on the iPhone screen when you add the page to the Home Screen.'],
    source: `You need Windows 10 or 11 and Chrome or Edge. To build it yourself, see the <a href="${REPO}">code and instructions on GitHub</a>.`,
    note: 'This is a personal project. The neural networks run on the graphics card or the processor, so a slow computer needs more time.',
    footer: 'Footage in the video: Mixkit. The narrator is a synthetic voice. The models and their licences are listed in the README.',
  },
  ru: {
    file: 'ru.html', name: 'Русский', video: 'splyka-promo-ru.mp4', poster: 'poster-ru.jpg',
    title: 'Splyka: видеоредактор на вашем компьютере',
    about: 'Субтитры, удаление фона, слежение за объектом, плавное замедление и экспорт до 4K. Всё считается на вашем компьютере.',
    code: 'Код на GitHub', heading: ['Снял.', 'Склеил.', 'Выложил.'],
    lead: 'Splyka это видеоредактор, который работает прямо на вашем компьютере: без подписки, без водяных знаков и без отправки видео в интернет.',
    can: 'Что умеет',
    features: [
      ['Автомонтаж', 'Выберите видео и фото, стиль и длину. Готовый ролик соберётся сам.'],
      ['Субтитры сами', 'Распознаёт речь на 25 европейских языках и подсвечивает каждое слово.'],
      ['Монтаж по тексту', 'Удалите слово в расшифровке, и оно исчезнет из видео. Паузы убирает одна кнопка.'],
      ['Вертикальная версия', 'Делает копию 9:16, в которой человек сам остаётся в кадре.'],
      ['Нужная длина', 'Укладывает ролик в 15, 30, 60 или 90 секунд.'],
      ['Ролик из фото', 'Расставляет снимки под ритм музыки, с движением и переходами.'],
      ['Фон одной кнопкой', 'Вырезает человека из кадра без зелёного экрана.'],
      ['Любой предмет без фона', 'Щёлкните по собаке, машине или вещи, и она вырежется из видео.'],
      ['Надпись за спиной', 'Титр встаёт позади человека одной кнопкой.'],
      ['Слежение за объектом', 'Закроет лицо мозаикой, прикрепит надпись или удержит в центре.'],
      ['Ровная камера', 'Убирает дрожание, силу можно менять в любой момент.'],
      ['Плавное замедление', 'Нейросеть рисует недостающие кадры, в том числе по кривой скорости.'],
      ['Чистый голос', 'Убирает шум улицы и выравнивает громкость.'],
      ['Умная музыка', 'Становится тише, когда говорят. Голос можно отделить от музыки.'],
      ['Озвучка текста', 'Мужские и женские голоса на русском, украинском и английском.'],
      ['Качество выше', 'Увеличивает видео и картинки до Full HD и 4K.'],
      ['Обычный монтаж', 'Ключевые кадры, маски, цвет и LUT, зелёный фон, эффекты, стикеры, переходы, титры. Экспорт до 4K.'],
    ],
    looks: 'Как выглядит', shot: 'Таймлайн, просмотр и настройки клипа в одном окне. Интерфейс на русском или английском.', shotAlt: 'Окно редактора: медиатека, просмотр, настройки клипа и таймлайн',
    run: 'Как запустить',
    download: 'Скачать для Windows',
    start: ['Распакуйте архив: правой кнопкой, «Извлечь все».', 'Дважды щёлкните <b>Splyka.cmd</b>. Если Windows предупредит о неизвестном издателе, выберите «Подробнее», затем «Выполнить в любом случае».', 'Splyka откроется в отдельном окне и один раз предложит скачать FFmpeg, 119 МБ. Модели для субтитров, голоса и других функций скачиваются, когда вы впервые их включаете.'],
    phone: ['Монтаж с телефона', 'На главном экране Splyka нажмите «С телефона» и отсканируйте код. Телефон в той же сети Wi‑Fi откроет редактор в браузере, а всю обработку сделает компьютер. Видео и фото можно выбрать из галереи, сразу много. Splyka откроется и с иконки на экране iPhone, если добавить страницу на экран «Домой».'],
    source: `Нужны Windows 10 или 11 и Chrome или Edge. Хотите собрать сами, <a href="${REPO}">код и указания на GitHub</a>.`,
    note: 'Это личный проект. Нейросети работают на видеокарте или процессоре, поэтому на слабом компьютере обработка займёт больше времени.',
    footer: 'Кадры в ролике: Mixkit. Голос за кадром синтезирован. Модели и их лицензии перечислены в README.',
  },
}

const font = (family: string, file: string, weight: number) => ['latin', 'cyrillic'].map(set =>
  `@font-face { font-family: ${family}; font-weight: ${weight}; font-display: swap; src: url(fonts/${file}-${set}-${weight}-normal.woff2)${set === 'cyrillic' ? '; unicode-range: U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116' : ''} }`).join('\n')

const css = `${font('Sofia', 'sofia-sans-extra-condensed', 800)}
${font('Golos', 'golos-text', 500)}
${font('Golos', 'golos-text', 700)}
@font-face { font-family: Unbounded; font-weight: 800; font-display: swap; src: url(fonts/unbounded-latin-800-normal.woff2) }
:root { --ground: #0d1118; --ink: #f2f0eb; --soft: #a9b0b8; --tape: #f5b83d; --film: #a9cbe5; --panel: #171d27; color-scheme: dark }
* { box-sizing: border-box; margin: 0 }
body { background: radial-gradient(900px 620px at 8% 0, #22364a, transparent), radial-gradient(900px 700px at 100% 620px, #3d3017, transparent), var(--ground); color: var(--ink); font: 500 18px/1.55 Golos, sans-serif }
main, header, footer { width: min(1160px, 100% - 40px); margin-inline: auto }
header { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 26px; padding: 22px 0 }
.brand { display: flex; align-items: center; gap: 12px; margin-right: auto; font: 800 24px Unbounded, sans-serif; letter-spacing: -.04em }
.brand img { width: 34px }
nav { display: flex; gap: 4px }
nav a { padding: 5px 11px; border-radius: 8px; color: var(--soft); text-decoration: none }
nav a:hover { color: var(--ink) }
nav a[aria-current] { background: var(--panel); color: var(--ink) }
a { color: var(--tape); text-underline-offset: 3px }
a:focus-visible, video:focus-visible { outline: 3px solid var(--tape); outline-offset: 3px }
h1 { font: 800 clamp(76px, 15.5vw, 200px)/.84 Sofia, sans-serif; letter-spacing: -.01em; margin: 34px 0 26px }
h1 span { display: inline-block; margin-right: .16em }
h1 span:nth-child(2) { color: var(--tape) }
h1 span:nth-child(3) { color: var(--film) }
.lead { max-width: 58ch; font-size: 20px; color: var(--soft); margin-bottom: 34px }
video { display: block; width: 100%; aspect-ratio: 16/9; border-radius: 18px; background: #000 }
h2 { font: 800 clamp(44px, 6vw, 72px)/.95 Sofia, sans-serif; margin: 88px 0 26px }
.list { display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 30px 44px; padding: 0; list-style: none }
.list b { display: block; font: 800 32px/1.05 Sofia, sans-serif; margin-bottom: 5px }
.list span { color: var(--soft) }
.all { columns: 3 320px; column-gap: 44px }
.all section { break-inside: avoid; margin-bottom: 34px }
.all h3 { font: 800 32px/1.05 Sofia, sans-serif; color: var(--film); margin-bottom: 8px }
.all ul { padding-left: 19px; color: var(--soft); font-size: 17px; line-height: 1.42 }
.all li { margin-bottom: 7px }
.all li::marker { color: var(--tape) }
.more { margin-top: 34px }
figure img { display: block; width: 100%; height: auto; border-radius: 14px }
figcaption { color: var(--soft); margin-top: 10px; font-size: 16px }
.button { display: inline-block; margin-bottom: 34px; padding: 17px 30px; border-radius: 14px; background: var(--tape); color: #201703; font: 700 20px/1.2 Golos, sans-serif; text-decoration: none }
.button:hover { background: #ffcb62 }
.steps { display: grid; gap: 14px; margin: 0; padding-left: 26px; max-width: 66ch }
.steps li::marker { color: var(--tape); font-weight: 700 }
.note { color: var(--soft); margin: 18px 0; max-width: 66ch }
footer { color: var(--soft); font-size: 15px; padding: 60px 0 44px }`

const url = (p: Page) => SITE + (p.file === 'index.html' ? '' : p.file)
for (const [lang, p] of Object.entries(pages)) {
  const links = Object.entries(pages)
  writeFileSync(join(import.meta.dirname, '..', 'docs', p.file), `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${p.title}</title>
<meta name="description" content="${p.about}">
<link rel="canonical" href="${url(p)}">
${links.map(([l, q]) => `<link rel="alternate" hreflang="${l}" href="${url(q)}">`).join('\n')}
<meta property="og:title" content="${p.title}">
<meta property="og:description" content="${p.about}">
<meta property="og:image" content="${SITE}${p.poster}">
<link rel="icon" href="splyka-mark.svg">
<style>
${css}
</style>
</head>
<body>
<header>
  <span class="brand"><img src="splyka-mark.svg" alt="">Splyka</span>
  <nav>${links.map(([l, q]) => `<a href="${q.file === 'index.html' ? './' : q.file}" lang="${l}" hreflang="${l}"${l === lang ? ' aria-current="page"' : ''}>${q.name}</a>`).join('')}</nav>
  <a href="${REPO}">${p.code}</a>
</header>
<main>
  <h1>${p.heading.map(w => `<span>${w}</span>`).join(' ')}</h1>
  <p class="lead">${p.lead}</p>
  <p><a class="button" href="${ZIP}">${p.download}</a></p>
  <video src="${p.video}" poster="${p.poster}" controls playsinline preload="metadata"></video>

  <h2>${p.can}</h2>
  <ul class="list">
${p.features.map(([name, text]) => `    <li><b>${name}</b><span>${text}</span></li>`).join('\n')}
  </ul>
  <p class="more"><a href="#all">${ALL[lang as keyof typeof ALL].title}</a></p>

  <h2>${p.looks}</h2>
  <figure><img src="shots/${p.file === 'ru.html' ? 'editor' : 'editor-en'}.jpg" width="1600" height="1000" alt="${p.shotAlt}" loading="lazy"><figcaption>${p.shot}</figcaption></figure>

  <h2 id="all">${ALL[lang as keyof typeof ALL].title}</h2>
  <div class="all">
${ALL[lang as keyof typeof ALL].groups.map(([name, items]) => `    <section><h3>${name}</h3><ul>${items.map(i => `<li>${i}</li>`).join('')}</ul></section>`).join('\n')}
  </div>

  <h2 id="download">${p.run}</h2>
  <a class="button" href="${ZIP}">${p.download}</a>
  <ol class="steps">${p.start.map(step => `<li>${step}</li>`).join('')}</ol>
  <p class="note">${p.source}</p>

  <h2>${p.phone[0]}</h2>
  <p class="note">${p.phone[1]}</p>
  <p class="note">${p.note}</p>
</main>
<footer>${p.footer}</footer>
</body>
</html>
`)
}
console.log('page built:', Object.values(pages).map(p => p.file).join(', '))
