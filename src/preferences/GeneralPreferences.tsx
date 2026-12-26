import { t } from "../i18n.ts";
import { useEffect, useRef, useState } from "react";
import { LanguageSelect } from "./LanguageSelect";
import { ResetPreferences } from "./ResetPreferences";
import { RotateCcw } from "lucide-react";
import { commands, type Preferences, type TerminalOption } from "../bindings";
import { defaultLauncherShortcuts, formatShortcut, formatShortcutParts } from "../preferences-client";
import { ShortcutKeys } from "../ShortcutKeys";
import { Button, ConfirmDialog, Select, Switch } from "../ui/controls";
import { rankingOptions, type searchSettings } from "../settingsSearch";
import type { useShortcutRecording } from "./useShortcutRecording";

export function GeneralPreferences({ settings, matches, shortcuts, busy, error, setError, run, showToast }: {
  settings: Preferences;
  matches: ReturnType<typeof searchSettings>;
  shortcuts: ReturnType<typeof useShortcutRecording>;
  busy: boolean;
  error: string;
  setError: (message: string) => void;
  run: (action: () => Promise<Preferences>, onSuccess?: () => void) => Promise<void>;
  showToast: (message: string) => void;
}) {
  const { recording, recordingTarget, startRecording } = shortcuts;
  const { showLanguage, launcherHotkeyItems, showOpenBeam, visibleLauncherHotkeys, showHotkeys, showRanking,
    showOpenAtLogin, showTerminal, showStartup, showTutorial } = matches;
  const [confirmClear, setConfirmClear] = useState(false);
  const clearButton = useRef<HTMLButtonElement>(null);
  const [terminals, setTerminals] = useState<TerminalOption[] | null>(null);
  const [terminalDiscoveryError, setTerminalDiscoveryError] = useState("");
  const unavailableShortcut = settings.active_shortcut !== settings.configured_shortcut
    ? settings.configured_shortcut
    : null;
  const hasCustomShortcuts = settings.configured_shortcut !== null
    || launcherHotkeyItems.some(
      ({ key }) => settings.launcher_shortcuts[key].toLowerCase() !== defaultLauncherShortcuts[key].toLowerCase(),
    );

  const terminalOptions = new Map((terminals ?? []).map(option => [option.id as string, option]));
  if (!terminalOptions.has("automatic")) {
    terminalOptions.set("automatic", { id: "automatic", label: t("Automatic"), available: true });
  }
  if (!terminalOptions.has(settings.preferred_terminal)) {
    terminalOptions.set(settings.preferred_terminal, { id: settings.preferred_terminal,
      label: terminalDiscoveryError ? t("Saved terminal") : t("Detecting terminals…"), available: false });
  }

  useEffect(() => {
    if (!showTerminal) return;
    let request = 0;
    function refreshTerminals() {
      const current = ++request;
      void commands.terminalOptions().then((options) => {
        if (current !== request) return;
        setTerminals(options);
        setTerminalDiscoveryError("");
      }).catch(() => {
        if (current !== request) return;
        setTerminalDiscoveryError(t("Couldn’t detect installed terminals. Reopen Settings to try again."));
      });
    }
    refreshTerminals();
    window.addEventListener("focus", refreshTerminals);
    return () => {
      ++request;
      window.removeEventListener("focus", refreshTerminals);
    };
  }, [showTerminal, settings.preferred_terminal]);

  return (
    <>
      <header className="preferences-header preferences-header-row">
        <h1>{t("General")}</h1>
        <button
          type="button"
          className="toolbar-button"
          disabled={busy || recording || !hasCustomShortcuts}
          title={t("Reset all hotkeys to defaults")}
          onClick={() =>
            void run(
              () => commands.resetAllShortcuts(),
              () => showToast(t("Reset all hotkeys to defaults")),
            )
          }
        >
          <RotateCcw size={13} aria-hidden="true" />
          {t("Reset Hotkeys")} </button>
      </header>

      {showLanguage && (
        <div className="preference-card">
          <div className="hotkey-row">
            <span className="hotkey-row-title">{t("Language")}</span>
            <LanguageSelect disabled={busy || recording} value={settings.language}
              onChange={value => void run(() => commands.setLanguage(value))} />
          </div>
        </div>
      )}

      {showHotkeys && (
        <>
          <h2 className={"preferences-section-label" + (showLanguage ? "" : " preferences-section-label-first")}>{t("Hotkeys")}</h2>
          <div className={"preference-card hotkey-card" + (recording ? " is-recording" : "")}>
            {showOpenBeam && (
              <div className="hotkey-row">
                <span className="hotkey-row-title">{t("Open Beam")}</span>
                <div className="hotkey-controls">
                  <button
                    type="button"
                    className={"hotkey-input" + (recordingTarget === "global" ? " is-recording" : "")}
                    disabled={busy}
                    title={t("Click to record a new shortcut")}
                    aria-label={
                      settings.active_shortcut
                        ? t("Open Beam shortcut {0}. Click to record a new shortcut.", formatShortcut(settings.active_shortcut))
                        : t("No Open Beam shortcut set. Click to record a shortcut.")
                    }
                    onClick={() => void startRecording("global")}
                  >
                    {recordingTarget === "global" ? (
                      <span className="hotkey-input-recording">
                        <span className="record-dot" aria-hidden="true" />
                        {t("Recording…")} </span>
                    ) : settings.active_shortcut ? (
                      <ShortcutKeys keys={formatShortcutParts(settings.active_shortcut)} />
                    ) : (
                      <span className="hotkey-input-placeholder">{t("Record…")}</span>
                    )}
                  </button>
                </div>
              </div>
            )}
            {visibleLauncherHotkeys.map(({ key, title }) => {
              const activeValue = settings.launcher_shortcuts[key];
              const isRowRecording = recordingTarget === key;
              return (
                <div key={key} className="hotkey-row">
                  <span className="hotkey-row-title">{title}</span>
                  <div className="hotkey-controls">
                    <button
                      type="button"
                      className={"hotkey-input" + (isRowRecording ? " is-recording" : "")}
                      disabled={busy}
                      title={t("Click to record a new shortcut")}
                      aria-label={t("{0} shortcut {1}. Click to record a new shortcut.", title, formatShortcut(activeValue))}
                      onClick={() => void startRecording(key)}
                    >
                      {isRowRecording ? (
                        <span className="hotkey-input-recording">
                          <span className="record-dot" aria-hidden="true" />
                          {t("Recording…")} </span>
                      ) : (
                        <ShortcutKeys keys={formatShortcutParts(activeValue)} />
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
            {showOpenBeam && unavailableShortcut && (
              <p className="preference-feedback" role="status">
                {formatShortcut(unavailableShortcut)} {t("is unavailable.")} {settings.active_shortcut ? t("Using {0} for now.", formatShortcut(settings.active_shortcut)) : t("No launcher shortcut is active.")}
              </p>
            )}
            {showOpenBeam && !settings.active_shortcut && !unavailableShortcut && (
              <p className="preference-feedback" role="status">{t("No launcher shortcut is active.")}</p>
            )}
          </div>
        </>
      )}
      {error && <p className="preferences-error" role="alert">{error}</p>}

      {showRanking && (
        <>
          <h2 className={"preferences-section-label" + (showLanguage || showHotkeys ? "" : " preferences-section-label-first")}>{t("Search Ranking")}</h2>
          <div className="preference-card">
            {rankingOptions.map(({ key, label, hint }, index) => (
              <label key={key} className={index === 0 ? "toggle-row is-first" : "toggle-row"}>
                <span><strong>{label}</strong><small>{hint}</small></span>
                <Switch aria-label={label} checked={settings.ranking[key]} disabled={busy || recording}
                  onCheckedChange={value => void run(() => commands.setSearchRanking({ ...settings.ranking, [key]: value }))} />
              </label>
            ))}
            <div className="hotkey-row">
              <span className="hotkey-row-title">{t("History stays on this device.")}</span>
              <Button ref={clearButton} disabled={busy || recording}
                onClick={() => { setError(""); setConfirmClear(true); }}>{t("Clear search history…")}</Button>
            </div>
          </div>
          {confirmClear && (
            <ConfirmDialog title={t("Clear search history?")} confirmLabel={t("Clear history")}
              description={t("Beam will forget opened items and learned search preferences on this device. Your files and search scope will stay the same.")}
              busy={busy} error={error} returnFocus={clearButton}
              onCancel={() => { setConfirmClear(false); setError(""); }}
              onConfirm={() => void run(() => commands.clearSearchHistory(), () => {
                setConfirmClear(false);
                showToast(t("Search history cleared"));
              })} />
          )}
        </>
      )}

      {showStartup && (
        <>
          <h2 className={"preferences-section-label" + (showLanguage || showHotkeys || showRanking ? "" : " preferences-section-label-first")}>{t("Startup")}</h2>
          <div className="preference-card">
            {showOpenAtLogin && (
              <div className="toggle-row is-first">
                <strong>{t("Open at login")}</strong>
                <Switch aria-label={t("Open at login")} checked={settings.open_at_login}
                  disabled={!settings.can_set_open_at_login || busy || recording} onCheckedChange={(enabled) => {
                    void run(
                      () => commands.setOpenAtLogin(enabled),
                      () => showToast(enabled ? t("Opens at login") : t("Won’t open at login")),
                    );
                  }} />
              </div>
            )}
            {showTerminal && (
              <div className="hotkey-row">
                <span className="hotkey-row-title">{t("Default terminal")}</span>
                <Select label={t("Default terminal")} options={[...terminalOptions.keys()]} value={settings.preferred_terminal}
                  disabled={busy || recording || (!terminals && !terminalDiscoveryError)}
                  optionDisabled={id => !terminalOptions.get(id)?.available}
                  renderOption={id => {
                    const option = terminalOptions.get(id);
                    if (id === "automatic") return t("Automatic");
                    return option?.available || !terminals ? option?.label : t("{0} (Unavailable)", option?.label);
                  }}
                  onChange={id => {
                    const option = terminalOptions.get(id);
                    if (option?.available) void run(() => commands.setPreferredTerminal(option.id));
                  }} />
              </div>
            )}
            {terminalDiscoveryError && <p className="preference-feedback" role="alert">{terminalDiscoveryError}</p>}
          </div>
        </>
      )}

      {showTutorial && (
        <>
          <h2 className={"preferences-section-label" + (showLanguage || showHotkeys || showRanking || showStartup ? "" : " preferences-section-label-first")}>{t("Help")}</h2>
          <div className="preference-card">
            <div className="hotkey-row">
              <span className="hotkey-row-title">{t("Tutorial")}</span>
              <button
                type="button"
                className="toolbar-button"
                disabled={busy || recording}
                onClick={() =>
                  void run(
                    () => commands.restartTutorial(),
                    () => showToast(t("Opened tutorial")),
                  )
                }
              >
                {t("Show")} </button>
            </div>
          </div>
        </>
      )}
      {matches.showReset && <ResetPreferences disabled={busy || recording}
        first={!showLanguage && !showHotkeys && !showRanking && !showStartup && !showTutorial} />}
    </>
  );
}
