// Writing a song to an .m4a file (AAC) and handing it to the share sheet: save to Files,
// AirDrop, another app. The player renders the song to its end, then a fade-out (a looping
// song fades into its second time round). The file is kept in the cache folder.
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import * as Modplay from "../modules/modplay/src";
import type { Song } from "./store";

/** The file name: the title, with the artist for the bundled songs (CC BY asks for the credit). */
export function exportName(song: Song, title: string): string {
  const base = title.trim() || song.file.replace(/\.[^.]+$/, "");
  const full = song.credit ? `${base} - ${song.credit.artist}` : base;
  return full.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 80) + ".m4a";
}

export async function exportSong(song: Song, title: string, stereoSeparation: number, onProgress: (percent: number) => void): Promise<void> {
  const dir = new Directory(Paths.cache, "export");
  if (!dir.exists) dir.create();
  // only the latest export is kept
  for (const f of dir.list()) f.delete();
  const name = exportName(song, title);
  const file = new File(dir, name);
  const sub = Modplay.addListener("onExportProgress", (e) => onProgress(e.percent));
  try {
    await Modplay.exportM4a(song.uri, file.uri, { stereoSeparation });
  } finally {
    sub.remove();
  }
  await Sharing.shareAsync(file.uri, { mimeType: "audio/mp4", UTI: "public.mpeg-4-audio", dialogTitle: name });
}
