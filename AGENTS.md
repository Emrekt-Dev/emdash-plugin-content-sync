# Setting up Content Sync (instructions for coding agents)

You are helping someone copy a remote EmDash site's content and media over their **local** one, using `emdash-plugin-content-sync`.

**A pull erases the local site's content and media.** Never click Pull or Restore, or call the plugin's `empty` route, for the user. Set it up, then let them run it. Never register it in a production build.

## Install and register

```sh
pnpm add github:Emrekt-Dev/emdash-plugin-content-sync kysely
```

Both exports are needed, and both in `astro dev` only:

```js
// astro.config.mjs
import { contentSyncPlugin, contentSyncRoutes } from "emdash-plugin-content-sync";

const isDev = process.argv.includes("dev");

export default defineConfig({
  integrations: [
    ...(isDev ? [contentSyncRoutes()] : []),
    emdash({ plugins: [...(isDev ? [contentSyncPlugin()] : [])] }),
  ],
});
```

Restart the dev server.

## What the user does

1. On the remote site, create an API token with only the **Site Export** permission. Do not ask them to paste it in chat or store it in a file.
2. In the local admin, signed in as an administrator, open **Content Sync** and save the remote address and token.
3. Click **Pull**, keep the backup that downloads, then confirm.

If a pull fails, they use the **Restore** tab with that backup.

## Limits to tell them

- One direction only: no merge and no push. Local edits are lost.
- Users, secrets and plugin data are not copied.
- It only runs on `localhost`.
- It relies on EmDash internals, so test it again after upgrading EmDash.

`EMDASH_ENCRYPTION_KEY` in `.env` is optional: see "Encryption key" in the README.
