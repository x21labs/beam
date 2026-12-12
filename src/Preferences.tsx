import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import {
  Check, Folder, FolderOpen, FolderPlus, Monitor, Plus, RefreshCw, RotateCcw, Search, Settings2, X,
} from "lucide-react";
import { Fragment, useEffect, useEffectEvent, useMemo, useRef, useState, type FormEvent } from "react";
import {
  commands,
  type Appearance,
  type IndexStatus,
  type LauncherHotkey,
  type Preferences,
  type PreferencesSection,
  type SearchFilters,
  type TerminalId,
  type TerminalOption,
} from "./bindings";
import {
  applyUiOpacity,
  defaultLauncherShortcuts,
  DEFAULT_OPACITY,
  errorMessage,
  formatShortcut,
  formatShortcutParts,
  mac,
  MAX_OPACITY,
  MIN_OPACITY,
} from "./preferences-client";
import { initialIndexStatus } from "./search-client";
import { ShortcutKeys } from "./ShortcutKeys";

const terminalKeywords = ["default terminal", "open in terminal", "Apple Terminal", "Windows Terminal", "Command Prompt", "Alacritty", "Warp"];

const sections = [
  {
    value: "hotkeys" as const,
    label: "General",
    icon: Settings2,
    keywords: ["general", "hotkeys", "shortcut", "shortcuts", "open beam", "tutorial", "launcher", "updates", "check for updates", ...terminalKeywords],
  },
  {
    value: "appearance" as const,
    label: "Appearance",
    icon: Monitor,
    keywords: ["appearance", "theme", "dark", "light", "system", "opacity", "transparency", "translucent"],
  },
  {
    value: "indexing" as const,
    label: "Search Scope",
    icon: FolderOpen,
    keywords: [
      "search scope", "index", "indexing", "folders", "watched", "file types", "extensions", "filters", "refresh",
    ],
  },
];

type FilterKey = Exclude<keyof SearchFilters, "custom_extensions" | "search_all_files">;

const filterOptions: { key: FilterKey; label: string; hint: string; fileExtension?: boolean }[] = [
  { key: "applications", label: "Applications", hint: mac ? "macOS apps" : "Start Menu apps" },
  { key: "folders", label: "Folders", hint: "Directories in scope" },
  { key: "documents", label: "Documents", hint: "PDF, Office, Pages, CSV", fileExtension: true },
  { key: "text", label: "Text & Code", hint: "TXT, Markdown, source files", fileExtension: true },
  { key: "images", label: "Images", hint: "PNG, JPG, SVG, WebP, HEIC", fileExtension: true },
  { key: "audio", label: "Audio", hint: "Voice, MP3, WAV, M4A, FLAC", fileExtension: true },
  { key: "videos", label: "Videos", hint: "MP4, MOV, MKV, WebM, AVI", fileExtension: true },
  { key: "archives", label: "Archives", hint: "ZIP, TAR, DMG, 7Z, ISO", fileExtension: true },
];

const themes: { value: Appearance; label: string; description: string }[] = [
  { value: "dark", label: "Dark", description: "Beam’s neutral charcoal theme." },
  { value: "light", label: "Light", description: "Clean light surfaces with subtle contrast." },
  { value: "system", label: "System", description: "Follow your operating system." },
];

type RecordingTarget = "global" | LauncherHotkey;

const launcherHotkeyItems: { key: LauncherHotkey; title: string; subtitle: string }[] = [
  { key: "search_web", title: "Search the web", subtitle: "Open query or URL in default browser" },
  { key: "actions", title: "Show Actions panel", subtitle: "Toggle actions for the selected result" },
  {
    key: "reveal",
    title: mac ? "Reveal in Finder" : "Reveal in File Explorer",
    subtitle: mac ? "Show selected item in Finder" : "Show selected item in File Explorer",
  },
  { key: "copy_path", title: "Copy path", subtitle: "Copy selected item’s full path" },
  { key: "open_in_terminal", title: "Open in Terminal", subtitle: "Open selected folder or file location in your default terminal" },
];

const modifierKeys = new Set(["Alt", "AltGraph", "Control", "Meta", "Shift"]);
const browserReservedKeys = new Set(["Unidentified", "Process"]);

function matchesSearch(query: string, ...terms: string[]): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return terms.some((term) => term.toLowerCase().includes(q));
}

function sectionMatches(query: string, section: (typeof sections)[number]): boolean {
  return matchesSearch(query, section.label, ...section.keywords);
}

/** Row/group visible when idle, when the section label matches, or when any row term matches. */
function settingVisible(query: string, sectionLabel: string, ...terms: string[]): boolean {
  return matchesSearch(query, sectionLabel, ...terms);
}

function modifiersFromEvent(event: KeyboardEvent): string[] {
  const active: string[] = [];
  if (event.ctrlKey) active.push(mac ? "⌃" : "Ctrl");
  if (event.altKey) active.push(mac ? "⌥" : "Alt");
  if (event.shiftKey) active.push(mac ? "⇧" : "Shift");
  if (event.metaKey) active.push(mac ? "⌘" : "Win");
  return active;
}

