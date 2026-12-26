import type { Translator } from "./i18n";
import { AppWindow, FolderSearch, LayoutGrid, ListFilter, MessageSquareText, Star } from "lucide-react";

export const getExamples = (t: Translator) => [
  {
    id: "widgets",
    icon: LayoutGrid,
    title: t("Keep tasks on your desktop"),
    description: t("Select a plugin and open Actions. Turn on two widgets, move them together and check off a task. Both lists update."),
    alt: t("The Today and Upcoming widgets appear on the desktop and move as a stack. Completing a task updates both counts. View all opens the calendar."),
  },
  {
    id: "sidebar",
    icon: MessageSquareText,
    title: t("Reschedule with Beam AI"),
    description: t("Press ⌘J on Mac or Ctrl+J on Windows inside a supported plugin. Type @ to select a saved task, then ask for a new date and reminder."),
    alt: t("Beam AI finds “Approve the cover” through an @ mention. After approval, the calendar shows the task tomorrow with a 9 AM reminder."),
  },
  {
    id: "files",
    icon: FolderSearch,
    title: t("Find and preview a PDF"),
    description: t("Add “ext:pdf” to a filename search. Press Shift+Space and flip through the pages without leaving Beam."),
    alt: t("“brief ext:pdf” narrows four results to two PDFs. The preview opens the trail guide and shows the route checkpoints on page two."),
  },
  {
    id: "launch",
    icon: AppWindow,
    title: t("Search inside a notebook"),
    description: t("Type “note” to find apps, commands and files. Open the notes plugin and search for “print” to read the matching Markdown note."),
    alt: t("A launcher search opens a notebook. Searching for “print” reveals the Thursday deadline in the note preview."),
  },
  {
    id: "actions",
    icon: ListFilter,
    title: t("Copy a file path"),
    description: t("Select a file and open Actions with ⌘K on Mac or Ctrl+K on Windows. Type “copy” and choose Copy Path."),
    alt: t("The Actions menu filters to Copy Path and Copy Name. Beam copies the path to the project brief."),
  },
  {
    id: "favorites",
    icon: Star,
    title: t("Pin a saved command"),
    description: t("Find a link saved by a plugin and choose Pin to Favorites in Actions. It’s there the next time you open Beam with an empty search field."),
    alt: t("The saved Trail guide link appears at the top of Favorites after it’s pinned."),
  },
];
