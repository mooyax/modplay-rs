// The song list: the included songs, the imported ones and the playlists, a button to
// import, the settings, and the song playing now at the bottom.
// Long-press a song: add it to a playlist, take it out of the playlist shown, remove an
// imported song. Long-press a playlist: rename or delete it.
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { MONO, frame } from "./theme";
import { BevelEdge, Chip, IconButton, NameInput, Sheet, SheetButton, Text, useApp } from "./ui";
import type { Playlist, Song } from "./store";

const FORMAT_COLORS: Record<string, string> = { MOD: "#F2B36B", XM: "#8FB8FF", IT: "#5FD3B5", S3M: "#E58FB5" };

function ext(file: string) {
  return (file.split(".").pop() ?? "").toUpperCase();
}

export type Filter = "all" | "bundled" | "imported" | `pl:${string}`;

type Props = {
  songs: Song[];
  playlists: Playlist[];
  filter: Filter;
  onFilter: (f: Filter) => void;
  current: Song | null;
  currentTitle: string;
  paused: boolean;
  /** a song tapped, with the list it was in (what plays next) */
  onOpen: (s: Song, list: Song[]) => void;
  onShowPlayer: () => void;
  onPlay: () => void;
  onPause: () => void;
  onImport: () => void;
  onRemove: (s: Song) => void;
  onExport: (s: Song) => void;
  onSettings: () => void;
  onPlaylists: (p: Playlist[]) => void;
};

export function songsOf(songs: Song[], playlists: Playlist[], filter: Filter): Song[] {
  if (filter.startsWith("pl:")) {
    const pl = playlists.find((p) => `pl:${p.id}` === filter);
    if (!pl) return [];
    const byId = new Map(songs.map((s) => [s.id, s]));
    return pl.songs.map((id) => byId.get(id)).filter((s): s is Song => !!s);
  }
  return songs.filter((s) => filter === "all" || (filter === "bundled") === s.bundled);
}

