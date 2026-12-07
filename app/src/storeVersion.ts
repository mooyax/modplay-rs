// Is there a newer version of the app in the stores? The support site (GitHub Pages) keeps the
// version each store serves in version.json; it is raised only once that version is out in the
// store. An OTA update cannot bring a newer app version (only the store can), so the settings
// point to the store when it has one. The request carries nothing but the file's address.
import * as Application from "expo-application";
import { Linking, Platform } from "react-native";

export const VERSION_URL = "https://mooyax.github.io/modplay-rs/featherplay/version.json";

export const STORE_URL = {
  ios: { app: "itms-apps://apps.apple.com/app/id6843522620", web: "https://apps.apple.com/app/id6843522620" },
  android: { app: "market://details?id=com.featherplay.app", web: "https://play.google.com/store/apps/details?id=com.featherplay.app" },
};

/** a > b, comparing "1.2.10" part by part as numbers (not as text) */
export function newer(a: string, b: string): boolean {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0;
  }
  return false;
}

/** the store's version if it is newer than this app, otherwise null (also when it cannot be read) */
export async function newerInStore(): Promise<string | null> {
  const mine = Application.nativeApplicationVersion;
  if (!mine || (Platform.OS !== "ios" && Platform.OS !== "android")) return null;
  try {
    const r = await fetch(VERSION_URL, { cache: "no-store" });
    if (!r.ok) return null;
    const v = (await r.json())?.[Platform.OS];
    return typeof v === "string" && /^\d+(\.\d+)*$/.test(v) && newer(v, mine) ? v : null;
  } catch {
    return null;
  }
}

/** opens the app's page in the store (the store app, or its web page if that fails) */
export async function openStore() {
  const u = Platform.OS === "ios" ? STORE_URL.ios : STORE_URL.android;
  try {
    await Linking.openURL(u.app);
  } catch {
    await Linking.openURL(u.web);
  }
}
