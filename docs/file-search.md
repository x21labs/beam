# File search and previews

You made a chart yesterday. It was a PNG, probably in Downloads. Open Beam and try `ext:png modified:yesterday`. Add `in:downloads` if the list is long.

## Filter your results

Combine keywords and filters in any order. Beam searches file names and paths within the folders and file types you have enabled.

Try `wthr` or the initials `wr` for `WeatherReport.md`. Use a space to search for a folder and file together, such as `weather observations` for `Weather Station/observations.csv`.

| Query | What it finds |
| --- | --- |
| `invoice ext:pdf in:downloads` | PDFs matching “invoice” in Downloads |
| `type:image modified:today` | Images changed today |
| `type:folder projects` | Folders matching “projects” |
| `in:documents/reports modified:yesterday` | Items changed yesterday under Documents/Reports |
| `budget ext:xlsx ext:csv` | Spreadsheets matching “budget” with either extension |

For `type:` use `app`, `folder`, `file`, `document`, `text`, `image`, `audio`, `video` or `archive`.

Use `modified:today`, `modified:yesterday` or a local date such as `modified:2026-01-15`. The date refers to the last change to the file. Folder filters match a parent folder name or a slash-separated path.

## Preview a file

Press **Shift+Space** on a selected file or choose **Actions → Preview**. After moving the selection with the arrow keys, **Space** also works. Use **Space** or **Esc** to return or **Enter** to open the file in its usual app.

Beam shows the first 128 KiB of UTF-8 text or code, including Markdown source. It can preview PDFs and common images up to 16 MiB. In a PDF, use the page arrows to move through the document.

The Videos filter finds video files, including MP4. Press **Enter** to open a video in your default player. Beam has no built-in video player.

## Find the containing folder

Press **Command+K** on Mac or **Ctrl+K** on Windows to open Actions. Type `reveal` to locate the file in Finder or File Explorer. You can also copy its path or open a terminal in the containing folder.

## Add a search folder

Type `search scope` in Beam. By default Beam includes Desktop, Documents, Downloads, Pictures, Music and Videos (Movies on macOS) where available. Adding a folder includes its subfolders.

Choose **Add Folder** or the pencil beside a path. Browse or paste a path and save it. On Windows, choose **Browse Roaming** to locate an app’s downloads or paste a path such as `%APPDATA%\MyApp\Downloads`. Replace MyApp with the app’s folder name.

## Why is a file missing?

1. Check that Beam watches the folder containing the file.
2. In **Result Types**, enable the file category or add the extension, such as `.blend`.
3. Remove filters and search for a distinctive part of the file name. If the file still doesn’t appear, use **Refresh** to rescan.

See [Search Scope and history](configuration.md#choose-folders-and-file-types) for more settings.
