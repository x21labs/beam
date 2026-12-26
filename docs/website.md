# Beam website

The site at `beam.x21labs.com` is a Next.js App Router static export in `apps/website`. It uses Radix Tabs and the neutral x21labs palette. During deployment, `apps/website/scripts/stage-release-assets.mjs` mirrors the latest published GitHub Release installers into `apps/website/out/downloads/<tag>/` along with `/downloads/latest.json` and `/downloads/latest/<platform>` redirects so visitors download directly from Cloudflare Pages' global CDN (falling back to GitHub Releases in local dev or if the CDN manifest is unavailable). The latest redirects use `no-store`. Only versioned installer files have a one-year immutable cache lifetime. Installer links include the GitHub asset ID as a revision query parameter so replacement builds get a fresh browser cache entry. Staging verifies each installer against its published SHA-256 digest when available. The same deploy runs `apps/website/scripts/stage-plugin-assets.mjs` to publish `/plugins/catalog.json` and versioned `/plugins/<id>/v<version>/<id>.beam-plugin` packages, with detail pages under `/plugins` and Install CTAs that open `beam://plugin/install?id=<id>`.

Platform detection updates the hero download button’s label, icon, and direct installer link; the navbar download button stays compact with just the detected OS icon and `Download`. When the Mac processor is unknown, both buttons lead to the Download section so visitors can choose Apple silicon or Intel. The site displays the latest release version in both the hero and Download section, and all installer choices remain available.

## Product pages and search visibility

