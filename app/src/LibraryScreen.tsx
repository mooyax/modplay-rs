// The song list: the included songs and the imported ones, a button to import, the
// settings, and the song playing now at the bottom.
import { useState } from "react";
import { Alert, Pressable, ScrollView, Text, View } from "react-native";
import { MONO } from "./theme";
import { Chip, IconButton, useApp } from "./ui";
import type { Song } from "./store";

const FORMAT_COLORS: Record<string, string> = { MOD: "#F2B36B", XM: "#8FB8FF", IT: "#5FD3B5", S3M: "#E58FB5" };

function ext(file: string) {
  return (file.split(".").pop() ?? "").toUpperCase();
}

type Props = {
  songs: Song[];
  current: Song | null;
  currentTitle: string;
  paused: boolean;
  onOpen: (s: Song) => void;
  onShowPlayer: () => void;
  onPlay: () => void;
  onPause: () => void;
  onImport: () => void;
  onRemove: (s: Song) => void;
  onSettings: () => void;
};

export default function LibraryScreen(p: Props) {
  const { theme, t } = useApp();
  const [filter, setFilter] = useState<"all" | "bundled" | "imported">("all");
  const list = p.songs.filter((s) => filter === "all" || (filter === "bundled") === s.bundled);
  const light = theme.name === "light";

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg, paddingTop: 44 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10 }}>
        <Text style={{ color: theme.text, fontSize: 26, fontWeight: "700" }}>modplay</Text>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <IconButton name="sliders" label={t("settings")} onPress={p.onSettings} />
          <IconButton name="plus" label={t("importSongs")} onPress={p.onImport} primary />
        </View>
      </View>
      <View style={{ flexDirection: "row", gap: 6, paddingHorizontal: 16, paddingBottom: 10 }}>
        <Chip label={t("all")} on={filter === "all"} onPress={() => setFilter("all")} />
        <Chip label={t("bundled")} on={filter === "bundled"} onPress={() => setFilter("bundled")} />
        <Chip label={t("imported")} on={filter === "imported"} onPress={() => setFilter("imported")} />
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 16, gap: 2 }}>
        {list.length === 0 && <Text style={{ color: theme.dim, fontSize: 14, padding: 16, lineHeight: 21 }}>{t("noSongs")}</Text>}
        {list.map((s) => {
          const f = ext(s.file);
          const fc = light ? theme.text : FORMAT_COLORS[f] ?? theme.dim;
          const now = p.current?.id === s.id;
          return (
            <Pressable
              key={s.id}
              accessibilityRole="button"
              onPress={() => p.onOpen(s)}
              onLongPress={() => {
                if (s.bundled) return;
                Alert.alert(s.file, undefined, [
                  { text: t("close"), style: "cancel" },
                  { text: t("remove"), style: "destructive", onPress: () => p.onRemove(s) },
                ]);
              }}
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
          style={{ marginHorizontal: 12, marginBottom: 26, padding: 10, borderRadius: theme.radius + 2, backgroundColor: theme.panel, borderWidth: theme.border, borderColor: theme.borderColor, flexDirection: "row", alignItems: "center", gap: 12 }}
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
        </Pressable>
      )}
    </View>
  );
}