function shortcutFromEvent(event: KeyboardEvent): string | undefined {
  if (modifierKeys.has(event.key) || browserReservedKeys.has(event.key) || !event.code) return;
  if (!event.ctrlKey && !event.altKey && !event.metaKey) return;
  return [
    event.ctrlKey && "control",
    event.altKey && "alt",
    event.shiftKey && "shift",
    event.metaKey && "super",
    event.code,
  ].filter(Boolean).join("+");
}

interface PreferencesProps {
  settings: Preferences;
  onChange: (settings: Preferences) => void;
}

interface RecordingSession {
  id: number;
  target: RecordingTarget;
  armed: ReturnType<typeof commands.setShortcutRecording>;
}

export function PreferencesPanel({ settings, onChange }: PreferencesProps) {
  const [section, setSection] = useState(settings.section);
  const [navQuery, setNavQuery] = useState("");
  const [recordingTarget, setRecordingTarget] = useState<RecordingTarget | null>(null);
  const [heldModifiers, setHeldModifiers] = useState<string[]>([]);
  const [recordHint, setRecordHint] = useState("");
  const [toast, setToast] = useState<{ label: string; keys?: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checkingForUpdates, setCheckingForUpdates] = useState(false);
  const [updateError, setUpdateError] = useState("");
  const [terminals, setTerminals] = useState<TerminalOption[] | null>(null);
  const [terminalDiscoveryError, setTerminalDiscoveryError] = useState("");
  const [opacityDraft, setOpacityDraft] = useState<number | null>(null);
  const recordingSession = useRef<RecordingSession>(null);
  const nextSessionId = useRef(0);
  const toastTimer = useRef<number | undefined>(undefined);
  const opacityQueue = useRef<{ pending: number | null; saving: boolean }>({ pending: null, saving: false });
  const searchRef = useRef<HTMLInputElement>(null);

  const recording = recordingTarget !== null;
  const shownOpacity = opacityDraft ?? settings.opacity;

  const visibleSections = useMemo(
    () => sections.filter((entry) => sectionMatches(navQuery, entry)),
    [navQuery],
  );

  useEffect(() => {
    if (visibleSections.length === 1 && visibleSections[0].value !== section) {
      setSection(visibleSections[0].value);
      setError("");
    }
  }, [visibleSections, section]);

  function updateOpacity(next: number, notifyLabel?: string) {
    const clamped = applyUiOpacity(next);
    setOpacityDraft(clamped);
    setError("");
    opacityQueue.current.pending = clamped;
    if (opacityQueue.current.saving) return;

    opacityQueue.current.saving = true;
    void (async () => {
      try {
        while (opacityQueue.current.pending !== null) {
          const target = opacityQueue.current.pending;
          opacityQueue.current.pending = null;
          const updated = await commands.setOpacity(target);
          if (opacityQueue.current.pending === null) {
            onChange(updated);
            setOpacityDraft(null);
            if (notifyLabel) showToast(notifyLabel);
          }
        }
      } catch (reason) {
        setOpacityDraft(null);
        setError(errorMessage(reason));
      } finally {
        opacityQueue.current.saving = false;
      }
    })();
  }

  function showToast(label: string, keys?: string[]) {
    setToast({ label, keys });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2400);
  }

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  async function run(action: () => Promise<Preferences>, onSuccess?: (updated: Preferences) => void) {
    setBusy(true);
    setError("");
    try {
      const updated = await action();
      onChange(updated);
      onSuccess?.(updated);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function checkForUpdates() {
    setCheckingForUpdates(true);
    setUpdateError("");
    try {
      await commands.checkForUpdates();
    } catch {
      setUpdateError("Couldn’t check for updates. Try again in a moment.");
    } finally {
      setCheckingForUpdates(false);
    }
  }

  async function finishRecording(shortcut?: string) {
    const session = recordingSession.current;
    if (!session) return;
    recordingSession.current = null;
    setRecordingTarget(null);
    setHeldModifiers([]);
    setRecordHint("");
    setBusy(true);
    setError("");
    try {
      await session.armed;
      if (shortcut) {
        if (session.target === "global") {
          const updated = await commands.setLauncherShortcut(shortcut);
          onChange(updated);
          const shown = updated.active_shortcut ?? shortcut;
          showToast("Shortcut updated", formatShortcutParts(shown));
        } else {
          const action = session.target;
          const updated = await commands.setLauncherActionShortcut(action, shortcut);
          onChange(updated);
          const shown = updated.launcher_shortcuts[action];
          const item = launcherHotkeyItems.find((entry) => entry.key === action);
          showToast(`${item?.title ?? "Shortcut"} updated`, shown ? formatShortcutParts(shown) : undefined);
        }
      }
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      try {
        await commands.setShortcutRecording(null);
      } catch (reason) {
        setError(errorMessage(reason));
      }
      setBusy(false);
    }
  }

  async function startRecording(target: RecordingTarget) {
    if (busy || recording) return;
    setBusy(true);
    setError("");
    setRecordHint("");
    setHeldModifiers([]);
    const id = (nextSessionId.current % 0xffffffff) + 1;
    nextSessionId.current = id;
    const session = { id, target, armed: commands.setShortcutRecording(id) };
    recordingSession.current = session;
    try {
      await session.armed;
      if (recordingSession.current === session) {
        setRecordingTarget(target);
        setBusy(false);
      }
    } catch (reason) {
      if (recordingSession.current === session) {
        recordingSession.current = null;
        setBusy(false);
        setError(errorMessage(reason));
      }
    }
  }

  function selectSection(next: PreferencesSection) {
    void finishRecording();
    setError("");
    setSection(next);
  }

  const recordKey = useEffectEvent((event: KeyboardEvent) => {
    if (!recording || !recordingSession.current || event.isComposing) return;
    if (event.key === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();

    if (event.key === "Escape") {
      void finishRecording();
      return;
    }

    setHeldModifiers(modifiersFromEvent(event));

    if (event.repeat) return;
    const shortcut = shortcutFromEvent(event);
    if (!shortcut) {
      if (!modifierKeys.has(event.key)) {
        setRecordHint(
          mac
            ? "Include a modifier key such as ⌘, ⌥, or ⌃."
            : "Include a modifier key such as Ctrl, Alt, or Win.",
        );
      } else {
        setRecordHint("");
      }
      return;
    }

    void finishRecording(shortcut);
  });

  const releaseKey = useEffectEvent((event: KeyboardEvent) => {
    if (!recording || !recordingSession.current) return;
    setHeldModifiers(modifiersFromEvent(event));
  });

  const recordNativeShortcut = useEffectEvent(({ session, shortcut }: { session: number; shortcut: string }) => {
    if (recordingSession.current?.id === session) void finishRecording(shortcut);
  });

  const recordNativeModifiers = useEffectEvent(({ session, modifiers }: { session: number; modifiers: string[] }) => {
    if (recordingSession.current?.id === session) {
      setHeldModifiers(modifiers);
      if (modifiers.length > 0) setRecordHint("");
    }
  });

  const recordNativeCancelled = useEffectEvent(({ session }: { session: number }) => {
    if (recordingSession.current?.id === session) void finishRecording();
  });

  const recordNativeHint = useEffectEvent(({ session, message }: { session: number; message: string }) => {
    if (recordingSession.current?.id === session) setRecordHint(message);
  });

  const cancelRecording = useEffectEvent(() => void finishRecording());
  const openPreferencesSection = useEffectEvent(selectSection);

  useEffect(() => {
    let active = true;
    const nativeWindow = getCurrentWebviewWindow();
    const openSection = listen<PreferencesSection>("beam://preferences-section", ({ payload }) => {
      if (active) openPreferencesSection(payload);
    });
    const recorded = nativeWindow.listen<{ session: number; shortcut: string }>("beam://shortcut-recorded", ({ payload }) => {
      if (active) recordNativeShortcut(payload);
    });
    const modifiers = nativeWindow.listen<{ session: number; modifiers: string[] }>("beam://shortcut-modifiers", ({ payload }) => {
      if (active) recordNativeModifiers(payload);
    });
    const cancelled = nativeWindow.listen<{ session: number }>("beam://shortcut-recording-cancelled", ({ payload }) => {
      if (active) recordNativeCancelled(payload);
    });
    const hint = nativeWindow.listen<{ session: number; message: string }>("beam://shortcut-recording-hint", ({ payload }) => {
      if (active) recordNativeHint(payload);
    });
    const keydown = (event: KeyboardEvent) => recordKey(event);
    const keyup = (event: KeyboardEvent) => releaseKey(event);
    const blur = () => cancelRecording();
    window.addEventListener("keydown", keydown, true);
    window.addEventListener("keyup", keyup, true);
    window.addEventListener("blur", blur);
    return () => {
      active = false;
      window.removeEventListener("keydown", keydown, true);
      window.removeEventListener("keyup", keyup, true);
      window.removeEventListener("blur", blur);
      void openSection.then((stop) => stop()).catch(() => {});
      void recorded.then((stop) => stop()).catch(() => {});
      void modifiers.then((stop) => stop()).catch(() => {});
      void cancelled.then((stop) => stop()).catch(() => {});
      void hint.then((stop) => stop()).catch(() => {});
    };
  }, []);

  const unavailableShortcut = settings.active_shortcut !== settings.configured_shortcut
    ? settings.configured_shortcut
    : null;
  const hasCustomShortcuts = settings.configured_shortcut !== null
    || launcherHotkeyItems.some(
      ({ key }) => settings.launcher_shortcuts[key]?.toLowerCase() !== defaultLauncherShortcuts[key]?.toLowerCase(),
    );

  const showGlobal = settingVisible(
    navQuery,
    "General",
    "global", "open beam", "summon", "hotkey", "hotkeys", "shortcut", "shortcuts", "launcher shortcut",
  );
  const visibleLauncherHotkeys = launcherHotkeyItems.filter(({ title, subtitle }) =>
    settingVisible(navQuery, "General", title, subtitle, "launcher", "hotkey", "hotkeys", "shortcut", "shortcuts"),
  );
  const showTutorial = settingVisible(
    navQuery,
    "General",
    "tutorial", "first-run", "guide", "walkthrough", "show tutorial",
  );
  const showUpdates = settingVisible(navQuery, "General", "updates", "check for updates");
  const showTerminal = settingVisible(navQuery, "General", ...terminalKeywords);
  const visibleThemes = themes.filter(({ label, description }) =>
    settingVisible(navQuery, "Appearance", label, description, "theme"),
  );
  const showOpacity = settingVisible(
    navQuery,
    "Appearance",
    "opacity", "transparency", "translucent", "launcher opacity", "glass",
  );
  const sectionVisible = visibleSections.some((entry) => entry.value === section);
  const generalHasRows = showGlobal || visibleLauncherHotkeys.length > 0 || showTutorial || showUpdates || showTerminal;
  const appearanceHasRows = visibleThemes.length > 0 || showOpacity;
  const terminalVisible = sectionVisible && section === "hotkeys" && showTerminal;
  const selectedTerminal = terminals?.find((terminal) => terminal.id === settings.preferred_terminal);

  useEffect(() => {
    if (!terminalVisible) return;
    let request = 0;
    function refreshTerminals() {
      const current = ++request;
      void commands.terminalOptions().then((options) => {
        if (current !== request) return;
        setTerminals(options);
        setTerminalDiscoveryError("");
      }).catch(() => {
        if (current !== request) return;
        setTerminalDiscoveryError("Couldn’t detect installed terminals. Reopen Settings to try again.");
      });
    }
    refreshTerminals();
    window.addEventListener("focus", refreshTerminals);
    return () => {
      ++request;
      window.removeEventListener("focus", refreshTerminals);
    };
  }, [terminalVisible, settings.preferred_terminal]);

  return (
    <main className="preferences">
      <nav className="preferences-nav" aria-label="Settings">
        <label className="preferences-search">
          <Search size={14} aria-hidden="true" />
          <input
            ref={searchRef}
            type="search"
            value={navQuery}
            placeholder="Search settings…"
            aria-label="Search settings"
            onChange={(event) => setNavQuery(event.target.value)}
          />
          {navQuery && (
            <button
              type="button"
              className="preferences-search-clear"
              aria-label="Clear search"
              onClick={() => {
                setNavQuery("");
                searchRef.current?.focus();
              }}
            >
              <X size={12} aria-hidden="true" />
            </button>
          )}
        </label>
        <div className="preferences-nav-items">
          {visibleSections.map(({ value, label, icon: Icon }) => (
            <button key={value} type="button" onClick={() => selectSection(value)}
              aria-current={section === value ? "page" : undefined}>
              <Icon size={15} aria-hidden="true" /> {label}
            </button>
          ))}
          {visibleSections.length === 0 && (
            <p className="preferences-nav-empty">No matching settings</p>
          )}
        </div>
      </nav>

      <div className="preferences-content">
        {!sectionVisible && (
          <div className="preferences-empty">
            <Search size={18} aria-hidden="true" />
            <p>No settings match “{navQuery.trim()}”.</p>
          </div>
        )}

        {sectionVisible && section === "hotkeys" && (
          generalHasRows ? (
            <>
              <header className="preferences-header preferences-header-row">
                <div>
                  <h1>General</h1>
                  <p className="preferences-description">Configure how you summon and navigate Beam.</p>
                </div>
                <button
                  type="button"
                  className="toolbar-button"
                  disabled={busy || recording || !hasCustomShortcuts}
                  title="Reset all hotkeys to defaults"
                  onClick={() =>
                    void run(
                      () => commands.resetAllShortcuts(),
                      () => showToast("Reset all hotkeys to defaults"),
                    )
                  }
                >
                  <RotateCcw size={13} aria-hidden="true" />
                  Reset defaults
                </button>
              </header>

              {showGlobal && (
                <>
                  <h2 className="preferences-section-label preferences-section-label-first">Global</h2>
                  <div className={"preference-card hotkey-card" + (recordingTarget === "global" ? " is-recording" : "")}>
                    <div className="hotkey-row">
                      <div className="hotkey-row-meta">
                        <span className="hotkey-row-title">Open Beam</span>
                        <span className="hotkey-row-subtitle">Summon from anywhere</span>
                      </div>
                      <div className="hotkey-controls">
                        <button
                          type="button"
                          className={"hotkey-input" + (recordingTarget === "global" ? " is-recording" : "")}
                          disabled={busy}
                          title="Click to record a new shortcut"
                          aria-label={
                            settings.active_shortcut
                              ? `Open Beam shortcut ${formatShortcut(settings.active_shortcut)}. Click to record a new shortcut.`
                              : "No Open Beam shortcut set. Click to record a shortcut."
                          }
                          onClick={() => void startRecording("global")}
                        >
                          {recordingTarget === "global" ? (
                            <span className="hotkey-input-recording">
                              <span className="record-dot" aria-hidden="true" />
                              Recording…
                            </span>
                          ) : settings.active_shortcut ? (
                            <ShortcutKeys keys={formatShortcutParts(settings.active_shortcut)} />
                          ) : (
                            <span className="hotkey-input-placeholder">Record…</span>
                          )}
                        </button>
                      </div>
                    </div>
                    {unavailableShortcut && (
                      <p className="preference-feedback" role="status">
                        {formatShortcut(unavailableShortcut)} is unavailable. {settings.active_shortcut ? `Using ${formatShortcut(settings.active_shortcut)} for now.` : "No launcher shortcut is active."}
                      </p>
                    )}
                    {!settings.active_shortcut && !unavailableShortcut && (
                      <p className="preference-feedback" role="status">No launcher shortcut is active.</p>
                    )}
                  </div>
                </>
              )}
              {error && <p className="preferences-error" role="alert">{error}</p>}

              {visibleLauncherHotkeys.length > 0 && (
                <>
                  <h2 className="preferences-section-label">In the launcher</h2>
                  <div className={"preference-card hotkey-card" + (recording && recordingTarget !== "global" ? " is-recording" : "")}>
                    {visibleLauncherHotkeys.map(({ key, title, subtitle }) => {
                      const activeValue = settings.launcher_shortcuts[key];
                      const isRowRecording = recordingTarget === key;
                      return (
                        <div key={key} className="hotkey-row">
                          <div className="hotkey-row-meta">
                            <span className="hotkey-row-title">{title}</span>
                            <span className="hotkey-row-subtitle">{subtitle}</span>
                          </div>
                          <div className="hotkey-controls">
                            <button
                              type="button"
                              className={"hotkey-input" + (isRowRecording ? " is-recording" : "")}
                              disabled={busy}
                              title="Click to record a new shortcut"
                              aria-label={activeValue
                                ? `${title} shortcut ${formatShortcut(activeValue)}. Click to record a new shortcut.`
                                : `No ${title} shortcut set. Click to record a shortcut.`}
                              onClick={() => void startRecording(key)}
                            >
                              {isRowRecording ? (
                                <span className="hotkey-input-recording">
                                  <span className="record-dot" aria-hidden="true" />
                                  Recording…
                                </span>
                              ) : activeValue ? (
                                <ShortcutKeys keys={formatShortcutParts(activeValue)} />
                              ) : (
                                <span className="hotkey-input-placeholder">Record…</span>
                              )}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {showTerminal && (
                <>
                  <h2 className="preferences-section-label">Terminal</h2>
                  <div className="preference-card">
                    <label className="hotkey-row">
                      <span className="hotkey-row-meta">
                        <span className="hotkey-row-title">Default terminal</span>
                        <span className="hotkey-row-subtitle">Used by Open in Terminal</span>
                      </span>
                      <select
                        className="terminal-select"
                        value={settings.preferred_terminal}
                        disabled={busy || recording || (!terminals && !terminalDiscoveryError)}
                        onChange={(event) => {
                          const terminal = event.target.value as TerminalId;
                          void run(() => commands.setPreferredTerminal(terminal));
                        }}
                      >
                        {!terminals && <option value="automatic">Automatic</option>}
                        {!selectedTerminal && settings.preferred_terminal !== "automatic" && (
                          <option value={settings.preferred_terminal} disabled>
                            {terminalDiscoveryError ? "Saved terminal" : "Detecting terminals…"}
                          </option>
                        )}
                        {terminals?.map(({ id, label, available }) => (
                          <option key={id} value={id} disabled={!available}>
                            {available ? label : `${label} (Unavailable)`}
                          </option>
                        ))}
                      </select>
                    </label>
                    {terminalDiscoveryError && <p className="preference-feedback" role="alert">{terminalDiscoveryError}</p>}
                  </div>
                </>
              )}

              {showTutorial && (
                <>
                  <h2 className="preferences-section-label">Tutorial</h2>
                  <div className="preference-card tutorial-replay-card">
                    <div className="hotkey-row">
                      <div className="hotkey-row-meta">
                        <span className="hotkey-row-title">First-run guide</span>
                        <span className="hotkey-row-subtitle">Replay the short walkthrough in the launcher</span>
                      </div>
                      <button
                        type="button"
                        className="toolbar-button"
                        disabled={busy || recording}
                        onClick={() =>
                          void run(
                            () => commands.restartTutorial(),
                            () => showToast("Opened tutorial"),
                          )
                        }
                      >
                        Show tutorial
                      </button>
                    </div>
                  </div>
                </>
              )}

              {showUpdates && (
                <>
                  <h2 className="preferences-section-label">Updates</h2>
                  <div className="preference-card">
                    <div className="hotkey-row">
                      <span className="hotkey-row-title">Beam releases</span>
                      <button
                        type="button"
                        className="toolbar-button"
                        disabled={checkingForUpdates || recording}
                        onClick={() => void checkForUpdates()}
                      >
                        {checkingForUpdates ? "Checking for Updates…" : "Check for Updates…"}
                      </button>
                    </div>
                    {updateError && <p className="preference-feedback" role="alert">{updateError}</p>}
                  </div>
                </>
              )}
            </>
          ) : (
            <div className="preferences-empty">
              <Search size={18} aria-hidden="true" />
              <p>No settings match “{navQuery.trim()}” in General.</p>
            </div>
          )
        )}

        {sectionVisible && section === "appearance" && (
          appearanceHasRows ? (
            <>
              <header className="preferences-header">
                <h1>Appearance</h1>
                <p className="preferences-description">Choose how Beam adapts to your workspace.</p>
              </header>

              {visibleThemes.length > 0 && (
                <fieldset className="theme-fieldset" disabled={busy}>
                  <legend className="preferences-section-label">Theme</legend>
                  <div className="theme-grid">
                    {visibleThemes.map(({ value, label, description }) => {
                      const selected = settings.appearance === value;
                      return (
                        <label key={value} className={"theme-card" + (selected ? " is-selected" : "")}>
                          <input className="sr-only" type="radio" name="appearance" value={value} checked={selected}
                            onChange={() => void run(() => commands.setAppearance(value))} />
                          <span className={"theme-preview theme-preview-" + value} aria-hidden="true">
                            <span className="theme-preview-bar">
                              <span className="theme-preview-dot" />
                              <span className="theme-preview-line" />
                            </span>
                          </span>
                          <span className="theme-card-meta">
                            <span className="theme-card-title">
                              <strong>{label}</strong>
                              {selected && <Check size={14} className="theme-check" aria-hidden="true" />}
                            </span>
                            <small>{description}</small>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              )}

              {showOpacity && (
                <>
                  <h2 className="preferences-section-label">Transparency</h2>
                  <div className="preference-card opacity-card">
                    <div className="opacity-header">
                      <div className="hotkey-row-meta">
                        <label htmlFor="beam-ui-opacity" className="hotkey-row-title">Launcher opacity</label>
                        <span className="hotkey-row-subtitle">Adjust background translucency for the search bar and Actions menu</span>
                      </div>
                      <div className="opacity-controls">
                        <output htmlFor="beam-ui-opacity" className="opacity-value">{shownOpacity}%</output>
                        <button
                          type="button"
                          className="hotkey-reset-button"
                          title="Reset to default opacity (85%)"
                          aria-label="Reset to default opacity"
                          disabled={busy || shownOpacity === DEFAULT_OPACITY}
                          onClick={() => updateOpacity(DEFAULT_OPACITY, `Reset opacity to ${DEFAULT_OPACITY}%`)}
                        >
                          <RotateCcw size={13} aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    <div className="opacity-preview" aria-hidden="true">
                      <div className="opacity-preview-shell">
                        <span className="theme-preview-dot" />
                        <span className="opacity-preview-text">Search apps, files, and folders…</span>
                        <span className="opacity-preview-badge">{shownOpacity}%</span>
                      </div>
                    </div>

                    <div className="opacity-slider-wrap">
                      <input
                        id="beam-ui-opacity"
                        type="range"
                        className="opacity-slider"
                        min={MIN_OPACITY}
                        max={MAX_OPACITY}
                        step={1}
                        value={shownOpacity}
                        disabled={busy}
                        onChange={(event) => updateOpacity(Number(event.target.value))}
                      />
                      <div className="opacity-scale" aria-hidden="true">
                        <span>Translucent ({MIN_OPACITY}%)</span>
                        <span>Default ({DEFAULT_OPACITY}%)</span>
                        <span>Solid ({MAX_OPACITY}%)</span>
                      </div>
                    </div>
                  </div>
                </>
              )}
              {error && <p className="preferences-error" role="alert">{error}</p>}
            </>
          ) : (
            <div className="preferences-empty">
              <Search size={18} aria-hidden="true" />
              <p>No settings match “{navQuery.trim()}” in Appearance.</p>
            </div>
          )
        )}

        {sectionVisible && section === "indexing" && <IndexingPreferences query={navQuery} />}
      </div>

      {recording && (
        <div
          className="record-dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) void finishRecording();
          }}
        >
          <div
            className="record-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="record-dialog-title"
            aria-describedby="record-dialog-desc"
          >
            <div className="record-dialog-header">
              <span className="record-pill">
                <span className="record-dot" aria-hidden="true" />
                Recording
              </span>
              <span className="record-dialog-target">
                {recordingTarget === "global"
                  ? "Open Beam"
                  : launcherHotkeyItems.find((item) => item.key === recordingTarget)?.title ?? "Shortcut"}
              </span>
            </div>
            <h2 id="record-dialog-title">Press your new shortcut</h2>
            <p id="record-dialog-desc">
              {mac
                ? "Hold a modifier like ⌘, ⌥, or ⌃ together with a key."
                : "Hold a modifier like Ctrl, Alt, or Win together with a key."}
            </p>
            <div className="record-dialog-stage" aria-live="polite">
              {heldModifiers.length > 0 ? (
                <span className="kbd-group kbd-group-lg">
                  {heldModifiers.map((mod, idx) => (
                    <Fragment key={`${mod}-${idx}`}>
                      {!mac && idx > 0 && <span className="kbd-sep" aria-hidden="true">+</span>}
                      <kbd className="kbd kbd-lg kbd-active">{mod}</kbd>
                    </Fragment>
                  ))}
                  {!mac && <span className="kbd-sep" aria-hidden="true">+</span>}
                  <kbd className="kbd kbd-lg kbd-pending">Key</kbd>
                </span>
              ) : (
                <span className="record-dialog-waiting">Waiting for keystroke…</span>
              )}
            </div>
            {recordHint && <p className="record-dialog-hint" role="alert">{recordHint}</p>}
            <div className="record-dialog-footer">
              <span className="record-dialog-esc">
                Press <kbd className="kbd kbd-sm">Esc</kbd> to cancel
              </span>
              <button type="button" className="toolbar-button" onClick={() => void finishRecording()}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="preferences-toast" role="status" aria-live="polite">
          <Check size={14} className="preferences-toast-icon" aria-hidden="true" />
          <span>{toast.label}</span>
          {toast.keys && <ShortcutKeys keys={toast.keys} />}
        </div>
      )}
    </main>
  );
}

function splitFolderPath(path: string): { name: string; parent: string } {
  const trimmed = path.replace(/[\\/]+$/, "");
  const separator = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (separator < 0) return { name: trimmed || path, parent: "" };
  const name = trimmed.slice(separator + 1) || path;
  const parent = trimmed.slice(0, separator) || "/";
  return { name, parent };
}

function IndexingPreferences({ query }: { query: string }) {
  const [index, setIndex] = useState(initialIndexStatus);
  const [extensionDraft, setExtensionDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let version = 0;
    const update = () => {
      const request = ++version;
      void commands.indexStatus().then((status) => {
        if (active && request === version) setIndex(status);
      }).catch((reason: unknown) => {
        if (active) setError(errorMessage(reason));
      });
    };
    const subscription = listen("launcher://index-updated", update);
    void subscription.then(() => { if (active) update(); }).catch((reason: unknown) => {
      if (active) setError(errorMessage(reason));
    });
    return () => {
      active = false;
      void subscription.then((stop) => stop()).catch(() => {});
    };
  }, []);

  async function updateIndex(operation: () => Promise<IndexStatus | null | void>) {
    setBusy(true);
    setError("");
    try {
      const status = await operation();
      setIndex(status ?? await commands.indexStatus());
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  function saveFilters(next: SearchFilters) {
    return updateIndex(() => commands.setSearchFilters(next));
  }

  function toggleFilter(key: FilterKey | "search_all_files", checked: boolean) {
    void saveFilters({ ...index.filters, [key]: checked });
  }

  function addCustomExtensions(event: FormEvent) {
    event.preventDefault();
    const raw = extensionDraft.trim();
    if (!raw || busy) return;
    setExtensionDraft("");
    void saveFilters({
      ...index.filters,
      custom_extensions: [...index.filters.custom_extensions, raw],
    });
  }

  function removeCustomExtension(extension: string) {
    void saveFilters({
      ...index.filters,
      custom_extensions: index.filters.custom_extensions.filter((item) => item !== extension),
    });
  }

  const statusTone = (error || index.error) ? "error" : index.indexing ? "indexing" : "ready";
  const statusLabel = statusTone === "error" ? "Attention needed"
    : statusTone === "indexing" ? "Indexing…"
    : "Index ready";
  const allFiles = index.filters.search_all_files;
  const scope = "Search Scope";

  const showOverview = settingVisible(
    query,
    scope,
    "index", "indexing", "refresh", "overview", "watched folders", "apps", "files", "status",
  );
  const visibleFilters = filterOptions.filter(({ label, hint }) =>
    settingVisible(query, scope, label, hint, "result types", "file types", "filters"),
  );
  const showCustomExt = settingVisible(
    query,
    scope,
    "custom", "extensions", "file types", "sketch", "blend", "custom file types",
  );
  const showAllFiles = settingVisible(
    query,
    scope,
    "search all file types", "all files", "every extension", "noise",
  );
  const showFolders = settingVisible(
    query,
    scope,
    "watched folders", "folders", "add folder", "reset defaults",
  );
  const showResultTypes = visibleFilters.length > 0 || showCustomExt || showAllFiles;
  const hasRows = showOverview || showResultTypes || showFolders;

  if (!hasRows) {
    return (
      <div className="preferences-empty">
        <Search size={18} aria-hidden="true" />
        <p>No settings match “{query.trim()}” in Search Scope.</p>
      </div>
    );
  }

  return (
    <>
      <header className="preferences-header">
        <h1>Search Scope</h1>
        <p className="preferences-description">Choose which file types and folders Beam includes in search results.</p>
      </header>

      {showOverview && (
        <div className="preference-card index-overview">
          <div className="index-overview-top">
            <span className={"status-pill status-" + statusTone} role="status">
              <span className="status-dot" aria-hidden="true" />
              {statusLabel}
            </span>
            <div className="index-overview-actions">
              <button className="toolbar-button" disabled={busy || index.indexing} onClick={() => void updateIndex(commands.refreshIndex)}>
                <RefreshCw size={13} className={index.indexing ? "spin" : undefined} aria-hidden="true" />
                {index.indexing ? "Indexing…" : "Refresh"}
              </button>
            </div>
          </div>

          <dl className="index-stats">
            <div>
              <dd>{index.roots.length.toLocaleString()}</dd>
              <dt>{index.roots.length === 1 ? "Watched folder" : "Watched folders"}</dt>
            </div>
            <div>
              <dd>{index.app_count.toLocaleString()}</dd>
              <dt>{index.app_count === 1 ? "App" : "Apps"}</dt>
            </div>
            <div>
              <dd>{index.file_count.toLocaleString()}</dd>
              <dt>Files &amp; folders</dt>
            </div>
          </dl>
        </div>
      )}

      {(error || index.error) && <p className="preferences-error" role="alert">{error || index.error}</p>}

      {showResultTypes && (
        <>
          <h2 className="preferences-section-label">Result types</h2>
          <div className="preference-card filters-card">
            {visibleFilters.length > 0 && (
              <div className="filter-grid">
                {visibleFilters.map(({ key, label, hint, fileExtension }) => {
                  const dimmed = Boolean(fileExtension && allFiles);
                  const checked = dimmed ? true : index.filters[key];
                  return (
                    <label key={key} className={"filter-option" + (dimmed ? " is-dimmed" : "")}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={busy || dimmed}
                        onChange={(event) => toggleFilter(key, event.target.checked)}
                      />
                      <span>
                        <strong>{label}</strong>
                        <small>{hint}</small>
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            {showCustomExt && (
              <div className={"custom-ext-section" + (allFiles ? " is-dimmed" : "") + (visibleFilters.length > 0 ? "" : " is-first")}>
                <div className="custom-ext-header">
                  <strong>Custom file types</strong>
                  <small>Include extra extensions (e.g. sketch, blend, drawio)</small>
                </div>
                {index.filters.custom_extensions.length > 0 && (
                  <div className="custom-ext-chips">
                    {index.filters.custom_extensions.map((ext) => (
                      <span key={ext} className="custom-ext-chip">
                        .{ext}
                        <button
                          type="button"
                          disabled={busy || allFiles}
                          aria-label={"Remove ." + ext}
                          onClick={() => removeCustomExtension(ext)}
                        >
                          <X size={11} aria-hidden="true" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <form className="custom-ext-form" onSubmit={addCustomExtensions}>
                  <input
                    type="text"
                    value={extensionDraft}
                    disabled={busy || allFiles}
                    placeholder="Add extensions, e.g. sketch, blend"
                    aria-label="Custom file extensions"
                    onChange={(event) => setExtensionDraft(event.target.value)}
                  />
                  <button className="toolbar-button" type="submit" disabled={busy || allFiles || !extensionDraft.trim()}>
                    <Plus size={13} aria-hidden="true" /> Add
                  </button>
                </form>
              </div>
            )}

            {showAllFiles && (
              <label className={"toggle-row" + ((visibleFilters.length > 0 || showCustomExt) ? "" : " is-first")}>
                <span>
                  <strong>Search all file types</strong>
                  <small>Include every file extension in your watched folders; may add noise to results.</small>
                </span>
                <span className="toggle-switch">
                  <input
                    type="checkbox"
                    role="switch"
                    checked={allFiles}
                    disabled={busy}
                    onChange={(event) => toggleFilter("search_all_files", event.target.checked)}
                  />
                  <span className="toggle-track" aria-hidden="true" />
                </span>
              </label>
            )}
          </div>
        </>
      )}

      {showFolders && (
        <>
          <div className="scope-section-header">
            <h2 className="preferences-section-label">Watched folders</h2>
            <div className="scope-section-actions">
              <button className="toolbar-button" disabled={busy} onClick={() => void updateIndex(commands.resetSearchScope)}>
                <RotateCcw size={13} aria-hidden="true" /> Reset defaults
              </button>
              <button className="primary-button" disabled={busy} onClick={() => void updateIndex(commands.chooseFolder)}>
                <FolderPlus size={14} aria-hidden="true" /> Add folder
              </button>
            </div>
          </div>

          {index.roots.length ? (
            <ul className="preference-card folder-list">
              {index.roots.map((path) => {
                const { name, parent } = splitFolderPath(path);
                return (
                  <li key={path}>
                    <span className="item-icon folder"><Folder size={16} aria-hidden="true" /></span>
                    <span className="folder-meta" title={path}>
                      <strong>{name}</strong>
                      {parent && <small>{parent}</small>}
                    </span>
                    <button className="icon-button" disabled={busy} aria-label={"Remove " + path}
                      onClick={() => void updateIndex(() => commands.removeFolder(path))}><X size={15} aria-hidden="true" /></button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="preference-card folders-empty">
              <FolderOpen size={20} aria-hidden="true" />
              <p>No folders watched yet. Add a folder or reset defaults to search files alongside your apps.</p>
            </div>
          )}

          {index.filters.applications && index.application_roots.length > 0 && (
            <p className="scope-apps-note">
              Applications are automatically scanned from {index.application_roots.join(" · ")}.
            </p>
          )}
        </>
      )}
    </>
  );
}
