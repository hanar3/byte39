# byte39

Static website for Vitor Moreno’s independent engineering and applied research studio.

## Add an article

Create a Markdown file in `src/research/`. The filename becomes its URL.
For example, `my-post.md` builds to `/research/my-post.html`.

```markdown
---
title: My next article
description: A short summary for the homepage and page metadata.
date: 2026-12-01
---

Start writing here. Use level-two headings for sections.

~~~rust
fn main() {
    println!("Hello, byte39!");
}
~~~
```

Only `title` and `description` are required. Set `date` to sort posts newest
first, or leave it out to list the post after dated entries. Optional
`category` and `author` fields default to Engineering notes and Vitor Moreno.
Fenced code blocks, tables, and lists use the shared article styles.

## Build and preview

```sh
npm ci
npm run build
python3 -m http.server 4320 --directory dist
```

The build generates the article pages and homepage listing, then compiles
Tailwind. Rebuild after editing an article. Deploy the generated `dist` directory
through the existing Sites workflow. Edit `src/index.html` for homepage layout,
`src/article.html` for the shared article layout, and `src/site.css` for styles.
