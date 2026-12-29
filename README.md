# Content Sync

A plugin for [EmDash CMS](https://emdashcms.com). Pull another EmDash site over your local one, with a backup first.

Using a coding agent to build your site? Point it at [AGENTS.md](AGENTS.md) (in your project: `node_modules/emdash-plugin-content-sync/AGENTS.md`) for setup instructions.

## Install

These are native EmDash plugins: you add them to your site's code.

```sh
pnpm add github:Emrekt-Dev/emdash-plugin-content-sync
```

> **Pull erases the content and media of your local site.** Register the plugin in `astro dev` only, as below.

Add it to `astro.config.mjs` and restart:

```js
import { contentSyncPlugin, contentSyncRoutes } from "emdash-plugin-content-sync";

const isDev = process.argv.includes("dev");

export default defineConfig({
	integrations: [
		...(isDev ? [contentSyncRoutes()] : []),
		emdash({ plugins: [...(isDev ? [contentSyncPlugin()] : [])] }),
	],
});
```

It also needs `kysely` installed: `pnpm add kysely`.

## Encryption key

The API token is encrypted in the database with no setup: the plugin makes its own key. That key is in the same database, so anyone who can read all of it, or a full backup, can decrypt the token. To keep the key outside the database, add `EMDASH_ENCRYPTION_KEY` to your site. Make one with:

```sh
npx emdash secrets generate
```

Put it in the project's `.env`. A project with a `cloudflare.config.ts` also needs `EMDASH_ENCRYPTION_KEY: bindings.secret()` in its `env`.

Tokens already saved move to your key the next time the plugin reads them. Keep the key: a token encrypted with a lost or replaced key has to be entered again.

## Use

1. On the other site, create an API token with only the **Site Export** permission.
2. Locally, open **Content Sync** in the admin and save the site address and token.
3. Click **Pull**. A backup of your local site downloads first, and nothing is erased until you confirm.

If a pull fails, use the **Restore** tab with that backup file.

## Limits

- It does not merge, and there is no Push.
- Users, secrets and plugin data are not copied.
- The token is never sent back to the browser. It is encrypted in your local database (see [Encryption key](#encryption-key)).
- Large sites on Cloudflare can hit Worker limits during export.
- Tested with EmDash 1.8.0. It relies on EmDash's internal tables, so test it again after upgrading.

## License

[MIT](LICENSE)
