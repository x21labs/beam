import { label, t } from "../i18n.ts";
import { useEffect, useRef, useState } from "react";
import { connectionMessage, statusMessage } from "../../packages/ai-chat/src/diagnostics";
import { commands, type ModuleInfo } from "../bindings";
import { Button } from "../ui/controls";
import { AI_CHAT_ID } from "./access";

type Props = {
  module: ModuleInfo;
  profileId: string;
  disabled: boolean;
};

export function TestConnection({ module, profileId, disabled }: Props) {
  const { fields, plugin_revision: revision } = module;
  const setting = (key: string) => fields.find(field => field.key === key)?.value;
  const endpoint = fields.find(field => field.control.kind === "endpoint")?.value;
  const modelName = setting("model")?.trim();
  const mode = setting("network.proxy") || "Automatic";
  const address = mode === "Custom" ? setting("network.proxyUrl")?.trim() ?? "" : "";
  const seconds = setting("network.timeout") || "90";
  const current = useRef<string | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState("");
  const valid = !!endpoint && !!modelName && /^\d+$/.test(seconds) && Number(seconds) >= 1 && Number(seconds) <= 90 &&
    (mode !== "Custom" || !!address);

  function cancel() {
    const id = current.current;
    current.current = null;
    if (id) void commands.pluginCancelHttp(AI_CHAT_ID, revision, id).catch(() => {});
  }

  useEffect(() => {
    setRunning(false);
    setResult("");
    return cancel;
  }, [revision, endpoint, modelName, seconds, mode, address, profileId]);

  async function test() {
    if (current.current || !endpoint || !modelName) return;
    const id = crypto.randomUUID();
    current.current = id;
    setRunning(true);
    setResult("");
    try {
      const { status, elapsed_ms, replied } = await commands.testAiConnection(id, revision, endpoint, modelName, profileId);
      const message = replied ? t("Model replied successfully.") : label(statusMessage(status));
      if (current.current === id) setResult(`HTTP ${status} · ${elapsed_ms} ms — ${message}`);
    } catch (error) {
      if (current.current === id) setResult(label(connectionMessage(error)));
    } finally {
      if (current.current === id) {
        current.current = null;
        setRunning(false);
      }
    }
  }

  return <>
    {running ? <Button variant="ghost" type="button" onClick={() => { cancel(); setRunning(false); }}>{t("Cancel test")}</Button>
      : <Button type="button" disabled={!valid || disabled} onClick={() => void test()}>{t("Test Connection")}</Button>}
    <span className="connection-status" role="status">{running ? t("Waiting for a model reply…") : result}</span>
  </>;
}
