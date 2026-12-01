# byte39

Static website for Vitor Moreno’s independent engineering and applied research studio.

Serve the site locally with `python3 -m http.server 4320 --directory dist`.
The homepage lives in `dist/index.html`. Add writing to `dist/notes/` and link
to it from the Writing section. The theme follows the system setting and lets
readers store a light or dark preference.

Styles use Tailwind CSS. Run `npm ci` once, then `npm run build` after changing
utility classes in the HTML or the light and dark palettes in `src/site.css`.
The build writes the static stylesheet to `dist/site.css`.
