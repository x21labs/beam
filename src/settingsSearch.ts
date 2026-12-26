import { label, t } from "./i18n.ts";
import type { Appearance, LauncherHotkey, SearchFilters } from "./bindings";

const terminalKeywords = ["default terminal", "open in terminal", "Apple Terminal", "Windows Terminal", "Command Prompt", "Alacritty", "Warp"];

export const rankingOptions = [
  { key: "learn_from_opens", get label() { return t("Learn from opened items"); }, get hint() { return t("Favor apps, folders and files you open often or recently in Beam."); } },
  { key: "remember_queries", get label() { return t("Remember search preferences"); }, get hint() { return t("Favor the item you usually choose for the same search."); } },
] as const;
const rankingKeywords = () => ["Search Ranking", "search results", "Clear search history", "privacy", ...rankingOptions.map(option => option.label)];

export type FilterKey = Exclude<keyof SearchFilters, "custom_extensions" | "search_all_files">;

const themes: { value: Appearance; label: string; description: string }[] = [
  { value: "dark", get label() { return t("Dark"); }, get description() { return t("White on black."); } },
  { value: "light", get label() { return t("Light"); }, get description() { return t("Black on white."); } },
  { value: "system", get label() { return t("System"); }, get description() { return t("Follow your operating system."); } },
];

export function matchesSearch(query: string, ...terms: string[]): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return terms.some((term) => term.toLowerCase().includes(q));
}

export function searchSettings(query: string, mac: boolean) {
  const matches = (...terms: string[]) => matchesSearch(query, ...terms, ...terms.map(label));
  const folderKeywords = [
    "search folders", "watched folders", "add folder", "edit folder", "remove folder", "reset to defaults",
    "reset defaults", "path", "browse", "pictures", "music", "videos", "desktop", "documents", "downloads", "applications", "automatic",
    ...(mac ? ["movies"] : ["roaming", "appdata", "add application folder", "application folders", "apps", "exe", "Start Menu"]),
  ];

  const filterOptions: { key: FilterKey; label: string; hint: string; fileExtension?: boolean }[] = [
    { key: "applications", label: t("Applications"), hint: mac ? "macOS apps" : "Start Menu apps, installed applications" },
    { key: "folders", label: t("Folders"), hint: t("Directories in scope") },
    { key: "documents", label: t("Documents"), hint: "PDF, Office, Pages, CSV", fileExtension: true },
    { key: "text", label: t("Text & Code"), hint: t("TXT, Markdown, source files"), fileExtension: true },
    { key: "images", label: t("Images"), hint: "PNG, JPG, SVG, WebP, HEIC", fileExtension: true },
    { key: "audio", label: t("Audio"), hint: t("Voice, MP3, WAV, M4A, FLAC"), fileExtension: true },
    { key: "videos", label: t("Videos"), hint: "MP4, MOV, MKV, WebM, AVI", fileExtension: true },
    { key: "archives", label: t("Archives"), hint: "ZIP, TAR, DMG, 7Z, ISO", fileExtension: true },
  ];

  const launcherHotkeyItems: { key: LauncherHotkey; title: string; keywords: string[] }[] = [
    { key: "search_web", title: t("Search the web"), keywords: ["browser", "google", "url"] },
    { key: "actions", title: t("Show Actions panel"), keywords: ["actions", "command"] },
    {
      key: "reveal",
      title: mac ? t("Reveal in Finder") : t("Reveal in File Explorer"),
      keywords: mac ? ["finder", "reveal"] : ["explorer", "reveal"],
    },
    { key: "copy_path", title: t("Copy path"), keywords: ["clipboard", "path"] },
    {
      key: "open_in_terminal",
      title: t("Open in Terminal"),
      keywords: ["terminal", "shell"],
    },
  ];

  const general = (...terms: string[]) => matches("General", ...terms);
  const hotkeys = (...terms: string[]) => general("Hotkeys", "Reset Hotkeys", "Shortcuts", ...terms);
  const showLanguage = general("Language", "语言", "中文", "English", "简体中文");
  const showOpenBeam = hotkeys("global", "open beam", "summon", "launcher shortcut");
  const visibleLauncherHotkeys = launcherHotkeyItems.filter(({ title, keywords }) =>
    hotkeys(title, ...keywords, "launcher"),
  );
  const showHotkeys = showOpenBeam || visibleLauncherHotkeys.length > 0;
  const showRanking = general(...rankingKeywords());
  const showOpenAtLogin = general("Startup", "Open at login", "launch at login", "autostart", "login", "start at login");
  const showTerminal = general("Startup", "Default terminal", ...terminalKeywords);
  const showStartup = showOpenAtLogin || showTerminal;
  const showReset = general("Reset Beam", "reset settings", "factory reset", "erase all data", "delete all data", "start over");
  const showTutorial = general("Help", "Tutorial", "first-run tour", "onboarding", "guide", "walkthrough", "show tutorial");

  const visibleThemes = themes.filter(({ label, description }) =>
    matches("Appearance", "Theme", label, description),
  );
  const showOpacity = matches("Appearance", "transparency", "translucent", "Launcher opacity", "glass");

  const scope = (...terms: string[]) => matches("Search Scope", ...terms);
  const showOverview = scope("index", "indexing", "refresh", "overview", "watched folders", "apps", "files", "status");
  const visibleFilters = filterOptions.filter(({ label, hint }) =>
    scope(label, hint, "result types", "file types", "filters"),
  );
  const showCustomExt = scope("custom file extensions", "sketch", "blend", "custom file types");
  const showAllFiles = scope("search all file types", "all files", "every extension", "noise");
  const showFolders = scope(...folderKeywords);
  const showResultTypes = visibleFilters.length > 0 || showCustomExt || showAllFiles;

  const sections = {
    hotkeys: showLanguage || showHotkeys || showRanking || showStartup || showTutorial || showReset,
    appearance: visibleThemes.length > 0 || showOpacity,
    indexing: showOverview || showResultTypes || showFolders,
    browse_plugins: matches("Plugins", "browse plugins", "catalog", "registry", "package", "install from file",
      "install plugin", "marketplace", "add plugin", "check for updates", "update all"),
    widgets: matches("Widgets", "desktop widgets", "always on top", "pin", "hide all", "show all", "reset position", "widget size"),
    about: matches("About", "about beam", "version", "check for updates", "github", "x21labs", "cyborgoat", "credits"),
  };

  return {
    sections, showLanguage, launcherHotkeyItems, showOpenBeam, visibleLauncherHotkeys, showHotkeys, showRanking,
    showOpenAtLogin, showTerminal, showStartup, showTutorial, showReset, visibleThemes, showOpacity,
    indexing: { showOverview, visibleFilters, showCustomExt, showAllFiles, showFolders, showResultTypes },
  };
}
