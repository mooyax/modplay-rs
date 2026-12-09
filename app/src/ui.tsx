// Small shared pieces: icons drawn with views (no icon font), buttons, chips.
import { createContext, useContext, useState, type ReactNode } from "react";
import Svg, { Path, Text as SvgText } from "react-native-svg";
import { Modal, Pressable, StyleSheet, Text as RNText, TextInput as RNTextInput, View, type TextInputProps, type TextProps, type ViewStyle } from "react-native";
import { AP, bevelWidth, fontStyle, frame, textOf, type Theme } from "./theme";
import type { T } from "./i18n";

/**
 * The bevelled edge of a frame, in a theme with `bevel` (nothing in other themes): put it last in
 * a view whose style has frame(theme). Drawn with views laid on whole device pixels, so the lines
 * stay sharp: light top-left, dark bottom-right (the other way round when recessed), an inner line
 * in the half colours, and corners cut in steps. `outer` is the colour behind the frame, which
 * shows in the cut corners; `square` keeps the corners (sheets at the screen's edge). Over a
 * picture (<OverPicture>) the corners stay square too: no one colour could stand for what shows
 * through a cut corner there.
 */
export function BevelEdge({ theme: t, kind = "raised", outer, square }: { theme: Theme; kind?: "raised" | "recessed"; outer?: string; square?: boolean }) {
  const overPicture = useContext(PictureBehind);
  const b = t.bevel;
  if (!b) return null;
  const a = AP;
  const w = bevelWidth(t);
  const half = !!(b.halfLight && b.halfDark);
  const up = kind === "raised";
  const L = up ? b.light : b.dark;
  const D = up ? b.dark : b.light;
  const HL = up ? b.halfLight : b.halfDark;
  const HD = up ? b.halfDark : b.halfLight;
  const parts: ReactNode[] = [];
  const add = (st: ViewStyle, color?: string) => {
    if (color) parts.push(<View key={parts.length} style={[{ position: "absolute", backgroundColor: color }, st]} />);
  };
  if (b.corner === "stepped" && !square && !overPicture) {
    // the outer line runs in a staircase round each corner: 2 pixels cut, then 1
    const bg = outer ?? t.bg;
    for (const y of ["top", "bottom"] as const)
      for (const x of ["left", "right"] as const) {
        add({ [y]: 0, [x]: 0, width: 2 * a, height: a }, bg);
        add({ [y]: a, [x]: 0, width: a, height: a }, bg);
      }
    add({ top: 0, left: 2 * a, right: 2 * a, height: a }, L);
    add({ left: 0, top: 2 * a, bottom: 2 * a, width: a }, L);
    add({ bottom: 0, left: 2 * a, right: 2 * a, height: a }, D);
    add({ right: 0, top: 2 * a, bottom: 2 * a, width: a }, D);
    add({ top: a, left: a, width: a, height: a }, L);
    add({ bottom: a, right: a, width: a, height: a }, D);
    add({ top: a, right: a, width: a, height: a }, b.halfDark ?? D);
    add({ bottom: a, left: a, width: a, height: a }, b.halfDark ?? D);
    if (half) {
      add({ top: a, left: 2 * a, right: 2 * a, height: a }, HL);
      add({ left: a, top: 2 * a, bottom: 2 * a, width: a }, HL);
      add({ bottom: a, left: 2 * a, right: 2 * a, height: a }, HD);
      add({ right: a, top: 2 * a, bottom: 2 * a, width: a }, HD);
    }
  } else {
    // square corners: the dark lines own the top-right and bottom-left corners
    add({ top: 0, left: 0, right: a, height: a }, L);
    add({ top: 0, left: 0, bottom: a, width: a }, L);
    add({ bottom: 0, left: 0, right: 0, height: a }, D);
    add({ top: 0, right: 0, bottom: 0, width: a }, D);
    if (half) {
      add({ top: a, left: a, right: 2 * a, height: a }, HL);
      add({ top: a, left: a, bottom: 2 * a, width: a }, HL);
      add({ bottom: a, left: a, right: a, height: a }, HD);
      add({ top: a, right: a, bottom: a, width: a }, HD);
    }
  }
  return (
    <View pointerEvents="none" style={{ position: "absolute", top: -w, left: -w, right: -w, bottom: -w }}>
      {parts}
    </View>
  );
}

const PictureBehind = createContext(false);
/** controls laid over a picture (the full-screen views): their bevels keep square corners */
export const OverPicture = ({ children }: { children: ReactNode }) => <PictureBehind.Provider value={true}>{children}</PictureBehind.Provider>;

