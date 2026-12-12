import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useLayoutEffect, useState } from "react";
import { commands, type LauncherShortcuts, type Preferences } from "./bindings";

export const mac = /Mac/.test(navigator.platform);
export const DEFAULT_OPACITY = 85;
export const MIN_OPACITY = 35;
export const MAX_OPACITY = 100;

export const defaultLauncherShortcuts: LauncherShortcuts = {
  search_web: mac ? "super+Enter" : "control+Enter",
  actions: mac ? "super+KeyK" : "control+KeyK",
  reveal: mac ? "shift+super+KeyR" : "control+shift+KeyR",
  copy_path: mac ? "shift+super+KeyC" : "control+shift+KeyC",
  open_in_terminal: mac ? "shift+super+KeyT" : "control+shift+KeyT",
};

export function applyUiOpacity(value: number) {
  const clamped = Math.min(MAX_OPACITY, Math.max(MIN_OPACITY, Math.round(value)));
  const panel = Math.min(100, clamped + 8);
  document.documentElement.style.setProperty("--ui-opacity", `${clamped}%`);
  document.documentElement.style.setProperty("--panel-opacity", `${panel}%`);
  return clamped;
}

export function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

export function formatShortcutParts(shortcut: string): string[] {
  const labels: Record<string, string> = {
    control: mac ? "⌃" : "Ctrl",
    alt: mac ? "⌥" : "Alt",
    shift: mac ? "⇧" : "Shift",
    super: mac ? "⌘" : "Win",
    ArrowUp: "↑",
    ArrowDown: "↓",
    ArrowLeft: "←",
    ArrowRight: "→",
    Enter: "↵",
    NumpadEnter: "↵",
    Escape: "Esc",
    Backspace: "⌫",
    Delete: "⌦",
    Tab: "⇥",
    Space: "Space",
    Comma: ",",
    Period: ".",
    Slash: "/",
    Semicolon: ";",
    Quote: "'",
    Backquote: "`",
    Minus: "-",
    Equal: "=",
    BracketLeft: "[",
    BracketRight: "]",
    Backslash: "\\",
  };
  return shortcut
    .split("+")
    .filter(Boolean)
    .map((part) => labels[part] ?? labels[part.toLowerCase()] ?? part.replace(/^(Key|Digit)(?=.$)/, ""));
}

export function formatShortcut(shortcut: string): string {
  return formatShortcutParts(shortcut).join(mac ? " " : " + ");
}

export function matchesShortcut(
  event: {
    ctrlKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    metaKey: boolean;
    code: string;
    key?: string;
  },
  shortcut?: string | null,
): boolean {
  if (!shortcut) return false;
  const parts = shortcut.split("+").filter(Boolean);
  if (parts.length === 0) return false;
  let ctrl = false;
  let alt = false;
  let shift = false;
  let meta = false;
  let code = "";
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "control" || lower === "ctrl") ctrl = true;
    else if (lower === "alt" || lower === "option") alt = true;
    else if (lower === "shift") shift = true;
    else if (lower === "super" || lower === "meta" || lower === "command" || lower === "cmd") meta = true;
    else code = part;
  }
  if (event.ctrlKey !== ctrl || event.altKey !== alt || event.shiftKey !== shift || event.metaKey !== meta) {
    return false;
  }
  if (event.code === code) return true;
  if (code === "Enter" && (event.code === "NumpadEnter" || event.key === "Enter")) return true;
  if (code === "Escape" && event.key === "Escape") return true;
  return false;
}

export function usePreferences() {
  const [settings, setSettings] = useState<Preferences>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isTauri()) return;

    let active = true;
    let eventReceived = false;
    let stop: (() => void) | undefined;
    void listen<Preferences>("beam://preferences-changed", ({ payload }) => {
      eventReceived = true;
      if (active) setSettings(payload);
    }).then(async (unsubscribe) => {
      if (!active) {
        unsubscribe();
        return;
      }
      stop = unsubscribe;
      const initial = await commands.preferences();
      if (active && !eventReceived) setSettings(initial);
    }).catch((reason: unknown) => {
      if (active) setError(errorMessage(reason));
    });
    return () => {
      active = false;
      stop?.();
    };
  }, []);

  const appearance = settings?.appearance ?? "dark";
  const opacity = settings?.opacity ?? DEFAULT_OPACITY;
  useLayoutEffect(() => {
    applyUiOpacity(opacity);
  }, [opacity]);

  useLayoutEffect(() => {
    const scheme = window.matchMedia("(prefers-color-scheme: light)");
    function apply() {
      const theme = appearance === "system" ? (scheme.matches ? "light" : "dark") : appearance;
      document.documentElement.dataset.theme = theme;
      document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", theme);
    }
    apply();
    if (appearance === "system") {
      scheme.addEventListener("change", apply);
      return () => scheme.removeEventListener("change", apply);
    }
  }, [appearance]);

  return { settings, setSettings, error };
}
