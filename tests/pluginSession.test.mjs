import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";
import { resolve } from "node:path";
import { oneShotArgument } from "../src/launcherActivation.ts";

async function fixture(t, plugins = []) {
  const server = await createServer({
    configFile: false, plugins,
    resolve: { alias: { "@beam/plugin-sdk": resolve("packages/plugin-sdk/src/index.ts") } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => server.close());
  return server;
}

test("recovery follows checkpoints and explicit discard without restaging", async t => {
  const server = await fixture(t);
  const { PluginSession } = await server.ssrLoadModule("/src/plugins/runtime.ts");
  const { commands } = await server.ssrLoadModule("/src/bindings.ts");
  const calls = [];
  const recovery = { key: "draft:example", value: "draft text" };
  let worker;
  globalThis.window = globalThis;
  globalThis.Worker = class {
    constructor() { worker = this; }
    postMessage(message) {
      if (message.type === "checkpoint") this.send({ type: "checkpoint", id: message.id });
      if (message.type === "event") calls.push(message.event.type);
    }
    send(data) { this.onmessage({ data }); }
    terminate() {}
  };
  commands.pluginLoadBundle = async () => ({ permissions: ["storage"], code: "", revision: 1, preferences: {} });
  commands.pluginDraft = async (id, revision, key, value, release) => calls.push([key, value, release]);
  commands.pluginStorageRemove = async (id, revision, key) => calls.push(key);
  const session = new PluginSession("fixture", "edit", null, {
    onLoading() {}, onLoaded() {}, onRender() {}, onError: assert.fail, onToast: assert.fail,
  });
  t.after(() => { session.terminate(); delete globalThis.Worker; delete globalThis.window; });
  await session.refresh();
  worker.send({ type: "ready", protocolVersion: 1, acknowledgesEvents: true });
  const render = { type: "render", view: { kind: "detail", title: "Edit", body: "Example", metadata: [], recovery } };
  worker.send(render);
  worker.send(render);
  await session.checkpoint();
  await session.discardRecovery();
  worker.send(render);
  assert.deepEqual(calls, [["draft:example", "draft text", false], ["draft:example", null, false], "draft:example", "draft_discard"]);
});

test("worker startup, dialog deadlines and session isolation", async t => {
  const server = await fixture(t);
  const { PluginSession } = await server.ssrLoadModule("/src/plugins/runtime.ts");
  const { commands } = await server.ssrLoadModule("/src/bindings.ts");
  const workers = [];
  t.mock.timers.enable({ apis: ["setTimeout"] });
  globalThis.window = globalThis;
  globalThis.Worker = class {
    messages = [];
    constructor() { workers.push(this); }
    postMessage(message) { this.messages.push(message); }
    send(data) { this.onmessage({ data }); }
    terminate() { this.stopped = true; }
  };
  const errors = [];
  const renders = [];
  let hides = 0;
  commands.pluginLoadBundle = async () => ({ permissions: ["files:pick", "open_url"], code: "", revision: 1, preferences: {} });
  let finish;
  commands.pluginPickFiles = () => new Promise(resolve => { finish = resolve; });
  const initialPrompt = oneShotArgument("What’s due tomorrow?");
  const session = new PluginSession("fixture", "demo", initialPrompt, {
    onLoading() {}, onLoaded() {}, onError: message => errors.push(message), onRender: view => renders.push(view),
  });
  t.after(() => { session.terminate(); delete globalThis.Worker; delete globalThis.window; });
  const reload = async () => { await session.refresh(true); return workers.at(-1); };
  const ready = { type: "ready", protocolVersion: 1, acknowledgesEvents: true };
  const render = { type: "render", view: { kind: "list", sections: [] } };
  const incompatible = await reload();
  incompatible.send({ type: "ready" });
  assert.ok(incompatible.stopped);
  assert.match(errors.pop(), /protocol/);
  const stalled = await reload();
  t.mock.timers.tick(10_000);
  assert.ok(stalled.stopped);
  assert.match(errors.pop(), /ready/);
  const slow = await reload();
  slow.send(ready);
  // The stalled worker never mounted, so the first ready worker gets the prompt.
  assert.equal(slow.messages[0].argument, "What’s due tomorrow?");
  t.mock.timers.tick(35_000);
  assert.match(errors.pop(), /initializing/);
  const worker = await reload();
  worker.send(ready);
  assert.equal(worker.messages[0].type, "mount");
  assert.equal(worker.messages[0].argument, null);
  assert.equal(initialPrompt(), null);
  worker.send({ type: "rpc", id: 1, method: "notes.choose" });
  assert.match(worker.messages.at(-1).error, /permission/);
  worker.send({ type: "rpc", id: 2, method: "files.pick" });
  t.mock.timers.tick(60_000);
  assert.ok(!worker.stopped);
  finish([]);
  await Promise.resolve();
  assert.equal(worker.messages.at(-1).ok, true);
  worker.send(render);
  t.mock.timers.tick(310_000);
  assert.equal(errors.length, 0);
  // Native focus loss owns visibility. Opening a link must never end the worker.
  commands.hideWindow = async () => { hides++; };
  commands.pluginOpenUrl = async () => { throw Error("Cannot open"); };
  await assert.rejects(session.openLink("https://example.org/"), /Cannot open/);
  assert.equal(hides, 0);
  commands.pluginOpenUrl = async () => {};
  await session.openLink("https://example.org/");
  assert.equal(hides, 0);
  assert.ok(!worker.stopped);
  let resolveOpen;
  commands.pluginOpenUrl = () => new Promise(resolve => { resolveOpen = resolve; });
  const oldOpen = session.openLink("https://example.org/");
  const late = worker.onmessage;
  const checkpoint = session.checkpoint();
  const stalledAction = await reload();
  await assert.rejects(checkpoint, /interrupted/);
  resolveOpen();
  await oldOpen;
  assert.equal(hides, 0);
  stalledAction.send(ready);
  stalledAction.send(render);
  session.dispatch({ type: "search_change", value: "one" });
  t.mock.timers.tick(30_000);
  session.dispatch({ type: "search_change", value: "two" });
  stalledAction.send(render); // An unrelated render does not acknowledge the event.
  t.mock.timers.tick(5_000);
  assert.ok(stalledAction.stopped);
  assert.match(errors.pop(), /stopped responding/);
  const picker = await reload();
  picker.send(ready);
  // A tool can commit after mount starts, while the initial snapshot is in flight.
  const change = { type: "agent_data_change", documents: { moved: "new", removed: null } };
  const refreshId = session.dispatch(change);
  assert.deepEqual(picker.messages.at(-1).event, change);
  picker.send(render);
  picker.send({ ...render, eventId: refreshId });
  const pick = session.dispatch({ type: "action", actionId: "pick" });
  picker.send({ type: "rpc", id: 12, method: "files.pick" });
  t.mock.timers.tick(60_000);
  assert.ok(!picker.stopped);
  finish([]);
  await Promise.resolve();
  picker.send({ ...render, eventId: pick });
  t.mock.timers.tick(305_000);
  assert.ok(!picker.stopped);
  const before = renders.length;
  const fresh = await reload();
  assert.equal(worker.onmessage, null);
  late({ data: render });
  assert.equal(renders.length, before);
  fresh.send(ready);
  fresh.send(render);
  session.dispatch({ type: "search_change", value: "a" });
  session.dispatch({ type: "search_change", value: "ab" });
  fresh.send({ ...render, eventId: 2 });
  fresh.send({ ...render, eventId: 1 });
  assert.equal(renders.length, before + 2);
  t.mock.timers.tick(35_000);
  assert.ok(!fresh.stopped);
  // Only the current worker can receive chunks. Cancellation is tied to the host request.
  fresh.send({ type: "rpc", id: 7, method: "http.request", params: { requestId: "7", request: "{}" } });
  assert.match(fresh.messages.at(-1).error, /permission/);
  fresh.onerror({ message: "crash" });
  assert.ok(fresh.stopped);
  assert.equal(errors.pop(), "crash");
  globalThis.__TAURI_INTERNALS__ = { transformCallback: () => 1 };
  t.after(() => { delete globalThis.__TAURI_INTERNALS__; });
  commands.pluginLoadBundle = async () => ({ permissions: ["network", "files:pick"], code: "", revision: 2, preferences: {} });
  const online = await reload();
  online.send(ready);
  online.send(render);
  let cancelId, activeId, pendingChannel;
  commands.pluginCancelHttp = async (_plugin, _revision, id) => { cancelId = id; };
  commands.pluginHttp = async (_plugin, _revision, id, _request, channel) => {
    activeId = id;
    pendingChannel = channel;
    channel.onmessage("Hi");
    return new Promise(() => {});
  };
  online.send({ type: "rpc", id: 8, method: "http.request", params: { requestId: "8", request: '{"stream":true}' } });
  assert.deepEqual(online.messages.at(-1), { type: "http_chunk", requestId: "8", text: "Hi" });
  const hung = await reload();
  assert.ok(activeId);
  assert.equal(cancelId, activeId);
  pendingChannel.onmessage("late");
  assert.equal(online.messages.at(-1).text, "Hi");
  assert.equal(hung.messages.length, 0);
  hung.send(ready);
  hung.send({ type: "rpc", id: 3, method: "files.pick" });
  t.mock.timers.tick(305_000);
  assert.ok(hung.stopped);

  const { connection, toolCallKey } = await server.ssrLoadModule("/src/ai/mcp.ts");
  const key = toolCallKey("edit", { title: "A", tags: ["one", "two"] });
  assert.equal(key, toolCallKey("edit", { tags: ["one", "two"], title: "A" }));
  assert.notEqual(key, toolCallKey("edit", { title: "A", tags: ["two", "one"] }));

  // Answer discovery, then leave the first tool call hanging.
  globalThis.Worker.prototype.postMessage = (_, [port]) => {
    port.onmessage = ({ data }) => {
      if (data.method === "tools/call") return;
      const result = { resultType: "complete", tools: [], capabilities: { tools: {} },
        supportedVersions: [data.params._meta["io.modelcontextprotocol/protocolVersion"]] };
      port.postMessage({ jsonrpc: "2.0", id: data.id, result });
    };
  };
  const tools = await connection({ id: "fixture", revision: 2, commands: [{ id: "demo" }] },
    { signal: new AbortController().signal });
  const call = () => tools.call({ name: "edit", inputSchema: { properties: {} } }, {}, new Map());
  const timeout = call();
  t.mock.timers.tick(15_000);
  await assert.rejects(timeout, /timed out/);
  await assert.rejects(call(), /unavailable/);
  const controller = new AbortController();
  const other = await connection({ id: "fixture", revision: 2, commands: [{ id: "demo" }] },
    { signal: controller.signal, profile: "" });
  const pending = other.call({ name: "edit", inputSchema: { properties: {} } }, {}, new Map());
  controller.abort();
  await assert.rejects(pending, /interrupted/);
  assert.ok(workers.at(-1).stopped);
});

test("a detached worker restores the last queued edit and preserves independent tab state", async t => {
  const server = await createServer({
    configFile: false, server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => server.close());
  const { definePlugin } = await server.ssrLoadModule("/packages/plugin-sdk/src/runtime.ts");
  const messages = [];
  globalThis.postMessage = message => messages.push(message);
  t.after(() => { delete globalThis.postMessage; delete globalThis.onmessage; });
  const start = (presentation, snapshot) => {
    definePlugin({ commands: { demo: {
      init: () => ({ text: "" }),
      render: (s, ctx) => ({ kind: "detail", title: ctx.presentation, metadata: [], body: s.text }),
      onEvent: async (e, s) => { await Promise.resolve(); s.text = e.value; },
      exportState: s => s,
      restoreState: value => value,
    } } });
    const handler = globalThis.onmessage;
    const send = data => handler({ data });
    send({ type: "mount", commandId: "demo", presentation, snapshot });
    return send;
  };
  const first = start("inline");
  first({ type: "event", event: { type: "form_change", fieldId: "text", value: "latest" }, eventId: 1 });
  first({ type: "checkpoint", id: 7, exportState: true });
  await new Promise(resolve => setImmediate(resolve));
  const transfer = messages.at(-1);
  assert.equal(transfer.id, 7);
  assert.deepEqual(JSON.parse(transfer.snapshot), { text: "latest" });
  const tab = start("tab", transfer.snapshot);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(messages.at(-1).view.title, "tab");
  assert.equal(messages.at(-1).view.body, "latest");
  start("tab");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(messages.at(-1).view.body, "");
  tab({ type: "checkpoint", id: 8, exportState: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(messages.at(-1).snapshot, transfer.snapshot);
});

test("side chat discovers third-party tools and only narrows global access", async t => {
  const server = await fixture(t);
  const { Broker, mentionCatalog } = await server.ssrLoadModule("/src/ai/broker.ts");
  const { commands } = await server.ssrLoadModule("/src/bindings.ts");
  const providers = ["board", "mail", "muted", "disabled", "manual"].map(id => ({
    id, name: id.toUpperCase(), revision: 1, tools: id !== "manual", selected: id !== "disabled",
    commands: [{ id: "show", title: "Show" }],
  }));
  let enabled = true;
  commands.agentRequest = async () => JSON.stringify({ enabled, profile: "fixture", providers });
  const loaded = [];
  commands.pluginLoadBundle = async id => {
    loaded.push(id);
    return { code: "", revision: 1 };
  };
  globalThis.window = globalThis;
  globalThis.Worker = class {
    postMessage(_, [port]) {
      this.port = port;
      port.onmessage = ({ data: { id, params } }) => port.postMessage({ jsonrpc: "2.0", id, result: {
        resultType: "complete", capabilities: { tools: {} },
        supportedVersions: [params._meta["io.modelcontextprotocol/protocolVersion"]],
        structuredContent: { data: { matches: [] } },
        tools: [{ name: "find", description: "Search", inputSchema: { type: "object", properties: {}, required: [] },
          _meta: { "beam.x21labs.com/access": "search" } }],
      } });
    }
    terminate() { this.port.close(); }
  };
  const broker = new Broker();
  t.after(() => { broker.dispose(); delete globalThis.Worker; delete globalThis.window; });
  async function list() {
    const { port1, port2 } = new MessageChannel();
    const runs = [];
    const side = { pluginId: "board", view: "table", excluded: new Set(["muted"]) };
    broker.attach(port1, side, run => runs.push(run));
    const request = payload => new Promise(resolve => {
      port2.onmessage = ({ data }) => resolve(data.value);
      port2.postMessage(payload);
    });
    try {
      const result = await request({ type: "list" });
      assert.deepEqual(runs, []);
      if (enabled) {
        const calls = ["board__find", "mail__find"].map(name => ({ id: name, name, args: "{}" }));
        const replies = await request({ type: "execute", calls });
        assert.deepEqual(replies.map(reply => reply.value), [{ matches: [] }, { matches: [] }]);
        assert.equal(runs.length, 2);
        assert.equal(runs[0].count, 2);
        assert.ok(Number.isFinite(runs[0].startedAt));
        assert.equal(runs[1], undefined);
        const [clock] = await request({ type: "execute", calls: [{ id: "clock", name: "get_current_time", args: "{}" }] });
        assert.match(clock.value.time, /^\d{2}:\d{2}:\d{2}$/);
        assert.equal(clock.value.timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone);
      }
      return result;
    } finally {
      port2.close();
    }
  }
  const catalog = await list();
  assert.deepEqual(loaded, ["board", "mail"]);
  assert.deepEqual(catalog.activePlugin, { id: "board", name: "BOARD", view: "table" });
  assert.deepEqual(catalog.definitions.map(d => d.function.name), ["get_current_time", "board__find", "mail__find", "suggest_open"]);
  assert.doesNotMatch(JSON.stringify(catalog.definitions), /(board|manual|muted|disabled)\/show/);
  const suggestions = () => mentionCatalog(new AbortController().signal,
    { pluginId: "mail", view: "list", excluded: new Set(["muted"]) });
  assert.deepEqual((await suggestions()).map(o => [o.pluginId, o.title]),
    [["mail", "MAIL"], ["mail", "Find"], ["board", "BOARD"], ["board", "Find"]]);
  enabled = false;
  assert.deepEqual(await suggestions(), []);
  assert.deepEqual(await list(), []);
});

test("native events and commit replies refresh a mounted worker once per write, even during mount", async t => {
  const server = await fixture(t);
  const { PluginSession } = await server.ssrLoadModule("/src/plugins/runtime.ts");
  const { commands } = await server.ssrLoadModule("/src/bindings.ts");
  const { publishChange } = await server.ssrLoadModule("/src/ai/dataChanges.ts");
  const messages = [];
  let worker, notify, connected = false;
  globalThis.window = {
    setTimeout, clearTimeout,
    __TAURI_INTERNALS__: {
      transformCallback: fn => { notify = fn; return 1; },
      invoke: async () => { connected = true; return 1; },
    },
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
  };
  globalThis.Worker = class {
    constructor() { assert.ok(connected); worker = this; }
    postMessage(data) { if (data.type === "event") messages.push(data.event); }
    terminate() {}
  };
  const session = new PluginSession("fixture", "list", null, {
    onLoading() {}, onLoaded() {}, onRender() {}, onError: assert.fail, onToast: assert.fail,
  });
  t.after(async () => {
    session.terminate();
    await new Promise(resolve => setImmediate(resolve));
    delete globalThis.Worker;
    delete globalThis.window;
  });
  commands.pluginLoadBundle = async () => ({ tools: true, permissions: ["storage"], code: "", revision: 9, preferences: {} });
  await session.refresh();
  worker.onmessage({ data: { type: "ready", protocolVersion: 1, acknowledgesEvents: true } });
  const first = { pluginId: "fixture", revision: 9, changeId: "first", affectedIds: ["a"],
    documents: { a: "b" }, changeType: "update" };
  const second = { ...first, changeId: "second", documents: { b: "c" } };
  notify({ payload: first });
  publishChange(first);
  publishChange(second);
  notify({ payload: second });
  publishChange({ ...first, changeId: "old", revision: 8 });
  publishChange({ ...first, changeId: "other", pluginId: "other" });
  assert.equal(messages.length, 2);
  assert.deepEqual(messages[1], { type: "agent_data_change", affectedIds: ["a"],
    documents: { a: "c", b: "c" }, changeType: "update" });
  session.terminate();
  publishChange({ ...first, changeId: "late" });
  assert.equal(messages.length, 2);
});

test("skipping a deletion rechecks dependent previews and prompts only for a changed one", async t => {
  const server = await fixture(t, [{
    name: "fixture-approvals",
    load(id) {
      if (id.endsWith("/src/ai/Review.tsx")) return "export const ask = window.review";
      if (id.endsWith("/src/ai/mcp.ts")) return "export const connection = window.connect, toolCallKey = (_, args) => args.id";
    },
  }]);
  let saved = "abcd";
  const reviews = [], notifications = [], tickets = new Map();
  const provider = { id: "board", revision: 1, selected: true, tools: true, name: "Board", commands: [] };
  globalThis.window = {
    review: async review => { reviews.push(review); return reviews.length === 1 ? [1, 2, 3] : []; },
    connect: async () => ({
      tools: [{ name: "remove", description: "Remove", inputSchema: { properties: {} },
        _meta: { "beam.x21labs.com/access": "destructive" } }],
      async call(_, { id }, overlay) {
        const before = overlay.get("board:items") ?? saved;
        return { _meta: { "beam.x21labs.com/change": { label: id, detail: "Remove " + id,
          review: { action: "Remove", title: id, warnings: id === "a" ? "invalid" :
            id === "c" && !overlay.size ? ["Also removes a link"] : [] },
          effect: { kind: "storage", key: "items", changeType: "delete", affectedIds: [id],
            before, after: before.replace(id, "") } } } };
      },
    }),
    __TAURI_INTERNALS__: { invoke: async () => 1, transformCallback: () => 1 },
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
  };
  const { Broker } = await server.ssrLoadModule("/src/ai/broker.ts");
  const { watchChanges } = await server.ssrLoadModule("/src/ai/dataChanges.ts");
  const subscription = watchChanges("board", 1, change => notifications.push(...change.affectedIds));
  await subscription.ready;
  const { commands } = await server.ssrLoadModule("/src/bindings.ts");
  let seq = 0;
  commands.agentRequest = async input => {
    const { op, value } = JSON.parse(input);
    if (op === "status") return JSON.stringify({ enabled: true, profile: "p", providers: [provider] });
    if (op === "stage") {
      tickets.set(String(++seq), value);
      return JSON.stringify(String(seq));
    }
    if (op === "commit") {
      const effect = tickets.get(value);
      assert.equal(effect.undoable, false);
      assert.equal(effect.before, saved);
      saved = effect.after;
      tickets.delete(value);
      return JSON.stringify({ token: null, change: { pluginId: "board", revision: 1, changeId: value,
        documents: {}, affectedIds: effect.affectedIds, changeType: effect.changeType } });
    }
    if (op === "cancel") tickets.delete(value);
    return "null";
  };
  const broker = new Broker();
  const { port1, port2 } = new MessageChannel();
  t.after(async () => {
    subscription.stop();
    broker.dispose();
    port2.close();
    await new Promise(resolve => setImmediate(resolve));
    delete globalThis.window;
  });
  broker.attach(port1);
  const request = message => new Promise(resolve => {
    port2.onmessage = ({ data }) => resolve(data.value);
    port2.postMessage(message);
  });
  await request({ type: "list" });
  const calls = [...saved].map(id => ({ name: "board__remove", args: JSON.stringify({ id }) }));
  const result = await request({ type: "execute", calls });
  assert.equal(reviews.length, 2);
  assert.equal(reviews[0].danger, true);
  assert.equal(reviews[0].entries.length, 4);
  assert.deepEqual(reviews[0].entries[0], {
    providerName: "Board", label: "Board · a", detail: "Remove a", review: undefined, changeType: "delete",
  });
  assert.deepEqual(reviews[0].entries[2].review.warnings, []);
  assert.deepEqual(reviews[1].entries[0].review.warnings, ["Also removes a link"]);
  assert.deepEqual(result.map(r => !!r.value?.applied), [false, true, false, true]);
  assert.doesNotMatch(JSON.stringify(result), /warnings|Also removes a link/);
  assert.deepEqual(notifications, ["b", "d"]);
  assert.equal(saved, "ac");
  assert.equal(tickets.size, 0);
});

test("widget cleanup handles cancellation, deadlines, unreadable replies and failed startup", async t => {
  const server = await fixture(t);
  const { runWidget } = await server.ssrLoadModule("/src/widgets/worker.ts");
  const input = { plugin: "fixture", spec: {id: "card"}, code: "" };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const revoke = t.mock.method(URL, "revokeObjectURL");
  let worker;
  globalThis.window = globalThis;
  globalThis.Worker = class {
    stopped = 0;
    constructor() { worker = this; }
    postMessage() {}
    terminate() { this.stopped++; }
  };
  t.after(() => { delete globalThis.Worker; delete globalThis.window; });
  for (const reason of ["abort", "timeout", "invalid"]) {
    const controller = new AbortController();
    const result = runWidget(input, controller.signal);
    if (reason === "abort") controller.abort();
    if (reason === "timeout") t.mock.timers.tick(3500);
    if (reason === "invalid") worker.onmessageerror();
    await assert.rejects(result, /unavailable/);
    t.mock.timers.tick(3500);
    assert.equal(worker.stopped, 1);
    assert.equal(worker.onmessage, null);
  }
  const save = runWidget(input, new AbortController().signal, "one");
  worker.onmessage({ data: { type: "beam.widget.result", record: "saved" } });
  assert.equal(await save, "saved");
  assert.equal(worker.stopped, 1);
  globalThis.Worker = class { constructor() { throw Error("startup failed"); } };
  await assert.rejects(runWidget(input, new AbortController().signal), /startup failed/);
  assert.equal(revoke.mock.callCount(), 5);
});

test("widget actions share a row and remain individually searchable", async t => {
  const server = await fixture(t);
  const { panelRows } = await server.ssrLoadModule("/src/ActionPanel.tsx");
  const actions = ["Overview", "Activity"].flatMap((title, i) => {
    const widget = { title, visibility_id: "visible" + i, pin_id: "pin" + i };
    return [
      { widget, id: widget.visibility_id, label: (i ? "Show " : "Hide ") + title + " Widget" },
      { widget, id: widget.pin_id, label: "Pin " + title + " Widget on Top" },
    ];
  });
  for (const query of ["", "widgets"]) {
    assert.deepEqual(panelRows(actions, query).map(row => [row.id, row.pin.id]),
      [["visible0", "pin0"], ["visible1", "pin1"]]);
  }
  assert.equal(panelRows(actions, "overview")[0].pin, actions[1]);
  assert.deepEqual(panelRows(actions, "pin"), [actions[1], actions[3]]);
  assert.deepEqual(panelRows(actions, "hide"), [actions[0]]);
  assert.deepEqual(panelRows(actions, "show"), [actions[2]]);
  assert.deepEqual(panelRows(actions.slice(1), "")[0], actions[1]);
});

test("launcher shortcuts and Actions use the same result and respect pending searches", async t => {
  const server = await fixture(t);
  const { launcherActions } = await server.ssrLoadModule("/src/launcherActions.ts");
  const { runBoundAction } = await server.ssrLoadModule("/src/shortcuts.ts");
  const { WINDOWS_LAUNCHER_SHORTCUTS: shortcuts } = await server.ssrLoadModule("/src/bindings.ts");
  const calls = [];
  const item = { name: "Example", path: "/fixture", category: "text" };
  const context = {
    query: "example", favorites: new Set(), widgets: [], shortcuts, item,
    open: (action, row) => calls.push([action, row.path]), copy: text => calls.push(["copy", text]),
    web: () => calls.push(["web"]), preview: row => calls.push(["preview", row.path]),
  };
  const key = (code, extra = {}) => ({ code, key: code, ctrlKey: true, shiftKey: true, altKey: false, metaKey: false,
    preventDefault() {}, stopPropagation() {}, ...extra });
  const actions = launcherActions(context);
  for (const [id, event] of [
    ["reveal", key("KeyR")], ["open-in-terminal", key("KeyT")], ["copy-path", key("KeyC")],
    ["preview", key("Space", { ctrlKey: false })], ["search-web", key("Enter", { shiftKey: false })],
  ]) {
    calls.length = 0;
    actions.find(a => a.id === id).run();
    assert.ok(runBoundAction(event, actions));
    assert.ok(runBoundAction({ ...event, repeat: true }, actions));
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1], calls[0]);
  }
  assert.deepEqual(launcherActions({ ...context, item: undefined }).map(a => a.id), ["search-web"]);
  const app = launcherActions({ ...context, item: { ...item, category: "app" } });
  assert.ok(!app.some(a => a.id === "preview" || a.id === "open-in-terminal"));
  const video = launcherActions({ ...context, item: { name: "Demo.mp4", path: "/Demo.mp4", category: "video" } });
  assert.ok(video.some(a => a.id === "open"));
  assert.ok(!video.some(a => a.id === "preview"));
  const gif = launcherActions({ ...context, item: { name: "Demo.gif", path: "/Demo.gif", category: "image" } });
  assert.ok(gif.some(a => a.id === "preview"));
  const command = { kind: "command", plugin: "fixture", id: "beam.fixture/widget/test/pin", actions: [{ id: "run", label: "Toggle" }] };
  const menu = launcherActions({ ...context, item: command, widgets: [{ id: command.id, label: "Pin", run: assert.fail }],
    run: (row, action) => calls.push([row.id, action]) });
  assert.equal(menu.filter(a => a.label === "Pin").length, 1);
  menu[0].run();
  assert.deepEqual(calls.at(-1), [command.id, "run"]);
});
