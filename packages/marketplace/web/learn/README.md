# OpenPencil classroom

The Chinese static classroom at `https://kushui.shop/portal-assets/learn/index.html` contains the manual
low-code CRM template lesson, visual plugin publishing lesson, and manual plugin-platform and classroom website lesson. It uses no
accounts. Playback progress stays in the current browser;
blocking local storage does not block playback. Videos include Chinese audio
and burned captions, with optional WebVTT tracks and downloadable SRT files.

Build from the workspace root:

```sh
bun run learn:build --media-dir /absolute/path/to/course-media
bun --filter @open-pencil/marketplace check:web
```

The static output is `packages/marketplace/web/learn/dist`. Omitting `--media-dir`
builds only the website; a deployment must also contain the separately stored
media. `courses.ts` records the final video byte lengths, SHA-256 hashes, exact
chapter offsets, and narration. Do not commit MP4s or generated media to Git.
The build versions script and stylesheet URLs by their content hash so cached assets match the current classroom HTML.

The “在线示例” section links to the public [plugin platform](https://openpencil-plugin-platform.huangzhibin-sq.chatgpt.site)
and [classroom](https://openpencil-classroom.huangzhibin-sq.chatgpt.site) Sites examples in separate tabs.
The third lesson repeats both links beside its practice download. The plugin-platform example supports Sites-native ChatGPT sign-in and first-use developer profiles; these profiles do not grant Marketplace publisher identity or online publishing authority.

Media filenames:

- `lowcode.c8e0d69f17dc.mp4` and `publishing.df5ef62d4875.mp4`.
- For each course ID: `<id>-poster.jpg`, `<id>.srt`, `<id>.vtt`, and `<id>-guide.txt`.
- `crm-practice.zip`, containing the verified React practice source.
- `manual-sites.<hash>.mp4` and `manual-sites-practice.zip`, containing the manually authored FIG document, generated Vue source, plugin implementation sources, and a workflow guide. The plugins are available as bundled modules and signed marketplace editions (`marketplace.plugin-catalog` and `marketplace.course-player`); marketplace editions require host support for their reviewed adapters.

Keep the original MP4s unchanged when updating a page. Validate their full
SHA-256 hashes against `courses.ts`, then verify the deployed files, correct
MIME types, HTTP byte ranges, browser playback, chapter seeking, course switching,
resume, and attachment downloads. Chapter links support `#lowcode?t=80` and
`#publishing?t=149`. Optional text tracks start disabled to avoid doubling the
captions already present in the picture.

Deploy as an additive static release under the existing website root and switch
the release symlink atomically. Keep the signed marketplace catalog, API, local
publisher configuration, private keys, and administrative services separate.
Serve video with `Content-Type: video/mp4` and HTTP range requests enabled. The
lesson notes retain the demonstrated preview/save limitations and distinguish
form validation from persistence and isolated publication from production.