/** a pressed label in a bevelled frame moves a pixel down-right, as on the Amiga */
const sink = (t: Theme, down: boolean) => (t.bevel && down ? { transform: [{ translateX: AP }, { translateY: AP }] } : undefined);

export const Ctx = createContext<{ theme: Theme; t: T }>(null as any);
export const useApp = () => useContext(Ctx);

/** Text in the theme's font (the screens use this in place of React Native's Text) */
export function Text(p: TextProps) {
  const theme = useContext(Ctx)?.theme;
  const f = theme && fontStyle(theme, p.style, textOf(p.children));
  return <RNText {...p} style={f ? [p.style, f] : p.style} />;
}

/** a TextInput in the theme's font */
export function TextInput(p: TextInputProps) {
  const theme = useContext(Ctx)?.theme;
  const f = theme && fontStyle(theme, p.style, String(p.value ?? p.defaultValue ?? p.placeholder ?? ""));
  return <RNTextInput {...p} style={f ? [p.style, f] : p.style} />;
}

type IconName = "play" | "pause" | "prev" | "next" | "plus" | "back" | "sliders" | "info" | "repeat" | "repeatOne" | "share" | "shuffle";

export function Icon({ name, size = 20, color }: { name: IconName; size?: number; color: string }) {
  const s = size;
  const tri = (dir: "right" | "left", h: number) => (
    <View
      style={{
        width: 0,
        height: 0,
        borderTopWidth: h / 2,
        borderBottomWidth: h / 2,
        borderTopColor: "transparent",
        borderBottomColor: "transparent",
        ...(dir === "right" ? { borderLeftWidth: h * 0.85, borderLeftColor: color } : { borderRightWidth: h * 0.85, borderRightColor: color }),
      }}
    />
  );
  const bar = (w: number, h: number) => <View style={{ width: w, height: h, backgroundColor: color, borderRadius: 1 }} />;
  let body: ReactNode = null;
  switch (name) {
    case "play":
      body = <View style={{ marginLeft: s * 0.12 }}>{tri("right", s * 0.8)}</View>;
      break;
    case "pause":
      body = (
        <View style={{ flexDirection: "row", gap: s * 0.22 }}>
          {bar(s * 0.2, s * 0.75)}
          {bar(s * 0.2, s * 0.75)}
        </View>
      );
      break;
    case "prev":
      body = (
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          {bar(s * 0.14, s * 0.65)}
          {tri("left", s * 0.65)}
        </View>
      );
      break;
    case "next":
      body = (
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          {tri("right", s * 0.65)}
          {bar(s * 0.14, s * 0.65)}
        </View>
      );
      break;
    case "plus":
      body = (
        <View style={{ width: s * 0.7, height: s * 0.7, alignItems: "center", justifyContent: "center" }}>
          <View style={{ position: "absolute" }}>{bar(s * 0.7, s * 0.12)}</View>
          <View style={{ position: "absolute" }}>{bar(s * 0.12, s * 0.7)}</View>
        </View>
      );
      break;
    case "back":
      body = (
        <View
          style={{
            width: s * 0.45,
            height: s * 0.45,
            borderLeftWidth: 2.5,
            borderBottomWidth: 2.5,
            borderColor: color,
            transform: [{ rotate: "45deg" }],
            marginLeft: s * 0.15,
          }}
        />
      );
      break;
    case "sliders":
      body = (
        <View style={{ gap: s * 0.16 }}>
          {[0.25, 0.6, 0.4].map((k, i) => (
            <View key={i} style={{ width: s * 0.75, height: 2, backgroundColor: color }}>
              <View style={{ position: "absolute", left: s * 0.75 * k - 3, top: -2.5, width: 7, height: 7, borderRadius: 4, backgroundColor: color }} />
            </View>
          ))}
        </View>
      );
      break;
    case "info":
      body = (
        <View style={{ width: s * 0.85, height: s * 0.85, borderRadius: s, borderWidth: 2, borderColor: color, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ color, fontSize: s * 0.5, fontWeight: "700", lineHeight: s * 0.6 }}>i</Text>
        </View>
      );
      break;
    case "share":
      // a box with an arrow out of it (the iOS share symbol)
      body = (
        <Svg width={s} height={s} viewBox="0 0 24 24">
          <Path d="M16 5l-1.42 1.42-1.59-1.59V16h-1.98V4.83L9.42 6.42 8 5l4-4 4 4zm4 5v11c0 1.1-.9 2-2 2H6c-1.11 0-2-.9-2-2V10c0-1.11.89-2 2-2h3v2H6v11h12V10h-3V8h3c1.1 0 2 .89 2 2z" fill={color} />
        </Svg>
      );
      break;
    case "shuffle":
      // two crossing arrows
      body = (
        <Svg width={s} height={s} viewBox="0 0 24 24">
          <Path d="M10.59 9.17L5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41l-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z" fill={color} />
        </Svg>
      );
      break;
    case "repeat":
    case "repeatOne":
      // two arrows chasing each other round a loop; "repeatOne" has a 1 in the middle
      body = (
        <Svg width={s} height={s} viewBox="0 0 24 24">
          <Path d="M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z" fill={color} />
          {name === "repeatOne" && (
            <SvgText x={12} y={15.2} fontSize={8.5} fontWeight="700" fill={color} textAnchor="middle">
              1
            </SvgText>
          )}
        </Svg>
      );
      break;
  }
  return <View style={{ width: s, height: s, alignItems: "center", justifyContent: "center" }}>{body}</View>;
}

