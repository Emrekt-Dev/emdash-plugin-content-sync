/**
 * Content Sync — native EmDash plugin.
 *
 * Add BOTH to astro.config.mjs: `contentSyncPlugin()` in emdash's `plugins`, and
 * `contentSyncRoutes()` in Astro's `integrations`. Plugin routes cannot reach the
 * database or storage, so emptying the site lives in an Astro route.
 */
import { definePlugin } from "emdash";

export const PLUGIN_ID = "content-sync";
const DISPLAY_NAME = "Content Sync";
const VERSION = "0.1.0";

const ADMIN_ENTRY = "emdash-plugin-content-sync/admin";
const PAGES = [{ path: "/sync", label: DISPLAY_NAME, icon: "download" }];
/** @returns {import("emdash").PluginDescriptor} */
export function contentSyncPlugin() {
	return {
		id: PLUGIN_ID,
		displayName: DISPLAY_NAME,
		version: VERSION,
		format: "native",
		entrypoint: "emdash-plugin-content-sync",
		adminEntry: ADMIN_ENTRY,
		adminPages: PAGES,
	};
}

/** @returns {import("astro").AstroIntegration} */
export function contentSyncRoutes() {
	return {
		name: "content-sync",
		hooks: {
			"astro:config:setup": ({ command, injectRoute }) => {
				// Pull overwrites the database, so the routes exist only in `astro dev`.
				if (command !== "dev") return;
				injectRoute({
					pattern: "/_emdash/api/content-sync/[action]",
					entrypoint: "emdash-plugin-content-sync/api",
					prerender: false,
				});
			},
		},
	};
}

export function createPlugin() {
	return definePlugin({
		id: PLUGIN_ID,
		displayName: DISPLAY_NAME,
		description: "Pull another EmDash site over your local one, with a backup first.",
		version: VERSION,
		admin: { entry: ADMIN_ENTRY, pages: PAGES },
		routes: {
			// GET -> { remoteUrl, hasToken }, POST { remoteUrl, token? }. The token is never sent back.
			// It is stored unencrypted in the local database: EmDash's `secret` settings need
			// EMDASH_ENCRYPTION_KEY, which this project's dev worker does not receive.
			settings: {
				permission: "plugins:manage",
				handler: async (ctx) => {
					if (ctx.request.method === "POST") {
						const input = ctx.input && typeof ctx.input === "object" ? ctx.input : {};
						const url = String(input.remoteUrl ?? "").trim();
						await ctx.kv.set("settings:remoteUrl", url ? new URL(url).origin : "");
						if (input.token) await ctx.kv.set("settings:token", String(input.token).trim());
					}
					return {
						remoteUrl: (await ctx.kv.get("settings:remoteUrl")) ?? "",
						hasToken: Boolean(await ctx.kv.get("settings:token")),
					};
				},
			},
		},
	});
}

export default createPlugin;
