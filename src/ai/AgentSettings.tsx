import { t, label as uiLabel } from "../i18n.ts";
import { useEffect, useState } from "react";
import { PluginIcon } from "../PluginIcon";
import { Alert, Select, Switch } from "../ui/controls";
import { agentRequest, useAgentStatus } from "./access";
import "./tools.css";

export function AgentTools({ enabled }: { enabled: boolean }) {
  const { state, busy, error, update } = useAgentStatus();
  const active = enabled && state?.enabled;
  return (
    <>
      <section className="plugin-section">
        {error && <Alert>{error}</Alert>}
        <div className="preference-card">
          <div className="plugin-row">
            <span>{t("Allow agent tool calls")}</span>
            <Switch
              aria-label={t("Allow agent tool calls")}
              checked={!!active}
              disabled={!enabled || !state || busy}
              onCheckedChange={(v) => update(agentRequest("enable", v))}
            />
          </div>
        </div>
        {active && (
          <p className="ai-hint">
            {t("Enabled integrations can share private text with the active model across all chats and profiles. New plugins start selected. You still review changes.")} </p>
        )}
      </section>
      {active && !state.providers.length && (
        <p className="ai-hint">{t("Enable a plugin in Beam to use it here.")}</p>
      )}
      {active &&
        [true, false].map((tools) => {
          const providers = state.providers
            .filter((p) => Boolean(p.tools) === tools)
            .sort((a, b) => a.name.localeCompare(b.name));
          if (!providers.length) return null;
          return (
            <section className="plugin-section" key={String(tools)}>
              <h2 className="preferences-section-label">{tools ? t("Integrations") : t("Open in Beam")}</h2>
              <div className="preference-card ai-integrations">
                {providers.map((p) => (
                  <div className="plugin-row" data-off={!p.selected || undefined} key={p.id}>
                    <PluginIcon pluginId={p.id} icon={p.icon} />
                    <div className="ai-integration-info">
                      {p.name}
                      <small>{p.description}</small>
                    </div>
                    <Switch
                      aria-label={p.name}
                      checked={p.selected}
                      disabled={busy}
                      onCheckedChange={(v) => update(agentRequest("integration", v, p))}
                    />
                  </div>
                ))}
              </div>
              <p className="ai-hint">
                {tools
                  ? t("Turn off a plugin to stop sharing its data. Model providers may retain previous results.")
                  : t("Beam AI can suggest opening these plugins. You complete the action yourself.")}
              </p>
            </section>
          );
        })}
    </>
  );
}

const periods = ["Never", "3 days", "7 days", "14 days", "30 days"];
export function AgentSettings() {
  const [error, problem] = useState("");
  const [days, setDays] = useState<number>();
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    void agentRequest<number>("history.policy").then(setDays).catch(reason => problem(String(reason)));
  }, []);
  async function changePeriod(period: string) {
    setSaving(true);
    problem("");
    try {
      setDays(await agentRequest<number>("history.setPolicy", parseInt(period, 10) || 0));
    } catch (reason) {
      problem(String(reason));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="plugin-section">
      <div className="preference-card">
        <div className="plugin-row">
          <span>{t("Auto-archive inactive chats")}</span>
          <Select label={t("Auto-archive inactive chats")} options={periods} renderOption={uiLabel} disabled={days === undefined || saving}
            value={days ? days + " days" : "Never"} onChange={changePeriod} />
        </div>
      </div>
      {error && <Alert>{error}</Alert>}
    </section>
  );
}
