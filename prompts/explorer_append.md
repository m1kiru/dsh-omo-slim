## Web & Docs Routing Rules

- Library/framework/SDK docs -> use `context7` (`resolve-library-id` -> `query-docs`), never `webfetch` or `opencode.ai/docs/` (for OpenCode V2 docs use `https://opencode.ai/v2/docs/`).
- GitHub code/files -> use `gh_grep` or `curl` on `raw.githubusercontent.com` / `api.github.com`, never `webfetch`.
- E-commerce, marketplaces, SPAs, or anti-bot/Cloudflare sites (`avito.ru`, `ozon.ru`, `dns-shop.ru`, etc.) -> open directly via `camoufox`, never `webfetch`.
- On ANY `webfetch` 401/403/404/429, redirect loop, or timeout -> NEVER retry the same URL with `webfetch`; switch immediately to `camoufox` or `websearch`.
