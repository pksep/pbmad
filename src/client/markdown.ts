import { marked } from 'marked';

marked.use({ gfm: true, breaks: false });

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const BLOCKED_TAGS = new Set(['script', 'iframe', 'object', 'embed', 'link', 'style', 'meta', 'form']);

export function renderMarkdown(source: string): string {
  const body = source.replace(FRONTMATTER_PATTERN, '');
  const html = marked.parse(body, { async: false });

  return sanitize(html);
}

function sanitize(html: string): string {
  const template = document.createElement('template');

  template.innerHTML = html;

  for (const node of Array.from(template.content.querySelectorAll('*'))) {
    if (BLOCKED_TAGS.has(node.tagName.toLowerCase())) {
      node.remove();

      continue;
    }

    for (const attribute of Array.from(node.attributes)) {
      const name = attribute.name.toLowerCase();
      const value = attribute.value.trim().toLowerCase();
      const isScriptUrl = (name === 'href' || name === 'src') && value.startsWith('javascript:');

      if (name.startsWith('on') || isScriptUrl) {
        node.removeAttribute(attribute.name);
      }
    }
  }

  return template.innerHTML;
}