export function IconButton({
  name,
  label,
  onPress,
  size = 44,
  primary,
  dim,
  disabled,
}: {
  name: IconName;
  label: string;
  onPress?: () => void;
  size?: number;
  primary?: boolean;
  dim?: boolean;
  disabled?: boolean;
}) {
  const { theme } = useApp();
  const bev = !!theme.bevel;
  const edge = !dim && (bev || !primary);
  const bg = primary ? theme.acc : dim ? "transparent" : theme.panel;
  // bevelled themes show a disabled button by its faint icon (the frame stays), not by fading it all
  const fg = bev && disabled && !primary ? theme.faint : primary ? theme.onAcc : dim ? theme.dim : theme.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: theme.radius ? size / 2 : 0,
        backgroundColor: bev && pressed && !primary && !dim ? theme.panel2 : bg,
        ...(edge ? frame(theme) : { borderWidth: 0 }),
        alignItems: "center",
        justifyContent: "center",
        opacity: bev && !dim ? (disabled && primary ? 0.5 : 1) : disabled ? 0.35 : pressed ? 0.7 : 1,
      })}
    >
      {({ pressed }) => (
        <>
          <View style={sink(theme, pressed)}>
            <Icon name={name} size={size * 0.45} color={fg} />
          </View>
          {edge && <BevelEdge theme={theme} kind={pressed ? "recessed" : "raised"} />}
        </>
      )}
    </Pressable>
  );
}

export function Chip({ label, on, onPress, onLongPress, disabled }: { label: string; on: boolean; onPress: () => void; onLongPress?: () => void; disabled?: boolean }) {
  const { theme } = useApp();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on, disabled }}
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      style={({ pressed }) => ({
        height: 32,
        paddingHorizontal: 12,
        borderRadius: theme.radius ? 16 : 0,
        ...(theme.bevel ? frame(theme) : { borderWidth: 1, borderColor: on ? theme.acc : theme.faint }),
        backgroundColor: on ? theme.chipOn : theme.bevel ? (pressed ? theme.panel2 : theme.panel) : "transparent",
        justifyContent: "center",
        opacity: disabled && !theme.bevel ? 0.35 : 1,
      })}
    >
      {({ pressed }) => (
        <>
          <Text style={[{ color: theme.bevel && disabled ? theme.faint : on ? theme.text : theme.dim, fontSize: 13 }, sink(theme, pressed || on)]}>{label}</Text>
          <BevelEdge theme={theme} kind={on || pressed ? "recessed" : "raised"} />
        </>
      )}
    </Pressable>
  );
}

