// Settings (language, theme, display, playback) and the about pages (acknowledgements and
// licenses, credits for the included songs).
import { useEffect, useState, type ReactNode } from "react";
import { newerInStore, openStore } from "./storeVersion";
import * as Application from "expo-application";
import * as Updates from "expo-updates";
import { Alert, Linking, Pressable, ScrollView, Switch, View } from "react-native";
import { BUILTIN_THEMES, MONO, findTheme, frame, type Theme } from "./theme";
import { BevelEdge, IconButton, Panel, Segmented, Sheet, SheetButton, Text, useApp } from "./ui";
import { resolveLang } from "./i18n";
import * as DocumentPicker from "expo-document-picker";
import * as Sharing from "expo-sharing";
import { File } from "expo-file-system";
import { addTheme, addVisual, removeTheme, removeVisual, themeToFile, visualToFile } from "./store";
import { BUILTIN_VISUALS } from "./visuals";
import { BUILTIN_PRESETS } from "./visuals/presets";
import type { VisualModule } from "./visuals/types";
import { BUNDLED } from "./songs";
import { LICENSE } from "./license";
import { FONT_LICENSE } from "./fontLicense";
import type { Settings } from "./store";
import type { Key } from "./i18n";

const REPO = "https://github.com/mooyax/modplay-rs";

type Props = {
  settings: Settings;
  onChange: (s: Settings) => void;
  onBack: () => void;
  /** themes from theme files */
  customThemes: Theme[];
  /** the theme files changed (read them again) */
  onThemes: () => void;
  /** the visual presets the user has added */
  customVisuals: VisualModule[];
  /** the visual preset files changed (read them again) */
  onVisuals: () => void;
};

