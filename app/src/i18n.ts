// The app's words in English and Japanese. Tracker terms (ORDER, ROW, CH, notes, effects)
// stay as they are in both.
import { getLocales } from "expo-localization";

export type Lang = "en" | "ja";
export type LangSetting = "auto" | Lang;

const JA = {
  songs: "曲",
  all: "すべて",
  bundled: "入っている曲",
  imported: "読み込んだ曲",
  importSongs: "曲を読み込む",
  settings: "設定",
  back: "戻る",
  songInfo: "曲の情報",
  repeat: "くり返し",
  previous: "前の曲",
  next: "次の曲",
  play: "再生",
  pause: "一時停止",
  detail: "くわしく",
  notes: "音符だけ",
  overview: "全体",
  showing: "表示中",
  channel: "チャンネル",
  mute: "消音",
  solo: "ソロ",
  showHere: "ここを表示",
  nowPlaying: "いま",
  language: "言語 / Language",
  displayLanguage: "表示する言語",
  langAuto: "端末に合わせる",
  theme: "テーマ",
  display: "表示",
  firstView: "最初の表示",
  auto: "自動",
  hideUnused: "使わないチャンネルを隠す",
  playback: "再生",
  stereo: "ステレオの広がり（MOD）",
  atEnd: "曲の終わりで",
  nextSong: "次の曲へ",
  repeatSong: "くり返す",
  about: "このアプリについて",
  licenses: "謝辞とライセンス",
  source: "ソースコード（GitHub）",
  credits: "入っている曲のクレジット",
  noSongs: "まだ曲がありません。＋で MOD・XM・IT・S3M のファイルを読み込めます。",
  cannotPlay: "この曲は再生できません",
  instruments: "楽器",
  remove: "一覧から消す",
  close: "閉じる",
  themeDark: "ダーク",
  themeAmiga: "Amiga",
  themeDos: "DOS",
  themeLight: "ライト",
} as const;

export type Key = keyof typeof JA;

const EN: Record<Key, string> = {
  songs: "Songs",
  all: "All",
  bundled: "Included",
  imported: "Imported",
  importSongs: "Import songs",
  settings: "Settings",
  back: "Back",
  songInfo: "Song info",
  repeat: "Repeat",
  previous: "Previous",
  next: "Next",
  play: "Play",
  pause: "Pause",
  detail: "Detail",
  notes: "Notes",
  overview: "Overview",
  showing: "Showing",
  channel: "Channel",
  mute: "Mute",
  solo: "Solo",
  showHere: "Show here",
  nowPlaying: "Now",
  language: "Language / 言語",
  displayLanguage: "Language",
  langAuto: "Device",
  theme: "Theme",
  display: "Display",
  firstView: "First view",
  auto: "Auto",
  hideUnused: "Hide unused channels",
  playback: "Playback",
  stereo: "Stereo width (MOD)",
  atEnd: "At the end of a song",
  nextSong: "Next song",
  repeatSong: "Repeat",
  about: "About",
  licenses: "Acknowledgements and licenses",
  source: "Source code (GitHub)",
  credits: "Credits for the included songs",
  noSongs: "No songs yet. Tap + to import MOD, XM, IT or S3M files.",
  cannotPlay: "This song cannot be played",
  instruments: "Instruments",
  remove: "Remove from the list",
  close: "Close",
  themeDark: "Dark",
  themeAmiga: "Amiga",
  themeDos: "DOS",
  themeLight: "Light",
};

export function resolveLang(s: LangSetting): Lang {
  if (s !== "auto") return s;
  const code = getLocales()[0]?.languageCode ?? "en";
  return code === "ja" ? "ja" : "en";
}

export function translator(lang: Lang) {
  const table: Record<Key, string> = lang === "ja" ? JA : EN;
  return (k: Key) => table[k];
}

export type T = ReturnType<typeof translator>;
