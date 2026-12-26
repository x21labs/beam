import { translator, type LanguageProps } from "@/lib/i18n";
import { BeamAIIcon } from "./beam-ai-icon";
import { Puzzle, FolderTree, Palette, Settings2, LayoutGrid } from "lucide-react";

export function SettingsOverview({ locale = "en" }: LanguageProps) {
  const t = translator(locale);
  const sections = [
    {
      icon: Puzzle,
      title: t("Plugins"),
      summary: t("Install plugins and customize their commands."),
      items: [
        t("Browse the Registry or install a .beam-plugin file"),
        t("Review permissions before installing or updating"),
        t("Give commands aliases and control access to live searches"),
      ],
    },
    {
      icon: LayoutGrid,
      title: t("Widgets"),
      summary: t("Manage desktop widgets from all your plugins."),
      items: [
        t("See each plugin’s widgets and turn them on individually"),
        t("Choose a size, reset the position or pin a widget above apps"),
        t("Use Hide All and Show All to put widgets away temporarily"),
      ],
    },
    {
      icon: Settings2,
      title: t("General"),
      summary: t("Set shortcuts, startup behavior and search history preferences."),
      items: [
        t("Follow your system language or choose English or Simplified Chinese"),
        t("Record a shortcut to open Beam or run an action"),
        t("Turn Open at login on or off and replay the first-run tour"),
        t("Choose your preferred terminal for opening folders"),
        t("Pause learning or clear your local search history"),
      ],
    },
    {
      icon: Palette,
      title: t("Appearance"),
      summary: t("Adjust the launcher’s theme and transparency."),
      items: [
        t("Use the light or dark theme, or follow your system setting"),
        t("Preview changes as you adjust the opacity slider"),
      ],
    },
    {
      icon: FolderTree,
      title: t("Search Scope"),
      summary: t("Choose which folders and file types to search."),
      items: [
        t("See search folders and automatic app locations in one list"),
        t("Toggle preset file categories or add custom extensions like .sketch and .blend"),
        t("Add, edit or remove folders, or restore the defaults"),
      ],
    },
    {
      icon: BeamAIIcon,
      title: "Beam AI",
      summary: t("Connect a model and manage chat access."),
      items: [
        t("Test a connection to a local or hosted model"),
        t("Choose when to archive inactive chats"),
        t("Manage tool calls and choose which plugins can work with Beam AI"),
        t("Revoke access to a plugin or clear local chat history"),
      ],
    },
  ];
  return (
    <div>
      <div className="settings-header">
        <h2 id="settings-title" className="section-title">{t("Settings you can search")}</h2>
        <p className="mt-2 max-w-[52ch] text-muted-foreground">
          {t("Type")} <code>beam settings</code> {t("to search the sidebar. Already know what you need? Type")}{" "}
          <code>search scope</code> {t("or")} <code>plugin updates</code> {t("in the launcher to go straight there.")}
        </p>
      </div>
      <div className="settings-grid">
        {sections.map(({ icon: Icon, title, summary, items }) => (
          <div key={title} className="settings-card">
            <div className="settings-card-head">
              <span className="highlight-icon" aria-hidden="true">
                <Icon size={17} />
              </span>
              <div>
                <h3>{title}</h3>
                <p className="settings-card-summary">{summary}</p>
              </div>
            </div>
            <ul className="settings-list">
              {items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
