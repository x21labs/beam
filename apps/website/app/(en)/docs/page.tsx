import { ArrowRight, Boxes, Code2, Download, Keyboard, Settings2, Terminal } from "lucide-react";
import { DocsShell } from "@/components/docs/shell";
import { docPages } from "@/lib/documentation";
import { pageMetadata, repository } from "@/lib/site";

export const metadata = pageMetadata("/docs", "Beam documentation",
  "Get started with Beam, configure search and shortcuts, build a TypeScript plugin or contribute to the desktop launcher.");

const topics = [
  ["install", Download], ["using-beam", Keyboard], ["configuration", Settings2],
  ["build-a-plugin", Boxes], ["sdk", Code2], ["development", Terminal],
] as const;

export default function Documentation() {
  return (
    <DocsShell>
      <header className="docs-heading">
        <h1>Beam documentation</h1>
        <p>Learn the launcher, configure your workspace or build a command of your own.</p>
      </header>
      <a className="docs-start" href="/docs/quickstart">
        <div>
          <h2>Quickstart <ArrowRight size={20} aria-hidden="true" /></h2>
          <p>Take the first-run tour, launch an app and find your first file.</p>
        </div>
        <div className="docs-keys" aria-hidden="true">
          <div><span>Mac</span><kbd>⌥</kbd><kbd>Space</kbd></div>
          <div><span>Windows</span><kbd>Alt</kbd><kbd>Space</kbd></div>
        </div>
      </a>
      <div className="docs-cards">
        {topics.map(([slug, Icon]) => {
          const page = docPages.find(item => item.slug === slug)!;
          return (
            <a key={slug} href={page.path}>
              <Icon size={21} strokeWidth={1.7} aria-hidden="true" />
              <h2>{page.title}</h2>
              <p>{page.description}</p>
            </a>
          );
        })}
      </div>
      <div className="docs-help">
        <h2>Need help?</h2>
        <p>Check the <a href="/docs/faq">FAQ and troubleshooting guide</a> or <a href={repository + "/issues"}>search issues on GitHub</a>.</p>
      </div>
    </DocsShell>
  );
}
