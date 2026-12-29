/**
 * /_emdash/api/content-sync/{status|remote|empty}. Dev server and localhost only.
 * EmDash's auth middleware has already required a session (plus the CSRF header)
 * or a token before this runs.
 */
import type { APIRoute } from "astro";
import { getPluginSetting, OptionsRepository } from "emdash";

import { emptySite } from "./empty";
import { moveOldToken, PLUGIN_ID, readSecret, TOKEN } from "./secrets.mjs";

export const prerender = false;

const ADMIN_ROLE = 50;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
// The only remote calls allowed: reading capabilities and making a site export.
const REMOTE_PATHS = /^(capabilities|exports(\/[A-Za-z0-9]+(\/(advance|manifest|files\/[A-Za-z0-9_./-]+))?)?)$/;

const fail = (status: number, message: string) => Response.json({ error: { message } }, { status });

// The route has no plugin context, so this is the plugin's key-value store by hand.
function pluginKv(db: any) {
	const options = new OptionsRepository(db);
	const name = (key: string) => `plugin:${PLUGIN_ID}:${key}`;
	return {
		get: (key: string) => options.get(name(key)),
		set: (key: string, value: unknown) => options.set(name(key), value),
		delete: (key: string) => options.delete(name(key)),
		compareAndSet: (key: string, revision: string | null, value: unknown) =>
			options.compareAndSet(name(key), revision, value),
	};
}

const handle: APIRoute = async ({ params, request, url, locals }) => {
	if (!import.meta.env.DEV || !LOCAL_HOSTS.has(url.hostname)) {
		return fail(403, "Content Sync only runs on a local development site.");
	}
	const { emdash, user, tokenScopes } = locals as any;
	if (!user || user.role < ADMIN_ROLE || (tokenScopes && !tokenScopes.includes("admin"))) {
		return fail(403, "Only an administrator can use Content Sync.");
	}
	if (!emdash?.db || !emdash.storage) return fail(500, "EmDash is not ready.");

	if (params.action === "status" && request.method === "GET") {
		return Response.json({ data: { userId: user.id } });
	}

	if (params.action === "empty" && request.method === "POST") {
		const body = (await request.json().catch(() => null)) as { confirm?: string } | null;
		if (body?.confirm !== url.host) return fail(400, "Confirmation does not match this site.");
		const removed = await emptySite(emdash.db, emdash.storage);
		emdash.invalidateManifest?.();
		emdash.invalidateUrlPatternCache?.();
		return Response.json({ data: removed });
	}

	if (params.action === "remote") {
		const path = url.searchParams.get("path") ?? "";
		if (!REMOTE_PATHS.test(path) || path.includes("..")) return fail(400, "That remote call is not allowed.");
		const base = await getPluginSetting<string>("content-sync", "remoteUrl");
		let token: string;
		try {
			const kv = pluginKv(emdash.db);
			await moveOldToken(kv);
			token = await readSecret(kv, TOKEN);
		} catch {
			return fail(400, "The saved API token cannot be read. Enter it again.");
		}
		if (!base || !token) return fail(400, "Save the site address and API token first.");
		const remote = new URL(base);
		if (remote.protocol !== "https:" && !LOCAL_HOSTS.has(remote.hostname)) {
			return fail(400, "The site address must use https.");
		}
		if (remote.host === url.host) return fail(400, "The site address points at this site.");

		const headers = new Headers({ Authorization: `Bearer ${token}`, "X-EmDash-Request": "1" });
		for (const name of ["Content-Type", "Idempotency-Key"]) {
			const value = request.headers.get(name);
			if (value) headers.set(name, value);
		}
		const response = await fetch(`${remote.origin}/_emdash/api/admin/transfer/${path}`, {
			method: request.method,
			headers,
			body: request.method === "POST" ? await request.text() : undefined,
			redirect: "manual",
		});
		if (response.status >= 300 && response.status < 400) {
			return fail(502, "The site redirected the request. Check its address.");
		}
		if (!response.ok) {
			// Cloudflare answers with an HTML page when the Worker itself fails: say which error.
			const text = await response.text();
			let reason: string | undefined;
			try {
				reason = JSON.parse(text)?.error?.message;
			} catch {
				const code = text.match(/error(?: code)?:?\s*(1\d{3})/i)?.[1];
				reason = code ? `Cloudflare error ${code}${code === "1102" ? " (the Worker ran out of CPU or memory)" : ""}` : undefined;
			}
			const message = `${remote.host} answered ${response.status} on ${path.split("/").slice(0, 3).join("/")}${reason ? `: ${reason}` : ""}`;
			console.error(`[content-sync] ${message}`);
			return fail(response.status, message);
		}
		const out = new Headers();
		const type = response.headers.get("Content-Type");
		if (type) out.set("Content-Type", type);
		return new Response(response.body, { status: response.status, headers: out });
	}

	return fail(404, "Unknown action.");
};

export const GET = handle;
export const POST = handle;
