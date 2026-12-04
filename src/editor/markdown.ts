// README розширень: markdown → безпечний HTML з правильними посиланнями на GitHub.
import DOMPurify from "dompurify";
import { marked } from "marked";

const isAbsolute = (url: string) => /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(url);

/** "https://github.com/owner/repo" → "owner/repo" */
function githubPath(repository: string | null) {
  return repository
    ?.trim()
    .replace(/\/+$/, "")
    .replace(/\.git$/, "")
    .match(/^https:\/\/github\.com\/([^/]+\/[^/]+)$/)?.[1];
}

export function renderReadme(markdown: string, repository: string | null) {
  const html = DOMPurify.sanitize(marked.parse(markdown, { async: false, gfm: true }));
  const repo = githubPath(repository);
  if (!repo) return html;

  // відносні картинки й посилання в README вказують на файли репозиторію
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const img of doc.querySelectorAll("img")) {
    const src = img.getAttribute("src");
    if (src && !isAbsolute(src)) img.src = `https://raw.githubusercontent.com/${repo}/HEAD/${src.replace(/^\.?\//, "")}`;
  }
  for (const a of doc.querySelectorAll("a")) {
    const href = a.getAttribute("href");
    if (href && !isAbsolute(href)) a.href = `https://github.com/${repo}/blob/HEAD/${href.replace(/^\.?\//, "")}`;
  }
  return doc.body.innerHTML;
}
