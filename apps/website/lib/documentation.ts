interface Topic { slug: string; title: string; description: string; file?: string }

export const docGroups: {title: string; pages: Topic[]}[] = [
  {
    title: "Get started",
    pages: [
      { slug: "quickstart", title: "Quickstart", description: "Try the first-run tour, launch an app and choose which folders to search." },
      { slug: "install", title: "Installation", description: "Install or update Beam on macOS and Windows and understand security prompts." },
    ],
  },
  {
    title: "Use Beam",
    pages: [
      { slug: "using-beam", title: "Using the launcher", description: "Open results, use Actions, pin favorites and search the web." },
      { slug: "file-search", title: "File search and previews", description: "Filter by folder, date or file type and preview a result before opening it." },
      { slug: "shortcuts", title: "Keyboard shortcuts", description: "Look up default shortcuts on macOS and Windows." },
      { slug: "configuration", title: "Configuration", description: "Set hotkeys, choose folders, adjust appearance and manage search history." },
      { slug: "ai-chat", title: "Beam AI", description: "Connect a model, read webpages, attach files and review plugin changes." },
      { slug: "plugins", title: "Plugins and commands", description: "Install plugins, pin saved commands, manage desktop widgets and control live search." },
      { slug: "faq", title: "FAQ and troubleshooting", description: "Resolve shortcut, search and installation issues and learn what works offline." },
    ],
  },
  {
    title: "Build plugins",
    pages: [
      { slug: "build-a-plugin", title: "Build your first plugin", description: "Create a working TypeScript command and try it in your installed copy of Beam." },
      { slug: "sdk", title: "SDK guide", description: "Learn how commands, views, events and permissions fit together." },
      { slug: "plugin-reference", title: "Plugin reference", description: "Look up manifest fields, permissions, API examples and compatibility.", file: "plugin-developer-guide.md" },
    ],
  },
  {
    title: "Contribute",
    pages: [
      { slug: "development", title: "Develop Beam", description: "Run Beam from source, test your changes and contribute to the project." },
      { slug: "architecture", title: "Architecture", description: "Trace a search through React, the Tauri host, Rust indexing and SQLite." },
    ],
  },
];

export const docPages = docGroups.flatMap(group => group.pages.map(page => ({
  ...page,
  file: page.file ?? page.slug + ".md",
  path: "/docs/" + page.slug,
  group: group.title,
})));

export type DocPage = (typeof docPages)[number];
export type SearchEntry = { page: string; title: string; href: string; text: string };
