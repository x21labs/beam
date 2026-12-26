import { useState } from "react";
import { ArrowUpRight, FolderPlus, Folders, Languages, Power, Puzzle } from "lucide-react";
import { commands, type Preferences, type PreferencesSection } from "./bindings";
import beamAiLogo from "../packages/ai-chat/icon.webp";
import { AI_CHAT_ID } from "./ai/access";
import { t } from "./i18n.ts";
import { errorMessage, formatShortcutParts, mac } from "./preferences-client";
import { LanguageSelect } from "./preferences/LanguageSelect";
import { ShortcutKeys } from "./ShortcutKeys";
import { Alert, Button, Switch } from "./ui/controls";

interface TutorialProps {
  settings: Preferences;
  folderCount: number;
  step: number;
  onStep: (step: number) => void;
  onChange: (settings: Preferences) => void;
}

export default function Tutorial({ settings, folderCount, step, onStep, onChange }: TutorialProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const titles = [t("Meet Beam"), t("Make it yours"), t("Extend Beam")];
  const last = step === titles.length;
  const shortcut = settings.active_shortcut;

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  function finish() {
    void run(async () => {
      onChange(await commands.completeTutorial());
      onStep(1);
    });
  }

  function goTo(next: number) {
    setError("");
    onStep(next);
  }

  function openSettings(section: PreferencesSection) {
    void run(async () => { await commands.openPreferences(section); });
  }

  function addFolder() {
    void run(async () => {
      const path = await commands.chooseFolder(null);
      if (path) await commands.saveSearchFolder(null, path);
    });
  }

  return (
    <aside className="tutorial-tip" aria-labelledby="tutorial-title">
      <header aria-live="polite">
        <div className="tutorial-progress">
          <span className="tutorial-step-label">{t("Step {0} of {1}", step, titles.length)}</span>
          {titles.map((title, index) => (
            <span key={title} aria-hidden="true" className={"tutorial-dot" + (index + 1 === step ? " is-active" : "")} />
          ))}
        </div>
        <h2 id="tutorial-title">{titles[step - 1]}</h2>
      </header>

      {step === 1 && <>
        <p className="tutorial-desc">{t("Type an app or file name in the search bar above. Try Calculator.")}</p>
        <div className="tutorial-keys">
          {shortcut && <span><ShortcutKeys keys={formatShortcutParts(shortcut)} />{t("Open Beam")}</span>}
          <span><span className="kbd-group"><kbd className="kbd">↑</kbd><kbd className="kbd">↓</kbd></span>{t("Select a result")}</span>
          <span><ShortcutKeys keys={["↵"]} />{t("Open")}</span>
          <span><ShortcutKeys keys={formatShortcutParts(settings.launcher_shortcuts.actions)} />{t("Actions")}</span>
        </div>
        {!shortcut && <p className="tutorial-desc">{mac
          ? t("Choose Open Beam from the menu bar to bring Beam back.")
          : t("Choose Open Beam from the system tray to bring Beam back.")}</p>}
      </>}

      {step === 2 && <div className="tutorial-settings">
        <div>
          <Languages size={16} aria-hidden />
          <span>{t("Language")}</span>
          <LanguageSelect disabled={busy} value={settings.language}
            onChange={value => void run(async () => onChange(await commands.setLanguage(value)))} />
        </div>
        <div>
          <Power size={16} aria-hidden />
          <span>{t("Open at login")}</span>
          <Switch aria-label={t("Open at login")} checked={settings.open_at_login}
            disabled={busy}
            onCheckedChange={enabled => void run(async () => onChange(await commands.setOpenAtLogin(enabled)))} />
        </div>
        <div>
          <Folders size={16} aria-hidden />
          <span role="status">{t("Search folders")} · {folderCount}</span>
          <button className="toolbar-button" disabled={busy} onClick={() => openSettings("indexing")}>
            {t("Search Scope")} <ArrowUpRight size={14} aria-hidden />
          </button>
          <Button disabled={busy} onClick={addFolder}><FolderPlus size={14} aria-hidden />{t("Add Folder")}</Button>
        </div>
      </div>}

      {step === 3 && <>
        <p className="tutorial-desc">{t("You can add plugins and connect a model now or later in Settings.")}</p>
        <div className="tutorial-links">
          <button disabled={busy} onClick={() => openSettings("browse_plugins")}>
            <Puzzle size={18} aria-hidden />
            <span><strong>{t("Browse plugins")}</strong>{t("Add commands and desktop widgets.")}</span>
            <ArrowUpRight size={15} aria-hidden />
          </button>
          <button disabled={busy} onClick={() => openSettings({ plugin: AI_CHAT_ID })}>
            <img src={beamAiLogo} width={20} height={20} alt="" />
            <span><strong>{t("Set up Beam AI")}</strong>{t("Connect a local or hosted model.")}</span>
            <ArrowUpRight size={15} aria-hidden />
          </button>
        </div>
      </>}

      {error && <Alert>{error}</Alert>}
      <div className="tutorial-footer">
        <button className="text-button" disabled={busy} onClick={finish}>{t("Skip")}</button>
        <div className="tutorial-nav">
          {step > 1 &&
            <button className="text-button" disabled={busy} onClick={() => goTo(step - 1)}>{t("Back")}</button>}
          <button className="primary-button" disabled={busy} onClick={last ? finish : () => goTo(step + 1)}>
            {last ? t("Done") : t("Next")}
          </button>
        </div>
      </div>
    </aside>
  );
}
