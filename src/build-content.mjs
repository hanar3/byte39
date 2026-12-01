import { mkdir, readdir, readFile, writeFile, unlink } from 'node:fs/promises';
import MarkdownIt from 'markdown-it';
import hljs from 'highlight.js';
import { parse } from 'yaml';

const escape = MarkdownIt().utils.escapeHtml;
const markdown = new MarkdownIt({
  highlight(code, language) {
    if (language && hljs.getLanguage(language)) {
      return hljs.highlight(code, { language }).value;
    }
    return '';
  },
});
markdown.renderer.rules.table_open = () => '<div class="table-scroll"><table>\n';
markdown.renderer.rules.table_close = () => '</table></div>\n';

const articleTemplate = await readFile('src/article.html', 'utf8');
const homeTemplate = await readFile('src/index.html', 'utf8');
const files = (await readdir('src/research')).filter(file => file.endsWith('.md')).sort().reverse();
const articles = [];

for (const file of files) {
  const slug = file.slice(0, -3);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new Error(`${file} must have a lowercase, hyphen-separated filename`);
  }

  const source = await readFile(`src/research/${file}`, 'utf8');
  const frontMatter = source.match(/^---\r?\n([\s\S]+?)\r?\n---\r?\n/);
  if (!frontMatter) throw new Error(`${file} is missing YAML front matter`);

  const { title, description, category = 'Engineering notes', author = 'Vitor Moreno', date } = parse(frontMatter[1]);
  for (const [key, value] of Object.entries({ title, description, category, author })) {
    if (typeof value !== 'string' || !value.trim()) {
      throw new Error(`${file} requires a non-empty ${key}`);
    }
  }
  if (date !== undefined && (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date))) {
    throw new Error(`${file} date must be YYYY-MM-DD`);
  }
  articles.push({ slug, title, description, category, author, date, body: markdown.render(source.slice(frontMatter[0].length)) });
}

articles.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
await mkdir('dist/research', { recursive: true });
const outputFiles = new Set(articles.map(({ slug }) => `${slug}.html`));
for (const file of await readdir('dist/research')) {
  if (file.endsWith('.html') && !outputFiles.has(file)) await unlink(`dist/research/${file}`);
}

for (const { slug, title, description, category, author, body } of articles) {
  const fields = { title: escape(title), description: escape(description), byline: escape(`${category} · ${author}`), body };
  const page = articleTemplate.replace(/{{(title|description|byline|body)}}/g, (_, field) => fields[field]);
  await writeFile(`dist/research/${slug}.html`, page);
}

const cards = articles.map(({ slug, title, description, category }) => `<article class="[&+article]:mt-[1.1rem] [&>p:last-child]:text-muted">
        <p class="font-mono text-sm leading-normal text-muted">${escape(category)}</p>
        <h3 class="my-[.2rem] text-xl leading-[1.35] font-bold tracking-[-.025em]"><a class="text-ink no-underline hover:text-link hover:underline" href="/research/${slug}.html">${escape(title)}</a></h3>
        <p>${escape(description)}</p>
      </article>`).join('\n      ');
await writeFile('dist/index.html', homeTemplate.replace('{{articles}}', () => cards));