export default function LibraryScreen(p: Props) {
  const { theme, t } = useApp();
  const [menu, setMenu] = useState<Song | null>(null);
  const [adding, setAdding] = useState<Song | null>(null);
  const [plMenu, setPlMenu] = useState<Playlist | null>(null);
  const [naming, setNaming] = useState<{ pl?: Playlist; addSong?: Song } | null>(null);
  const light = theme.statusBar === "dark";
  const filter = p.filter;
  const list = songsOf(p.songs, p.playlists, filter);
  const shownPl = filter.startsWith("pl:") ? p.playlists.find((x) => `pl:${x.id}` === filter) : undefined;

  const savePl = (pls: Playlist[]) => p.onPlaylists(pls);
  const addTo = (pl: Playlist, s: Song) => {
    if (!pl.songs.includes(s.id)) savePl(p.playlists.map((x) => (x.id === pl.id ? { ...x, songs: [...x.songs, s.id] } : x)));
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg, paddingTop: 44 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10 }}>
        <Text style={{ color: theme.text, fontSize: 26, fontWeight: "700" }}>Featherplay</Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <IconButton name="sliders" label={t("settings")} onPress={p.onSettings} />
          <IconButton name="plus" label={t("importSongs")} onPress={p.onImport} primary />
        </View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingBottom: 10 }}>
        <Chip label={t("all")} on={filter === "all"} onPress={() => p.onFilter("all")} />
        <Chip label={t("bundled")} on={filter === "bundled"} onPress={() => p.onFilter("bundled")} />
        <Chip label={t("imported")} on={filter === "imported"} onPress={() => p.onFilter("imported")} />
        {p.playlists.map((pl) => (
          <Chip key={pl.id} label={`♪ ${pl.name}`} on={filter === `pl:${pl.id}`} onPress={() => p.onFilter(`pl:${pl.id}`)} onLongPress={() => setPlMenu(pl)} />
        ))}
        <Chip label={`＋ ${t("newPlaylist")}`} on={false} onPress={() => setNaming({})} />
      </ScrollView>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 16, gap: 2 }}>
        {list.length === 0 && <Text style={{ color: theme.dim, fontSize: 14, padding: 16, lineHeight: 21 }}>{shownPl ? t("emptyPlaylist") : t("noSongs")}</Text>}
        {list.map((s) => {
          const f = ext(s.file);
          const fc = light ? theme.text : FORMAT_COLORS[f] ?? theme.dim;
          const now = p.current?.id === s.id;
          return (
            <Pressable
              key={s.id}
              accessibilityRole="button"
              onPress={() => p.onOpen(s, list)}
              onLongPress={() => setMenu(s)}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                minHeight: 56,
                paddingHorizontal: 12,
                paddingVertical: 8,
                borderRadius: theme.radius,
                backgroundColor: now ? theme.chipOn : pressed ? theme.panel : "transparent",
              })}
            >
              <View style={{ width: 42, height: 22, borderRadius: theme.radius ? 6 : 0, borderWidth: 1, borderColor: fc, alignItems: "center", justifyContent: "center" }}>
                <Text style={{ color: fc, fontSize: 11, fontWeight: "600", fontFamily: MONO }}>{f}</Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ color: theme.text, fontSize: 15, fontWeight: "600" }}>
                  {s.credit?.title ?? s.file.replace(/\.[^.]+$/, "")}
                </Text>
                <Text numberOfLines={1} style={{ color: theme.dim, fontSize: 12 }}>
                  {s.credit ? `${s.credit.artist} · ${s.credit.license}` : s.file}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </ScrollView>
      {p.current && (
        <Pressable
          accessibilityRole="button"
          onPress={p.onShowPlayer}
          style={{ marginHorizontal: 12, marginBottom: 26, padding: 10, borderRadius: theme.radius ? theme.radius + 2 : 0, backgroundColor: theme.panel, ...frame(theme), flexDirection: "row", alignItems: "center", gap: 12 }}
        >
          <View style={{ flex: 1, minWidth: 0, paddingLeft: 4 }}>
            <Text numberOfLines={1} style={{ color: theme.text, fontSize: 14, fontWeight: "600" }}>
              {p.currentTitle}
            </Text>
            <Text numberOfLines={1} style={{ color: theme.dim, fontSize: 12, fontFamily: MONO }}>
              {p.current.file}
            </Text>
          </View>
          {p.paused ? <IconButton name="play" label={t("play")} onPress={p.onPlay} primary /> : <IconButton name="pause" label={t("pause")} onPress={p.onPause} primary />}
          <BevelEdge theme={theme} />
        </Pressable>
      )}

      {menu && (
        <Sheet title={menu.credit?.title ?? menu.file} onClose={() => setMenu(null)}>
          <SheetButton
            label={t("addToPlaylist")}
            onPress={() => {
              setAdding(menu);
              setMenu(null);
            }}
          />
          {shownPl && (
            <SheetButton
              label={t("removeFromPlaylist")}
              onPress={() => {
                savePl(p.playlists.map((x) => (x.id === shownPl.id ? { ...x, songs: x.songs.filter((id) => id !== menu.id) } : x)));
                setMenu(null);
              }}
            />
          )}
          <SheetButton
            label={t("exportM4a")}
            onPress={() => {
              p.onExport(menu);
              setMenu(null);
            }}
          />
          {!menu.bundled && (
            <SheetButton
              danger
              label={t("remove")}
              onPress={() => {
                p.onRemove(menu);
                setMenu(null);
              }}
            />
          )}
          <SheetButton label={t("cancel")} onPress={() => setMenu(null)} />
        </Sheet>
      )}

      {adding && (
        <Sheet title={t("addToPlaylist")} onClose={() => setAdding(null)}>
          {p.playlists.map((pl) => (
            <SheetButton
              key={pl.id}
              label={`♪ ${pl.name}${pl.songs.includes(adding.id) ? "  ✓" : ""}`}
              onPress={() => {
                addTo(pl, adding);
                setAdding(null);
              }}
            />
          ))}
          <SheetButton
            label={`＋ ${t("newPlaylist")}`}
            onPress={() => {
              setNaming({ addSong: adding });
              setAdding(null);
            }}
          />
          <SheetButton label={t("cancel")} onPress={() => setAdding(null)} />
        </Sheet>
      )}

      {plMenu && (
        <Sheet title={`♪ ${plMenu.name}`} onClose={() => setPlMenu(null)}>
          <SheetButton
            label={t("rename")}
            onPress={() => {
              setNaming({ pl: plMenu });
              setPlMenu(null);
            }}
          />
          <SheetButton
            danger
            label={t("deletePlaylist")}
            onPress={() => {
              savePl(p.playlists.filter((x) => x.id !== plMenu.id));
              if (filter === `pl:${plMenu.id}`) p.onFilter("all");
              setPlMenu(null);
            }}
          />
          <SheetButton label={t("cancel")} onPress={() => setPlMenu(null)} />
        </Sheet>
      )}

      {naming && (
        <NameInput
          title={t("playlistName")}
          initial={naming.pl?.name}
          onClose={() => setNaming(null)}
          onDone={(name) => {
            if (naming.pl) {
              savePl(p.playlists.map((x) => (x.id === naming.pl!.id ? { ...x, name } : x)));
            } else {
              const pl: Playlist = { id: Date.now().toString(36), name, songs: naming.addSong ? [naming.addSong.id] : [] };
              savePl([...p.playlists, pl]);
              p.onFilter(`pl:${pl.id}`);
            }
            setNaming(null);
          }}
        />
      )}
    </View>
  );
}
