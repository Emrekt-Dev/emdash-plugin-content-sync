# Content Sync

A plugin for [EmDash CMS](https://emdashcms.com). Pull another EmDash site over your local one, with a backup first.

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

## Use

1. On the other site, create an API token with only the **Site Export** permission.
2. Locally, open **Content Sync** in the admin and save the site address and token.
3. Click **Pull**. A backup of your local site downloads first, and nothing is erased until you confirm.

If a pull fails, use the **Restore** tab with that backup file.

## Limits

- It does not merge, and there is no Push.
- Users, secrets and plugin data are not copied.
- The token is stored unencrypted in your local database.
- Large sites on Cloudflare can hit Worker limits during export.
- Tested with EmDash 1.8.0. It relies on EmDash's internal tables, so test it again after upgrading.

## License

[MIT](LICENSE)
