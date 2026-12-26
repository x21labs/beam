import { t } from "../i18n.ts";
import { ArrowRightToLine, LoaderCircle } from "lucide-react";
import { formatShortcut, mac } from "../shortcuts";
import "./askAI.css";

export const askShortcut = "mod+KeyJ";

export function AskAIButton({ onClick, expanded, busy, disabled, tabShortcut = false }: {
  onClick: () => void;
  expanded?: boolean;
  busy?: boolean;
  disabled?: boolean;
  tabShortcut?: boolean;
}) {
  const shortcut = tabShortcut ? "Tab" : formatShortcut(askShortcut);
  return <button type="button" className="ask-ai-button" aria-expanded={expanded}
    aria-keyshortcuts={tabShortcut ? "Tab" : mac ? "Meta+J" : "Control+J"}
    disabled={disabled} title={(expanded ? t("Collapse Quick AI") : "Quick AI") + " · " + shortcut}
    onMouseDown={event => event.preventDefault()} onClick={onClick}>
    {busy && <LoaderCircle size={14} className="spin" aria-hidden="true" />}
    Quick AI
    <kbd aria-hidden="true">{tabShortcut ? <ArrowRightToLine size={13} strokeWidth={2.25} /> : shortcut}</kbd>
  </button>;
}
