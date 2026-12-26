# Develop Beam

Use this guide to change the desktop launcher, native search or website. If you want to add a command that works in an installed copy of Beam, start with [Build your first plugin](build-a-plugin.md).

## Set up your machine

Use Node.js 24, pnpm 12.28.0 and stable Rust. Install the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for macOS or Windows. Check the pinned package manager in [package.json](../package.json) if you switch branches.

```sh
git clone https://github.com/x21labs/beam.git
cd beam
pnpm install --frozen-lockfile
pnpm tauri dev
```

The first native build can take a while. When Beam opens, type an app name, check that results appear and open Settings from the menu bar or tray. A checkout of the plugin catalog is optional.

## Find the right code

| Area | Starting point |
| --- | --- |
| Launcher, results and keyboard behavior | [src/App.tsx](../src/App.tsx) |
| Settings and search scope | [Settings shell](../src/Preferences.tsx) and [pages](../src/preferences) |
| Native commands and windows | [src-tauri/src/lib.rs](../src-tauri/src/lib.rs) |
| Search, filtering and ranking | [src-tauri/src/core](../src-tauri/src/core) |
| Plugin runtime and views | [src/plugins](../src/plugins) |
| Plugin SDK and manifest types | [packages/plugin-sdk](../packages/plugin-sdk) |
| Website and documentation | [apps/website](../apps/website) and [docs](../docs) |

Read the [architecture guide](architecture.md) for the boundary between React, Rust, SQLite and plugin workers. Keep optional plugin commands and examples in the [plugin repository](https://github.com/x21labs/beam-plugins). The host discovers plugin capabilities from manifest metadata.

## Change a native command

When the Rust command interface changes, regenerate the TypeScript bindings from the repository root. Review the change to `src/bindings.ts` and update the caller.

```sh
cargo run --manifest-path src-tauri/Cargo.toml -- --export-bindings
```

## Run the checks

Run the checks for the areas you changed from the repository root. The frontend build checks TypeScript and produces the desktop web assets. Rust tests exercise native behavior.

```sh
pnpm build
node --test tests/*.test.mjs
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

To check optional date-time fields on macOS, run `pnpm dev` and open the [date-time regression check](http://127.0.0.1:2326/tests/fixtures/dateTimeInput.html) in Safari. It should show **Passed** after activating and clearing the picker twice. This checks native form validation in WebKit.

On macOS, run `cargo run --locked --manifest-path src-tauri/Cargo.toml --example chat_panel_close` to exercise the native close button with a blank WebView. The check cancels the first close, then closes, reopens and closes again. It runs separately because AppKit needs the process main thread.

To check macOS Spaces, close the separate Beam AI window, put another app such as Alacritty in full screen and summon Beam with **Option+Space**. Open Beam AI inline, type a draft without sending it and choose **↗ Open in Separate Window**. After the launcher closes, check that the original full-screen app stays behind the chat and that typing continues in the unsent draft. Clear the test draft, click the red close button, then use **Option+Space** to confirm Beam is still running and expand again. Repeat on a regular desktop and with an existing chat window on another Space. The chat should be visible without manually switching Spaces.

For SDK work, build and test the package.

```sh
pnpm --filter @x21labs/beam-plugin-sdk build
pnpm --filter @x21labs/beam-plugin-sdk test
```

Use `pnpm tauri build` to create an installer for the host platform. See the [release process](releases.md) for version and packaging details.

## Local performance checks

Run the ignored native benchmarks on an idle machine. They use synthetic profiles and indexes. The command test reports the median and 95th percentile over 30 samples after three warmups. Its startup interval covers opening SQLite, loading the registry, creating the index and ranking the first command. Command lookup timings exclude the database read and UI rendering. The mixed pins test measures just the SQLite query and decoding for 50 file pins and 50 command pins.

```sh
cargo test --release --locked --manifest-path src-tauri/Cargo.toml --lib latency -- --ignored --nocapture --test-threads 1
```

For the UI check, build with `pnpm build` and use a local Chrome installation. Install Playwright Core in a temporary directory or set `NODE_PATH` to an existing installation’s `node_modules`.

```sh
bench_dir=$(mktemp -d)
npm install --prefix "$bench_dir" --no-save playwright-core@1.66.1
NODE_PATH="$bench_dir/node_modules" node scripts/benchmark-ui.mjs
```

The [UI benchmark](../scripts/benchmark-ui.mjs) uses disposable browser contexts, synthetic native responses and real workers. It measures navigation to the first synthetic result, JavaScript heap after garbage collection, active workers and registered callbacks. Set `BEAM_BENCH_CYCLES=100` for a longer session. It checks that closing a plugin returns workers and callbacks to baseline and that idle widgets release their workers. Compare runs on the same machine. These measurements exclude native process memory and OS launch time. Neither benchmark runs in GitHub Actions.

## Work on the website

```sh
pnpm --filter @x21labs/beam-site dev
```

Open [localhost:3000](http://localhost:3000). Development uses the published plugin catalog by default. For a static build, point `BEAM_PLUGINS_DIR` at a built catalog’s `plugins` directory and run `pnpm --filter @x21labs/beam-site build`. See the [website guide](website.md#local-development) for local plugin previews and deployment.

## Contribute a change

1. Fork [x21labs/beam](https://github.com/x21labs/beam) and create a branch for one change. If you cloned upstream directly, add your fork as a separate remote.
2. Reproduce the behavior, make the change and update the relevant documentation. Include a focused test for fixes when practical.
3. Open a pull request against `main`. Describe the behavior, the operating systems you checked and the commands you ran. Include before and after screenshots for UI changes.

To report a bug, [open an issue](https://github.com/x21labs/beam/issues/new) with your Beam version, OS, steps to reproduce, expected result and actual result. Remove private paths and personal data from examples.