The shared header links to the [installation guide](https://beam.x21labs.com/docs/install) above the navigation. Downloads and the installation FAQ link to the same guide. Keep its security warnings aligned with the signing status of each release.

The [homepage](https://beam.x21labs.com/) explains Beam’s desktop search, supported platforms, default shortcuts, built-in commands and offline behavior. Lead with a recognizable moment, such as looking up a figure while writing. Keep the platform and product category visible next to the headline. Use precise, descriptive titles for search results and keep examples specific to released features. Check installer targets against the desktop workflow and query examples against the [filter parser](../src-tauri/src/core/filters.rs). The [file search guide](https://beam.x21labs.com/docs/file-search) covers practical searches and troubleshooting. Plugin details come from each published package.

Use the [shared page metadata](../apps/website/lib/site.ts) for the title, description, canonical URL and link previews on each page. The homepage describes Beam as a software application in JSON-LD. Its feature list and FAQ answers come from the same data as the visible text.

After adding a page, link to it from related content and include it in [sitemap.ts](../apps/website/app/sitemap.ts). Plugin pages enter and leave the sitemap automatically with the catalog. After a static build, check `out/robots.txt`, `out/sitemap.xml` and the canonical URL in each exported HTML file. The sitemap lists public pages only.

## Website languages

English uses the existing URLs. The homepage, plugin directory and plugin details also have Simplified Chinese versions under [`/zh-CN`](https://beam.x21labs.com/zh-CN). The header switches between equivalent pages and preserves the query and section anchor. Documentation and guides stay in English.

Both sets of routes use the same components. Add Beam interface text to [the Chinese dictionary](../apps/website/lib/zh-CN.ts) using the English text as the key. Use [`translator` and `localizedPath`](../apps/website/lib/i18n.ts) for copy and product links. Keep commands, plugin names, descriptions, examples, widget titles and screenshots as supplied by each package. Localize Beam’s captions, controls and accessibility text while reusing the original media. Installer links and catalog URLs are shared across languages.

## Documentation

The [documentation hub](https://beam.x21labs.com/docs) uses Markdown from this directory. To add a guide, register its slug, title, description and group in [documentation.ts](../apps/website/lib/documentation.ts). Use a single page title, descriptive second-level headings and relative Markdown links so the same article works on GitHub. The static build generates the sidebar, page outlines, previous and next links, sitemap entries and the section search index at `/docs/search.json`.

The original `/guides/install`, `/guides/file-search` and `/guides/build-a-plugin` routes render the same articles with canonical URLs under `/docs`. Keep shared section anchors stable for bookmarks. Check the interactive greeting and platform shortcuts when updating those guides.

## Visual design

Use the shared off-white canvas, near-black text, and thin gray rules across the site. Use charcoal backgrounds, silver highlights and neutral gray controls across all demo videos, posters and player frames. Preserve the original colors of app icons, documents and color samples. Align the header, hero, Beam AI showcase, examples, 6-card highlights, interactive keyboard shortcuts (`ShortcutsSection` with macOS/Windows toggle), responsive searchable Settings overview (`SettingsOverview`), downloads, and product FAQ (`FaqSection` covering installation, the first-run tour, startup, offline use, AI and search) to the same content width. Below 880 px and on touch devices without hover, the header puts Features, Beam AI, Plugins, Docs, Shortcuts, FAQ, GitHub and Download in a hamburger menu. Keep the language switcher visible alongside the menu on translated pages. The hero links to **Watch Beam AI** beside the download button. On mobile, the video link becomes the primary action. Escape returns focus to the menu button. The 24-second [hero tour](https://beam.x21labs.com/launcher/beam-demo.mp4) follows a list from an @ mention in Quick AI through review and a plugin handoff to completing a task in a desktop widget. Reopening the list shows the change.

Capture the current launcher on a simple dark gradient without a menu bar or background windows as smooth 60 fps videos (`webm` + `mp4`) paired with full-frame WebP posters. The hero recording is `1200×760`. The six example videos are `1200×640`. Pair a vertical list of tasks with a single video on the right in a 35/65 split. Expand the selected description under its title. Below 900 px, place the video above the list. Use the up and down arrows to switch tasks or swipe across the video. Hover, focus and a hidden browser tab pause automatic switching. Playback resumes when the video returns to view unless the visitor paused it. Pause stops both playback and automatic switching. Reduced motion starts on a static poster and allows manual playback.

Place [Beam AI](../apps/website/components/ai-showcase.tsx) immediately below the hero. The three silent, 1440×800 clips follow a trail guide project from a public checklist and linked print schedule to approving two tasks and opening the updated calendar from chat. Record the current Beam interface and packaged plugin workers with isolated sample storage, page content and scripted model replies. Keep the review step visible and show the saved result after each action. Use sample files and an isolated clipboard for launcher recordings. Keep [chapter IDs, captions and text alternatives](../apps/website/lib/ai-demos.ts) in sync with `public/ai/<id>.webm`, `<id>.mp4` and `<id>-poster.webp`. **Try the review** runs a local sample without connecting to a model. Explain that Beam reads public HTTPS pages independently of plugin tools.

The [walkthrough](../apps/website/lib/examples.ts) starts with two desktop widgets moving and updating together. The recordings simulate native window placement and movement while the launcher and widgets share the same sample task data. Other clips show rescheduling a saved item with Quick AI, paging through a filtered PDF, finding a Markdown note, copying a path and pinning a saved command.

Use each example ID for the MP4, WebM and WebP filenames. The page uses these same entries for its search metadata. Only the selected example loads its video. [Shared playback controls](../apps/website/components/use-demo-video.ts) pause demos offscreen or in a hidden tab. The hero and examples support fullscreen playback with native controls. Reduced motion starts on a poster and disables automatic chapter changes. Keep the launcher and task review GIFs in `docs/media` aligned with their videos. Keep website icons synced with `src-tauri/icons/icon.png`.

Use the same two-column layout as Downloads for the homepage Plugins section. Pair a short introduction and **Browse plugins** link with up to three catalog entries using their catalog artwork or manifest glyphs. Keep screenshots on the detail pages. The [directory](https://beam.x21labs.com/plugins) lists all downloadable plugins alphabetically and filters them locally by name, description, command, widget or capability. Show widget titles and descriptions and saved command support from the validated package manifest. Each row links to a detail page where visitors can install the plugin in Beam or download its versioned archive. Update screenshots, examples and captions in the plugin package.

The [first plugin walkthrough](https://beam.x21labs.com/docs/build-a-plugin) includes an interactive illustration of the generator’s greeting command. It runs locally in the page. When the [generator template](https://github.com/x21labs/beam-plugins/tree/main/tools/create-beam-plugin/template) changes, check the walkthrough, demo and [developer reference](plugin-developer-guide.md) together.

## Local development

Install dependencies from the Beam repository root with `pnpm install --frozen-lockfile`. Then run the website on [localhost:3000](http://localhost:3000).

```sh
cd apps/website
pnpm dev
```

You can also run `npm run dev` in that folder or `pnpm --filter @x21labs/beam-site dev` from the repository root. The dev server uses the published Beam catalog by default. It checks archive hashes and reuses matching downloads. If the catalog is unavailable, startup fails. Set `BEAM_PLUGINS_DIR` to use local packages.

### Preview unpublished plugins

1. Run `pnpm install --frozen-lockfile` and `pnpm build` in a trusted [beam-plugins checkout](https://github.com/x21labs/beam-plugins).
2. In `apps/website`, copy `.env.example` to `.env.local` if you don't already have one. Set `BEAM_PLUGINS_DIR` in `.env.local` to the checkout's `plugins/` directory. Use an absolute path or a path relative to the Beam repository root. Shell variables take precedence over the file.
3. Run `pnpm dev` in `apps/website`. Restart the server after changing the directory or rebuilding plugins. Clear the variable to return to the published catalog.
4. To test installation, run `pnpm tauri dev` in the Beam root alongside the site. In the debug app, open **Settings → Plugins → Registry** and set the URL to `http://localhost:3000/plugins/catalog.json`. Choose **Install in Beam** on a [local plugin page](http://localhost:3000/plugins). Clear the registry URL to restore the public catalog.

Static builds require `BEAM_PLUGINS_DIR`. CI supplies it automatically. With the variable configured, run `pnpm --filter @x21labs/beam-site build` from the Beam root to export the site to `apps/website/out`. The generated `public/plugins/` and `public/plugin-previews/` folders are replaced after successful staging.

## Cloudflare setup

1. Create a separate Cloudflare Pages Direct Upload project named `beam`, with `main` as its production branch.
2. In the Pages project’s Custom domains settings, attach `beam.x21labs.com`. If Cloudflare prompts for a DNS record, add a CNAME from `beam` to `beam-9x9.pages.dev` in the `x21labs.com` zone, then select **Check DNS records** in Pages to start certificate validation.
3. Add `CLOUDFLARE_ACCOUNT_ID` and a Cloudflare API token with account-scoped Cloudflare Pages Edit access as `CLOUDFLARE_API_TOKEN` to the repository’s `website-production` GitHub environment.

## Publish the website

A push to `main` on `x21labs/beam` that changes site content, shared gallery code, documentation or build inputs automatically builds, stages the latest release installers, and deploys the website to Cloudflare Pages via [.github/workflows/website.yml](../.github/workflows/website.yml) (workflow jobs are guarded to `x21labs/beam` so forks do not run deployments). Completing the `Build and release Beam` desktop workflow also triggers a website redeploy automatically so new releases are mirrored to the CDN right away. Versioned `site-v*` tags and manual `workflow_dispatch` runs are also supported.

```sh
git tag -a site-v0.2.0 -m "Beam website v0.2.0"
git push upstream site-v0.2.0
```

The website workflow builds and deploys the tagged commit. Desktop installer releases continue to use `v` tags. To roll back the site, promote an earlier production deployment from Cloudflare Pages, then ship the correction with a new website tag.

## Plugin pages

The site publishes one registry at `/plugins/catalog.json` and one versioned `.beam-plugin` file per package release. Production staging retains previously pinned release archives when a newer plugin version is published.

Pushes to `main` that change `plugins/**`, the build scripts, dependencies, lockfile or workspace configuration in [x21labs/beam-plugins](https://github.com/x21labs/beam-plugins) trigger [Publish Beam plugins](https://github.com/x21labs/beam-plugins/actions/workflows/publish-plugins.yml). After the plugin checks pass, this requests a run of [Deploy Beam website](https://github.com/x21labs/beam/actions/workflows/website.yml) on Beam’s `main` branch. A separate job checks out the latest upstream plugin `main`, runs a frozen install, tests and builds the packages without deployment credentials. The deployment job receives the checkout SHA, plugin archives and any sibling `icon.webp` files. The site validates each static 128×128 WebP (up to 24 KiB), publishes it at `/plugins/<id>/icon.webp` and includes its base64 bytes as `iconWebp` in the catalog. The site prefers artwork declared by `iconFile` inside the archive. Changing embedded artwork requires a version bump after publication. Catalog-only images can change independently of the package checksum. The existing production concurrency group serializes deployments.

Store `BEAM_WEBSITE_DISPATCH_TOKEN` in the plugin repository as an Actions secret. Use a fine-grained token owned by `x21labs` limited to `x21labs/beam` with **Actions → Read and write**. Cloudflare credentials stay in the Beam deployment workflow. If the request fails, check the secret and retry **Publish Beam plugins** on `main`. If the website build fails, inspect the Beam workflow logs. Validation, packaging, and installer staging must succeed before Cloudflare receives the export.

Plugin detail pages share their screenshot gallery with desktop Settings. The website build copies the preview images referenced by each plugin’s showcase into the exported site under `/plugin-previews/`.

The homepage distinguishes built-in features from optional downloads. The interactive Beam AI example runs entirely in the browser using sample tasks. The catalog derives AI tool support from the validated manifest’s `tools` flag. The Plugins directory lists every package in the generated registry and links to the developer guide.

The site derives every page from the same generated catalog. Production checks versions against the live catalog before deploying. A network failure or invalid archive stops publication. Compare the catalog’s `revision` to the plugin commit and each `sha256` with the downloaded file.
