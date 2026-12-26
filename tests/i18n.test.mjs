import assert from "node:assert/strict";
import test from "node:test";
import { applyLocale, label, t } from "../src/i18n.ts";
import native from "../src/i18n/native.json" with { type: "json" };
import { messages } from "../src/i18n/zh-CN.ts";
import { searchSettings } from "../src/settingsSearch.ts";
import { localCommands } from "../src/plugins/aliases.ts";

test("changing the interface language preserves command names, aliases and shortcut keys", () => {
  const module = { commands: [{ name: "Settings", id: "fixture/settings", options: { alias: "prefs", enabled: true } }] };
  const commands = localCommands(module);
  const keys = () => searchSettings("", true).launcherHotkeyItems.map(item => item.key);
  const shortcuts = keys();
  try {
    applyLocale("zh-CN");
    assert.equal(t("Settings"), "设置");
    assert.equal(label("Favorites"), "收藏");
    assert.equal(t("Show {0} on desktop", "Activity"), "在桌面显示Activity");
    assert.ok(searchSettings("语言", true).showLanguage);
    assert.ok(searchSettings("外观", false).sections.appearance);
    assert.deepEqual(localCommands(module), commands);
    assert.deepEqual(keys(), shortcuts);
    applyLocale("fr");
    assert.equal(t("Settings"), "Settings");
  } finally {
    applyLocale("en");
  }
});

test("the first-run tour and startup switch are searchable in both languages", () => {
  try {
    applyLocale("en");
    for (const query of ["tutorial", "tour", "onboarding"]) {
      assert.ok(searchSettings(query, true).showTutorial);
    }
    assert.ok(searchSettings("Open at login", false).showOpenAtLogin);
    applyLocale("zh-CN");
    assert.ok(searchSettings("使用教程", false).showTutorial);
    assert.ok(searchSettings("登录时启动", true).showOpenAtLogin);
  } finally {
    applyLocale("en");
  }
});

test("Chinese interface and native menus keep widget in English", () => {
  for (const [key, translation] of Object.entries({ ...native, ...messages })) {
    if (/\bwidgets?\b/i.test(key)) assert.match(translation, /\bwidget\b/, key);
  }
});

test("each translated message keeps its interpolation fields", () => {
  const fields = text => [...new Set(text.match(/\{\d+\}/g))].sort();
  for (const [key, translation] of Object.entries(messages)) {
    assert.deepEqual(fields(translation), fields(key), key);
  }
});
