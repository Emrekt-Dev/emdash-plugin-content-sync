/**
 * API tokens are always encrypted, with EmDash's own plugin encryption. The key
 * is the site's EMDASH_ENCRYPTION_KEY when it has one. Otherwise the plugin makes
 * its own, so that no site has to set anything up. That one is kept in the same
 * database as the token, so it does not protect against someone who can read it all.
 */
import {
	decodePluginSettingValue,
	encryptPluginSetting,
	isEncryptedPluginSetting,
	resolvePluginEncryptionKeys,
} from "emdash";

// Outside "settings:", where EmDash refuses an encrypted value it has no schema for.
export const PLUGIN_ID = "content-sync";
export const TOKEN = "secret:token";
const OLD_TOKEN = "settings:token";

/** The key this plugin makes for itself, kept in its own storage. */
const OWN_KEY = "secret-key";

const parse = (value) => resolvePluginEncryptionKeys({ EMDASH_ENCRYPTION_KEY: value });

/** The site's keys, from EMDASH_ENCRYPTION_KEY. A malformed one counts as none when reading. */
const siteKeys = async () => (await resolvePluginEncryptionKeys().catch(() => null)) ?? [];

/** Whether the site has a key, so that the admin can ask for one when it does not. */
export const hasSiteKey = async () => (await siteKeys()).length > 0;

async function ownKeys(kv) {
	const saved = await kv.get(OWN_KEY);
	return saved ? await parse(saved) : [];
}

/** The key to encrypt with: the site's if it has one, or else this plugin's, made on first use. */
async function writeKeys(kv) {
	const site = await resolvePluginEncryptionKeys();
	if (site?.length) return site;
	if (!(await kv.get(OWN_KEY))) {
		const random = crypto.getRandomValues(new Uint8Array(32));
		const encoded = btoa(String.fromCharCode(...random)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
		// Only if still absent, so two first saves cannot each keep a different key.
		await kv.compareAndSet(OWN_KEY, null, `emdash_enc_v1_${encoded}`);
	}
	return ownKeys(kv);
}

export async function writeSecret(kv, key, value) {
	await kv.set(key, await encryptPluginSetting(PLUGIN_ID, key, value, await writeKeys(kv)));
}

/** The secret in the clear, for server code only. Throws if no key can open it. */
export async function readSecret(kv, key) {
	const saved = await kv.get(key);
	if (!saved) return "";
	const site = await siteKeys();
	const value =
		typeof saved === "string"
			? saved
			: await decodePluginSettingValue(PLUGIN_ID, key, saved, { [key]: { type: "secret" } }, [...site, ...(await ownKeys(kv))]);
	// Encrypt what an older version saved as typed, and move to the site's key once it has one.
	if (typeof saved === "string" || (site.length && saved.kid !== site[0].kid)) {
		try {
			await writeSecret(kv, key, value);
		} catch {
			// A malformed key must not stop a token that already works.
		}
	}
	return value;
}

/** What the admin may know about a secret: "none", "site", "own", "plain" or "unreadable". */
export async function secretState(kv, key) {
	try {
		if (!(await readSecret(kv, key))) return "none";
	} catch {
		return "unreadable";
	}
	const saved = await kv.get(key);
	if (!isEncryptedPluginSetting(saved)) return "plain";
	return (await siteKeys()).some((k) => k.kid === saved.kid) ? "site" : "own";
}

/** Moves a token saved by 0.1.0 to where the encrypted one lives. */
export async function moveOldToken(kv) {
	const old = await kv.get(OLD_TOKEN);
	if (!old) return;
	if (!(await kv.get(TOKEN))) await writeSecret(kv, TOKEN, old);
	await kv.delete(OLD_TOKEN);
}
