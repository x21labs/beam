import type { Language } from "../bindings";
import { t } from "../i18n.ts";
import { Select } from "../ui/controls";

export function LanguageSelect({ value, disabled, onChange }: {
  value: Language;
  disabled: boolean;
  onChange: (value: Language) => void;
}) {
  return <Select label={t("Language")} disabled={disabled} value={value}
    options={["system", "en", "zh-CN"]}
    renderOption={option => option === "system" ? t("Follow system") : option === "en" ? "English" : "简体中文"}
    onChange={option => onChange(option as Language)} />;
}
