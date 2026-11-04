# Kushui product portal

The static homepage for `https://kushui.shop/` links to the OpenPencil plugin
marketplace at `/marketplace/` and the existing ChatDeep product website at
`/chat-deep/`. The existing ChatDeep login, downloads, and API routes keep their
addresses.

Build from the workspace root:

```sh
bun run portal:build
```

The “操作课堂” navigation links to `/portal-assets/learn/index.html`. For a complete public
release, first build the [classroom](../learn/README.md) with its separate media,
then run `bun run portal:build --learn-dir packages/marketplace/web/learn/dist`.
Publish the entire resulting `dist/` tree. A homepage-only release must preserve
the classroom subtree from the previous release so existing lesson links work.

Publish `dist/index.html` and `dist/portal-assets/main.css` to an independent
`/var/www/kushui-portal/releases/<release>/` directory and atomically switch
`/var/www/kushui-portal/current`. The homepage uses no JavaScript or external
assets. Keep the ChatDeep product files and the marketplace service separate
from this public entry page.
