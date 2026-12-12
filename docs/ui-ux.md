# UI and UX

Beam’s identity centers on a dotless five-ray scattered light beam: full-color on a dark squircle for the [app icon](../src-tauri/icons/icon.png), a pure-alpha template glyph for the macOS menu bar ([trayTemplate@2x.png](../src-tauri/icons/trayTemplate@2x.png)), and a quiet, background-free muted mask inside the launcher search bar.

Beam’s default Dark theme uses calm neutral charcoal-gray surfaces with soft blue accents reserved for focus, selection indicators, and primary actions. Light uses clean neutral off-white surfaces with subtle gray contrast. System follows the OS appearance. The launcher search bar, results dropdown, and Actions popover share a unified translucent frosted-glass surface with hairline inset borders.

## Design tokens

The [stylesheet](../src/styles.css) is the source for theme values. The [native window](../src-tauri/tauri.conf.json) is transparent. The search bar, dropdown, and Actions menu provide their own translucent glass surfaces, hairline borders, and shadows.

| Dark theme role | Color |
| --- | --- |
| Window canvas | `#16171A` |
| Sidebar | `#191A1E` |
| Panel | `#1E2024` |
| Translucent launcher surface | `rgb(28 30 34 / 84%)` |
| Raised surface | `#27292F` |
| Primary text | `#F2F3F5` |
| Secondary text | `#989CA6` |
| Accent | `#8CB4F8` |
| Keyboard focus | `#A8C7FA` |
| Selected row | `#2D313A` |

Use the system sans-serif stack and Lucide icons. Use 6 px radii for keycaps, 9 px for controls and icon tiles, 10 px for rows, and 14 px for panels and the search field. The 696 px-wide window fits the visible content up to 472 px tall. Let long result and folder lists scroll within their panels. Truncate long paths visually and keep the full path available in the tooltip.

## Views and states

- **Search** opens automatically when Beam launches (unless started with `--background` / `--hidden`). Esc, the global shortcut, or clicking away hides it until the next summon. The empty state is a standalone translucent bar; the muted, background-free scattered-beam glyph anchors the left edge, and the Search scope button opens Settings at Search Scope. Typing expands the single unified frosted-glass shell downward (`launcher-shell`) with `All`, `Apps`, and `Files` scope pills, categorized result groups (`Applications`, `Folders`, `Documents`, `Text & Code`, `Images`, `Audio & Video`, `Archives`, `Other Files`) with item counts, single-line rows (icon, name, inline truncated parent path, and short category label), and a neutral selection highlight. A pinned **Web** row stays visible under the scrolling local results and offers **Search Web** (Google in the default browser) for the query, or **Open** when the query looks like a URL (`https://…` or `example.com`), with a `⌘↵` / `Ctrl+↵` hint.
- **Result icons** use the native app or folder artwork, or the default opener’s icon for a file. Show a question mark when artwork is unavailable. Icons are decorative, and their asynchronous loading leaves row dimensions and keyboard focus stable.
- **Settings** opens from the menu bar or tray in a spacious, resizable `840×640` window (`740×540` minimum) with a searchable sidebar and hairline-bordered cards. **General** pairs a sleek **Global** row (click the `<kbd>` shortcut field directly to open an opaque recording dialog with live held-modifier preview, `Esc` cancel, and confirmation toast, plus a compact reset icon) with the **In the launcher** shortcut reference and a **Show tutorial** control that replays the first-run guide. **Appearance** presents a three-column visual theme picker (Dark, Light, System) with mini search-bar previews. **Search Scope** groups a live Index Overview card (status pill and watched folder / app / file counts), a Result Types card (preset checkboxes, removable custom extension chips, and a **Search all file types** switch), and a Watched Folders card with **Add folder** and **Reset defaults**.
- **Tutorial** is a compact tip panel docked under the search field on first install (and when replayed from **Settings… → General → Show tutorial**). The search bar and results stay interactive so users can practice typing, navigating, and opening Actions while the tip advances (auto-advance on a typed query or when Actions opens). The final step points to **Settings…** in the menu bar or tray and to the folder button on the right of the search bar for Search Scope. **Skip** or **Done** marks the tour complete; `Esc` keeps normal launcher behavior. Hiding Beam mid-tour shows the tip again on the next summon.
- **Actions** is a searchable non-modal panel anchored above the footer. It shows the selected item’s name, grouped actions with icons and shortcut keycaps (`Open`, `Reveal in Finder`/`File Explorer`, `Open in Terminal` for files and folders, `Copy Path`, `Copy Name`, and `Search Scope…`), and a live `Search for actions…` filter input. Copying displays an inline toast in the subbar. A reindex that removes the item from the results dismisses the panel.
- **Feedback** distinguishes indexing, searching, empty results, and errors. Show errors above the footer in panels or as a compact alert in the collapsed bar. Give disabled controls a distinct style and respect reduced motion for progress indicators.

## Keyboard and focus

| Input | Behavior |
| --- | --- |
| Global shortcut | Summon Beam and select the current search text |
| ↑ / ↓ or Ctrl+P / Ctrl+N | Move the highlight with focus in the search field |
| Enter | Open the highlighted result |
| ⌘Enter / Ctrl+Enter | Search the current query in the default browser (Google), or open a typed URL |
| ⌘K / Ctrl+K | Toggle the highlighted result's searchable Actions panel |
| ⇧⌘R / Ctrl+Shift+R | Reveal the highlighted result in Finder / File Explorer |
| ⇧⌘C / Ctrl+Shift+C | Copy the highlighted result's full path |
| Escape | Close Actions, clear the query, hide Beam, or cancel shortcut recording |
| Click / double-click on a row | Highlight / open the result |

The search input exposes its expansion state, listbox, and active option to assistive technology. Keep the keyboard focus treatment distinct from a selected row. Return focus to the search input after dismissing Actions. Keep index status and errors available to assistive technology.

Use [Base UI Menu](https://base-ui.com/react/components/menu) for menu semantics and keyboard navigation. The [coss UI Command examples](https://coss.com/ui/docs/components/command) informed the compact layout and shortcut treatment.
