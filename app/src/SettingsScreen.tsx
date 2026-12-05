// Settings (language, theme, display, playback) and the about pages (acknowledgements and
// licenses, credits for the included songs).
import { useState, type ReactNode } from "react";
import * as Application from "expo-application";
import * as Updates from "expo-updates";
import { Linking, Pressable, ScrollView, Switch, Text, View } from "react-native";
import { THEMES, MONO, frame, type ThemeName } from "./theme";
import { IconButton, Panel, Segmented, useApp } from "./ui";
import { BUNDLED } from "./songs";
import { LICENSE } from "./license";
import type { Settings } from "./store";
import type { Key } from "./i18n";

const REPO = "https://github.com/mooyax/modplay-rs";

type Props = { settings: Settings; onChange: (s: Settings) => void; onBack: () => void };

export default function SettingsScreen({ settings, onChange, onBack }: Props) {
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
  const checkUpdate = async () => {
    setCheck("checking");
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

  const themeNames: { v: ThemeName; k: Key }[] = [
    { v: "dark", k: "themeDark" },
    { v: "amiga", k: "themeAmiga" },
    { v: "mui", k: "themeMui" },
    { v: "light", k: "themeLight" },
  ];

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
        <View style={{ flexDirection: "row", gap: 4, padding: 8 }}>
          {themeNames.map(({ v, k }) => {
            const th = THEMES[v];
            const on = settings.theme === v;
            return (
              <Pressable
                key={v}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={t(k)}
                onPress={() => set("theme", v)}
                style={{ flex: 1, padding: 5, gap: 6, borderRadius: theme.radius, borderWidth: 2, borderColor: on ? theme.acc : "transparent" }}
              >
                <View style={{ height: 70, borderRadius: th.radius ? 8 : 0, backgroundColor: th.bg, padding: 8, gap: 5, ...frame(th) }}>
                  {[0.6, 0.85, 0.45, 0.7].map((w, i) => (
                    <View key={i} style={{ height: 5, width: `${w * 100}%`, borderRadius: th.radius ? 2 : 0, backgroundColor: i % 2 ? th.acc : th.note, opacity: i > 1 ? 0.6 : 1 }} />
                  ))}
                </View>
                <Text style={{ color: on ? theme.text : theme.dim, fontSize: 12, textAlign: "center" }}>{t(k)}</Text>
              </Pressable>
            );
          })}
        </View>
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
    </View>
  );
}