export default function SettingsScreen({ settings, onChange, onBack, customThemes, onThemes, customVisuals, onVisuals }: Props) {
  const { theme, t } = useApp();
  const [page, setPage] = useState<"main" | "licenses" | "credits">("main");
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => onChange({ ...settings, [k]: v });

  const title = page === "main" ? t("settings") : page === "licenses" ? t("licenses") : t("credits");

  const Section = ({ label, children }: { label: string; children: ReactNode }) => (
    <View style={{ gap: 8 }}>
      <Text style={{ color: theme.dim, fontSize: 12, fontWeight: "600", paddingHorizontal: 4 }}>{label}</Text>
      <Panel>{children}</Panel>
    </View>
  );
  const Row = ({ label, children, last, onPress }: { label: string; children?: ReactNode; last?: boolean; onPress?: () => void }) => (
    <Pressable
      disabled={!onPress}
      onPress={onPress}
      accessibilityRole={onPress ? "button" : undefined}
      style={{ minHeight: 50, paddingHorizontal: 14, paddingVertical: 8, flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, borderBottomWidth: last ? 0 : 1, borderBottomColor: theme.panel2 }}
    >
      <Text style={{ color: theme.text, fontSize: 15 }}>{label}</Text>
      {children ?? <Text style={{ color: theme.dim, fontSize: 16 }}>›</Text>}
    </Pressable>
  );

  // the version, and which JavaScript is running: the one built into the app, or an OTA update
  const [check, setCheck] = useState<"idle" | "checking" | "latest" | "error">("idle");
  // a newer app version in the store (looked up when the settings open, and on a check)
  const [storeNew, setStoreNew] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    newerInStore().then((v) => live && setStoreNew(v));
    return () => {
      live = false;
    };
  }, []);
  const checkUpdate = async () => {
    setCheck("checking");
    newerInStore().then(setStoreNew);
    try {
      const r = await Updates.checkForUpdateAsync();
      if (!r.isAvailable) return setCheck("latest");
      await Updates.fetchUpdateAsync();
      await Updates.reloadAsync(); // starts again with the update
    } catch {
      setCheck("error");
    }
  };
  const valueText = (v: string) => <Text style={{ color: theme.dim, fontSize: 13, fontFamily: MONO }}>{v}</Text>;
  const when = (d: Date | null) => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : "");
  const running = !Updates.isEnabled ? t("otaOff") : Updates.isEmbeddedLaunch ? t("otaBuiltIn") : `${t("otaUpdate")} ${when(Updates.createdAt)}`;

  // themes: the built-in ones and those from theme files; a theme file can be imported here
  // (or opened with Featherplay from another app), and the current theme exported as one
  const lang = resolveLang(settings.lang);
  const allThemes = [...BUILTIN_THEMES, ...customThemes];
  const [themeMenu, setThemeMenu] = useState<Theme | null>(null);
  const [themeError, setThemeError] = useState("");
  const importTheme = async () => {
    setThemeError("");
    const r = await DocumentPicker.getDocumentAsync({ type: ["application/json", "public.json", "*/*"], copyToCacheDirectory: true });
    if (r.canceled || !r.assets?.[0]) return;
    try {
      const th = addTheme(await new File(r.assets[0].uri).text());
      if (typeof th === "string") return setThemeError(`${t("themeImportFailed")}: ${th}`);
      onThemes();
      set("theme", th.id);
    } catch (e: any) {
      setThemeError(`${t("themeImportFailed")}: ${String(e?.message ?? e)}`);
    }
  };
  const exportTheme = async () => {
    let th = findTheme(settings.theme, customThemes);
    // a built-in theme goes out as the start of a new one (its id is taken)
    if (BUILTIN_THEMES.includes(th)) th = { ...th, id: `${th.id}-custom`, name: { ja: `${th.name.ja} カスタム`, en: `${th.name.en} custom` } };
    await Sharing.shareAsync(themeToFile(th), { mimeType: "application/json", UTI: "public.json", dialogTitle: th.name[lang] });
  };

  // visual presets: JSON files that describe an effect of the Visual view (data only: layers,
  // colours and numbers; see docs/visual-presets.md). Imported from the user's own files, or the
  // samples added; a tap picks one for the Visual view, a long press exports or removes it
  const [presetMenu, setPresetMenu] = useState<VisualModule | null>(null);
  const [presetMsg, setPresetMsg] = useState("");
  const importPreset = async () => {
    setPresetMsg("");
    const r = await DocumentPicker.getDocumentAsync({ type: ["application/json", "public.json", "*/*"], copyToCacheDirectory: true });
    if (r.canceled || !r.assets?.[0]) return;
    try {
      const v = addVisual(await new File(r.assets[0].uri).text());
      if (typeof v === "string") return setPresetMsg(`${t("presetImportFailed")}: ${v}`);
      onVisuals();
      set("visual", v.id);
      setPresetMsg(`${t("presetAdded")}: ${v.name[lang]}`);
    } catch (e: any) {
      setPresetMsg(`${t("presetImportFailed")}: ${String(e?.message ?? e)}`);
    }
  };

  const main = (
    <View style={{ gap: 18 }}>
      <Section label={t("language")}>
        <Row label={t("displayLanguage")} last>
          <Segmented
            options={[
              { v: "auto", label: t("langAuto") },
              { v: "en", label: "English" },
              { v: "ja", label: "日本語" },
            ]}
            value={settings.lang}
            onChange={(v) => set("lang", v)}
          />
        </Row>
      </Section>

      <Section label={t("theme")}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", padding: 8 }}>
          {allThemes.map((th) => {
            const on = settings.theme === th.id;
            const custom = !BUILTIN_THEMES.includes(th);
            return (
              <Pressable
                key={th.id}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={th.name[lang]}
                onPress={() => set("theme", th.id)}
                onLongPress={custom ? () => setThemeMenu(th) : undefined}
                style={{ width: "25%", padding: 5, gap: 6, borderRadius: theme.radius, borderWidth: 2, borderColor: on ? theme.acc : "transparent" }}
              >
                <View style={{ height: 70, borderRadius: th.radius ? 8 : 0, backgroundColor: th.bg, padding: 8, gap: 5, ...frame(th) }}>
                  {[0.6, 0.85, 0.45, 0.7].map((w, i) => (
                    <View key={i} style={{ height: 5, width: `${w * 100}%`, borderRadius: th.radius ? 2 : 0, backgroundColor: i % 2 ? th.acc : th.note, opacity: i > 1 ? 0.6 : 1 }} />
                  ))}
                  <BevelEdge theme={th} outer={theme.panel} />
                </View>
                <Text numberOfLines={1} style={{ color: on ? theme.text : theme.dim, fontSize: 12, textAlign: "center" }}>{th.name[lang]}</Text>
              </Pressable>
            );
          })}
        </View>
        {themeError !== "" && <Text style={{ color: theme.note, fontSize: 12, paddingHorizontal: 14, paddingBottom: 6 }}>{themeError}</Text>}
        <Row label={t("themeImport")} onPress={importTheme} />
        <Row label={t("themeExport")} onPress={exportTheme} last />
      </Section>

      <Section label={t("presets")}>
        {[...BUILTIN_VISUALS.filter((v) => v.id in BUILTIN_PRESETS), ...customVisuals].map((v) => (
          <Pressable
            key={v.id}
            accessibilityRole="button"
            accessibilityState={{ selected: settings.visual === v.id }}
            onPress={() => set("visual", v.id)}
            onLongPress={() => setPresetMenu(v)}
            style={{ minHeight: 46, paddingHorizontal: 14, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 10, borderBottomWidth: 1, borderBottomColor: theme.panel2 }}
          >
            <Text style={{ flex: 1, color: settings.visual === v.id ? theme.acc : theme.text, fontSize: 15 }}>
              {v.name[lang]}
              {v.id in BUILTIN_PRESETS && <Text style={{ color: theme.dim, fontSize: 12 }}>{`  ${t("presetBuiltin")}`}</Text>}
            </Text>
            <Text style={{ color: theme.dim, fontSize: 16 }} onPress={() => setPresetMenu(v)} accessibilityLabel={t("presetMenu")}>
              ⋯
            </Text>
          </Pressable>
        ))}
        <Text style={{ color: theme.dim, fontSize: 12, paddingHorizontal: 14, paddingVertical: 10 }}>{t("presetsNone")}</Text>
        {presetMsg !== "" && <Text style={{ color: theme.note, fontSize: 12, paddingHorizontal: 14, paddingVertical: 6 }}>{presetMsg}</Text>}
        <Row label={t("presetImport")} onPress={importPreset} />
        <Row label={t("presetFormat")} onPress={() => Linking.openURL(`${REPO}/blob/main/app/docs/visual-presets${lang === "ja" ? ".ja" : ""}.md`)} last />
      </Section>

      <Section label={t("display")}>
        <Row label={t("firstView")}>
          <Segmented
            options={[
              { v: "detail", label: t("detail") },
              { v: "notes", label: t("notes") },
              { v: "overview", label: t("overview") },
            ]}
            value={settings.firstView}
            onChange={(v) => set("firstView", v)}
          />
        </Row>
        <Row label={t("hideUnused")} last>
          <Switch value={settings.hideUnused} onValueChange={(v) => set("hideUnused", v)} trackColor={{ true: theme.acc, false: theme.faint }} />
        </Row>
      </Section>

      <Section label={t("playback")}>
        <Row label={t("stereo")}>
          <Segmented
            options={[0, 20, 50, 100].map((v) => ({ v, label: `${v}%` }))}
            value={settings.stereo}
            onChange={(v) => set("stereo", v)}
          />
        </Row>
        <Row label={t("atEnd")} last>
          <Segmented
            options={[
              { v: "next", label: t("nextSong") },
              { v: "repeat", label: t("repeatSong") },
            ]}
            value={settings.endAction}
            onChange={(v) => set("endAction", v)}
          />
        </Row>
      </Section>

      <Section label={t("about")}>
        <Row label={t("licenses")} onPress={() => setPage("licenses")} />
        <Row label={t("credits")} onPress={() => setPage("credits")} />
        <Row label={t("source")} onPress={() => Linking.openURL(REPO)} last />
      </Section>

      <Section label={t("appVersion")}>
        <Row label={t("version")}>{valueText(`${Application.nativeApplicationVersion ?? "?"} (${Application.nativeBuildVersion ?? "?"})`)}</Row>
        {storeNew && (
          // (only the store can bring a newer app version; an OTA update cannot)
          <Row label={`${t("storeNewer")} ${storeNew}`} onPress={openStore}>
            <Text style={{ color: theme.acc, fontSize: 14, fontWeight: "600" }}>{t("openStore")} ›</Text>
          </Row>
        )}
        <Row label={t("otaRunning")}>{valueText(running)}</Row>
        {Updates.isEnabled && (
          <>
            <Row label={t("otaChannel")}>{valueText(`${Updates.channel ?? "-"} · ${(Updates.runtimeVersion ?? "-").slice(0, 8)}`)}</Row>
            {!Updates.isEmbeddedLaunch && <Row label={t("otaId")}>{valueText((Updates.updateId ?? "").slice(0, 8))}</Row>}
            <Row label={t("otaCheck")} onPress={check === "checking" ? undefined : checkUpdate} last>
              {valueText(check === "checking" ? t("otaChecking") : check === "latest" ? t("otaLatest") : check === "error" ? t("otaError") : "›")}
            </Row>
          </>
        )}
      </Section>
    </View>
  );

  const presetSheet = presetMenu && (
    <Sheet onClose={() => setPresetMenu(null)} title={presetMenu.name[lang]}>
      <SheetButton
        label={t("presetExport")}
        onPress={() => {
          const p = presetMenu;
          setPresetMenu(null);
          // The share sheet opens once this sheet has slid away: opened while it is still closing,
          // iOS shows nothing. A failure is shown rather than lost.
          setTimeout(async () => {
            try {
              const uri = visualToFile(p.id, BUILTIN_PRESETS[p.id]);
              if (!uri) throw new Error("the preset's file is missing");
              await Sharing.shareAsync(uri, { mimeType: "application/json", UTI: "public.json", dialogTitle: p.name[lang] });
            } catch (e: any) {
              Alert.alert(t("presetExport"), String(e?.message ?? e));
            }
          }, 450);
        }}
      />
      {!(presetMenu.id in BUILTIN_PRESETS) && <SheetButton
        danger
        label={t("presetRemove")}
        onPress={() => {
          removeVisual(presetMenu.id);
          if (settings.visual === presetMenu.id) set("visual", "copper");
          onVisuals();
          setPresetMenu(null);
        }}
      />}
    </Sheet>
  );

  const themeSheet = themeMenu && (
    <Sheet onClose={() => setThemeMenu(null)} title={themeMenu.name[lang] + (themeMenu.author ? ` · ${t("themeBy")} ${themeMenu.author}` : "")}>
      <SheetButton
        danger
        label={t("themeRemove")}
        onPress={() => {
          removeTheme(themeMenu.id);
          if (settings.theme === themeMenu.id) set("theme", "dark");
          onThemes();
          setThemeMenu(null);
        }}
      />
    </Sheet>
  );

  const credit = (name: string, url: string, what: string) => (
    <Text style={{ color: theme.dim, fontSize: 13, lineHeight: 20 }}>
      <Text style={{ color: theme.acc }} onPress={() => Linking.openURL(url)}>
        {name}
      </Text>{" "}
      {what}
    </Text>
  );

  const licenses = (
    <View style={{ gap: 12 }}>
      <Text style={{ color: theme.text, fontSize: 15, lineHeight: 22 }}>Featherplay — tracker music (MOD / XM / IT / S3M) played by engines written in Rust.</Text>
      {credit("modplay-rs", REPO, "— the source of this app and its player (BSD-3-Clause)")}
      {credit("featheraudio", "https://github.com/mooyax/featheraudio", "— the playback engines (MIT / Apache-2.0, with the BSD-3-Clause parts below)")}
      {credit("pt2-clone", "https://github.com/8bitbubsy/pt2-clone", "by Olav Sørensen (8bitbubsy) — the MOD engine is a port of its replayer, Paula emulation and filters (BSD-3-Clause)")}
      {credit("ft2-clone", "https://github.com/8bitbubsy/ft2-clone", "by Olav Sørensen (8bitbubsy) — the XM engine is a port of its replayer (BSD-3-Clause)")}
      {credit("OpenMPT", "https://openmpt.org/", "by the OpenMPT Project Developers and Olivier Lapicque — the reference for the IT / S3M engine (BSD-3-Clause)")}
      <Text style={{ color: theme.dim, fontSize: 13, lineHeight: 20 }}>
        Ultimate Soundtracker and ProTracker (Amiga), Scream Tracker 3 (Future Crew), FastTracker 2 (Triton), Impulse Tracker (Jeffrey Lim) — and everyone who made music with them.
      </Text>
      <Panel style={{ padding: 12 }}>
        <Text style={{ color: theme.dim, fontSize: 11, lineHeight: 16, fontFamily: MONO }}>{LICENSE}</Text>
      </Panel>
      {credit("Topaz Unicode", "https://gitlab.com/Screwtapello/topaz-unicode", "by Screwtape and PixelMplus by itouhiro (M+ FONTS PROJECT) — the Amiga theme's font")}
      <Panel style={{ padding: 12 }}>
        <Text style={{ color: theme.dim, fontSize: 11, lineHeight: 16, fontFamily: MONO }}>{FONT_LICENSE}</Text>
      </Panel>
    </View>
  );

  const credits = (
    <View style={{ gap: 10 }}>
      {BUNDLED.map((b) => (
        <Panel key={b.file} style={{ padding: 12, gap: 4 }}>
          <Text style={{ color: theme.text, fontSize: 15, fontWeight: "600" }}>{b.title}</Text>
          <Text style={{ color: theme.dim, fontSize: 13 }}>
            {b.artist} · {b.license} · {b.file}
          </Text>
          {b.url && (
            <Text style={{ color: theme.acc, fontSize: 12 }} onPress={() => Linking.openURL(b.url!)}>
              {b.url}
            </Text>
          )}
        </Panel>
      ))}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg, paddingTop: 44 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10 }}>
        <IconButton name="back" label={t("back")} onPress={() => (page === "main" ? onBack() : setPage("main"))} />
        <Text style={{ color: theme.text, fontSize: 22, fontWeight: "700", flexShrink: 1 }}>{title}</Text>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>{page === "main" ? main : page === "licenses" ? licenses : credits}</ScrollView>
      {themeSheet}
      {presetSheet}
    </View>
  );
}