export function Segmented<V extends string | number>({ options, value, onChange }: { options: { v: V; label: string }[]; value: V; onChange: (v: V) => void }) {
  const { theme } = useApp();
  if (theme.bevel)
    // MUI: a recessed well of raised buttons; the chosen one is pressed in
    return (
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 2, padding: 2, backgroundColor: theme.panel2, ...frame(theme) }}>
        {options.map((o) => {
          const on = o.v === value;
          return (
            <Pressable
              key={String(o.v)}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => onChange(o.v)}
              style={({ pressed }) => ({ minHeight: 32, paddingHorizontal: 10, justifyContent: "center", backgroundColor: on ? theme.chipOn : pressed ? theme.panel2 : theme.panel, ...frame(theme) })}
            >
              {({ pressed }) => (
                <>
                  <Text style={[{ color: on ? theme.text : theme.dim, fontSize: 12 }, sink(theme, on || pressed)]}>{o.label}</Text>
                  <BevelEdge theme={theme} kind={on || pressed ? "recessed" : "raised"} outer={theme.panel2} />
                </>
              )}
            </Pressable>
          );
        })}
        <BevelEdge theme={theme} kind="recessed" outer={theme.panel} />
      </View>
    );
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", backgroundColor: theme.patBg, borderRadius: theme.radius ? 9 : 0, padding: 2 }}>
      {options.map((o) => {
        const on = o.v === value;
        return (
          <Pressable
            key={String(o.v)}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.v)}
            style={{ minHeight: 32, paddingHorizontal: 10, justifyContent: "center", borderRadius: theme.radius ? 7 : 0, backgroundColor: on ? theme.chipOn : "transparent", borderWidth: on && theme.border ? 1 : 0, borderColor: theme.acc }}
          >
            <Text style={{ color: on ? theme.text : theme.dim, fontSize: 12 }}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Panel({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const { theme } = useApp();
  return (
    <View style={[{ backgroundColor: theme.panel, borderRadius: theme.radius ? theme.radius + 2 : 0, ...frame(theme) }, style]}>
      {children}
      <BevelEdge theme={theme} />
    </View>
  );
}

export const styles = StyleSheet.create({
  rowCenter: { flexDirection: "row", alignItems: "center" },
});

/** a sheet from the bottom with a title and buttons */
export function Sheet({ title, children, onClose }: { title?: string; children: ReactNode; onClose: () => void }) {
  const { theme, t } = useApp();
  return (
    <Modal transparent animationType="slide" visible onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.45)" }} onPress={onClose} accessibilityLabel={t("close")} />
      <View style={{ backgroundColor: theme.panel, borderTopLeftRadius: theme.radius * 1.6, borderTopRightRadius: theme.radius * 1.6, ...frame(theme), padding: 18, paddingBottom: 34, gap: 8 }}>
        {title ? (
          <Text numberOfLines={1} style={{ color: theme.text, fontSize: 17, fontWeight: "700", marginBottom: 4 }}>
            {title}
          </Text>
        ) : null}
        {children}
        <BevelEdge theme={theme} square />
      </View>
    </Modal>
  );
}

export function SheetButton({ label, onPress, danger, on }: { label: string; onPress: () => void; danger?: boolean; on?: boolean }) {
  const { theme } = useApp();
  const bev = !!theme.bevel;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 48,
        paddingHorizontal: 14,
        justifyContent: "center",
        borderRadius: theme.radius,
        backgroundColor: on ? theme.chipOn : pressed ? theme.panel2 : bev ? theme.panel : theme.patBg,
        ...(bev ? frame(theme) : null),
      })}
    >
      {({ pressed }) => (
        <>
          <Text style={[{ color: danger ? (bev ? "#A0201A" : "#FF8A80") : theme.text, fontSize: 15 }, sink(theme, pressed || !!on)]}>{label}</Text>
          <BevelEdge theme={theme} kind={pressed || on ? "recessed" : "raised"} outer={theme.panel} />
        </>
      )}
    </Pressable>
  );
}

/** asks for a name (playlists) */
export function NameInput({ title, initial, onDone, onClose }: { title: string; initial?: string; onDone: (name: string) => void; onClose: () => void }) {
  const { theme, t } = useApp();
  const [v, setV] = useState(initial ?? "");
  const ok = () => {
    if (v.trim()) onDone(v.trim());
  };
  return (
    <Sheet title={title} onClose={onClose}>
      <View style={theme.bevel ? { backgroundColor: theme.patBg, ...frame(theme) } : undefined}>
        <TextInput
          autoFocus
          value={v}
          onChangeText={setV}
          onSubmitEditing={ok}
          returnKeyType="done"
          accessibilityLabel={title}
          style={{
            minHeight: 46,
            paddingHorizontal: 12,
            borderRadius: theme.radius,
            color: theme.text,
            fontSize: 16,
            ...(theme.bevel ? { borderWidth: 0, backgroundColor: "transparent" } : { borderWidth: 1, borderColor: theme.faint, backgroundColor: theme.patBg }),
          }}
        />
        <BevelEdge theme={theme} kind="recessed" outer={theme.panel} />
      </View>
      <View style={{ flexDirection: "row", gap: 8, marginTop: 6 }}>
        <View style={{ flex: 1 }}>
          <SheetButton label={t("cancel")} onPress={onClose} />
        </View>
        <View style={{ flex: 1 }}>
          <SheetButton label={t("ok")} onPress={ok} on />
        </View>
      </View>
    </Sheet>
  );
}
