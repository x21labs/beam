"use client";

import { translator, type LanguageProps } from "@/lib/i18n";
import { useState, useSyncExternalStore } from "react";

type ShortcutPlatform = "macOS" | "Windows";

interface ShortcutRow {
  action: string;
  detail: string;
  mac: string[];
  win: string[];
}

function detectShortcutPlatform(): ShortcutPlatform {
  if (/^Win/.test(navigator.platform) || /Windows NT/.test(navigator.userAgent)) {
    return "Windows";
  }
  return "macOS";
}

const subscribe = () => () => {};
const serverPlatform = (): ShortcutPlatform => "macOS";

export function ShortcutsSection({ locale = "en", compact = false }: LanguageProps & { compact?: boolean }) {
  const t = translator(locale);
  const shortcuts: ShortcutRow[] = [
    {
      action: t("Show or hide Beam"),
      detail: t("Open the launcher on the same display as the focused window"),
      mac: ["⌥", "Space"],
      win: ["Alt", "Space"],
    },
    {
      action: t("Move between results"),
      detail: t("Step through grouped matches without leaving the input"),
      mac: ["↑", "↓"],
      win: ["↑", "↓"],
    },
    {
      action: t("Open selected result"),
      detail: t("Launch apps, open files, or run a web search"),
      mac: ["↵"],
      win: ["↵"],
    },
    {
      action: t("Preview a file"),
      detail: t("Check a PDF, image or text file before opening it"),
      mac: ["⇧", "Space"],
      win: ["Shift", "Space"],
    },
    {
      action: t("Search web or open URL"),
      detail: t("Google the query or open a typed hostname directly"),
      mac: ["⌘", "↵"],
      win: ["Ctrl", "↵"],
    },
    {
      action: t("Open searchable Actions"),
      detail: t("Filter all actions for the selected item by typing"),
      mac: ["⌘", "K"],
      win: ["Ctrl", "K"],
    },
    {
      action: t("Open in Terminal"),
      detail: t("Start your preferred terminal in the folder or file directory"),
      mac: ["⇧", "⌘", "T"],
      win: ["Ctrl", "Shift", "T"],
    },
    {
      action: t("Reveal in Finder / Explorer"),
      detail: t("Highlight the selected item in its parent folder"),
      mac: ["⇧", "⌘", "R"],
      win: ["Ctrl", "Shift", "R"],
    },
    {
      action: t("Copy full path"),
      detail: t("Copy the selected file or folder’s path to the clipboard"),
      mac: ["⇧", "⌘", "C"],
      win: ["Ctrl", "Shift", "C"],
    },
    {
      action: t("Ask Beam AI"),
      detail: t("Review your search as a draft. During the tour, Tab moves between controls."),
      mac: ["Tab"],
      win: ["Tab"],
    },
    {
      action: t("Open Quick AI"),
      detail: t("Use it in the launcher, during the tour or in a supported plugin"),
      mac: ["⌘", "J"],
      win: ["Ctrl", "J"],
    },
    {
      action: t("Go back"),
      detail: t("Leave a plugin search, command prompt or Actions when the field is empty"),
      mac: ["⌫"],
      win: ["Backspace"],
    },
    {
      action: t("Dismiss or hide"),
      detail: t("Close Actions, clear the query, or hide Beam"),
      mac: ["Esc"],
      win: ["Esc"],
    },
  ];
  const detected = useSyncExternalStore(subscribe, detectShortcutPlatform, serverPlatform);
  const [override, setOverride] = useState<ShortcutPlatform | null>(null);
  const platform = override ?? detected;

  return (
    <div className="shortcuts-layout">
      <div className="shortcuts-header">
        {!compact && <div>
          <h2 id="shortcuts-title" className="section-title">{t("Beam keyboard shortcuts")}</h2>
          <p className="mt-2 max-w-[46ch] text-muted-foreground">
            {t("Open Beam with Option+Space on macOS or Alt+Space on Windows. You can change the shortcuts in")}{" "}
            <span className="font-medium text-foreground">{t("Settings → General → Hotkeys")}</span>{t(".")}
          </p>
        </div>}
        <div className="platform-toggle" role="group" aria-label={t("Shortcut platform")}>
          {(["macOS", "Windows"] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={platform === option}
              className="platform-toggle-button"
              onClick={() => setOverride(option)}
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      <dl className="shortcuts-grid">
        {shortcuts.map((row) => {
          const keys = platform === "macOS" ? row.mac : row.win;
          return (
            <div key={row.action} className="shortcut-row">
              <dt className="shortcut-meta">
                <span className="shortcut-action">{row.action}</span>
                <span className="shortcut-detail">{row.detail}</span>
              </dt>
              <dd className="shortcut-keys">
                {keys.map((key, idx) => (
                  <kbd key={`${row.action}-${key}-${idx}`} className="kbd-key">
                    {key}
                  </kbd>
                ))}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}
