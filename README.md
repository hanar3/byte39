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
npm run dev
```

Astro reloads the site as you edit. Run `npm run build` to generate the static
site in `dist/`, and `npm run preview` to serve that build locally. The existing
Sites deployment uses the generated build.

The homepage lives in `src/pages/index.astro`, the shared site layout in
`src/layouts/Site.astro`, and the article template in
`src/pages/research/[slug].astro`. Tailwind styles live in `src/site.css`, and
images and other static files go in `public/`.
