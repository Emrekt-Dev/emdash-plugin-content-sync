/**
 * Pull and restore, run from the admin page. The local site is driven through
 * EmDash's transfer API; the other site through our `remote` proxy route.
 */
import { apiFetch } from "emdash/plugin-utils";

import { readTar, writeTar } from "./tar.mjs";

const SYNC = "/_emdash/api/content-sync";
const TRANSFER = "/_emdash/api/admin/transfer";
const ENDED = ["complete", "failed", "cancelled", "abandoned", "expired"];

const local = (path, init) => apiFetch(`${TRANSFER}/${path}`, init);
// The other site can fail briefly, for example when a Worker hits a limit. Every
// call here is safe to repeat: reads, a resumable step, or a keyed create.
async function remote(path, init) {
	for (let attempt = 0; ; attempt++) {
		const response = await apiFetch(`${SYNC}/remote?path=${encodeURIComponent(path)}`, init);
		if (![429, 502, 503, 504].includes(response.status) || attempt === 5) return response;
		await wait(2000 * 2 ** attempt, init?.signal);
	}
}

async function ok(response) {
	if (response.ok) return response;
	const body = await response.json().catch(() => null);
	throw new Error(body?.error?.message ?? `Request failed (${response.status})`);
}
const data = async (response) => (await (await ok(response)).json()).data;
const json = (body, headers = {}) => ({
	method: "POST",
	headers: { "Content-Type": "application/json", ...headers },
	body: JSON.stringify(body),
});
// Every run gets its own key. Without one, EmDash answers a repeated package
// with the old, finished import and writes nothing.
const fresh = () => ({ "Idempotency-Key": crypto.randomUUID() });
// `log(message, [done, total])`; the pair is left out when no total is known.
const count = ({ progress }) => (progress?.total ? [progress.done, progress.total] : undefined);
// A step that keeps failing leaves the operation "running" for good, so give up.
function stopIfStuck(operation) {
	if (operation.errorCode && operation.errorDetail?.attempts >= 5) {
		throw new Error(`Stopped after repeated failures (${operation.errorCode}).`);
	}
}
// A pause that ends at once, with an AbortError, when the run is cancelled.
const wait = (ms, signal) =>
	new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(signal.reason);
		const timer = setTimeout(done, ms ?? 0);
		function done() {
			signal?.removeEventListener("abort", stop);
			resolve();
		}
		function stop() {
			clearTimeout(timer);
			reject(signal.reason);
		}
		signal?.addEventListener("abort", stop, { once: true });
	});

async function sha256(bytes) {
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Check every file the manifest names is present and unchanged. */
export async function verifyPackage(files) {
	const manifest = JSON.parse(new TextDecoder().decode(files.get("manifest.json")));
	const check = async (entry) => {
		const bytes = files.get(entry.path);
		if (!bytes || bytes.length !== entry.bytes || (await sha256(bytes)) !== entry.sha256) {
			throw new Error(`The package is incomplete or damaged at ${entry.path}.`);
		}
	};
	for (const index of manifest.index) {
		await check(index);
		for (const line of new TextDecoder().decode(files.get(index.path)).split("\n")) {
			if (line) await check(JSON.parse(line));
		}
	}
	return manifest;
}

async function exportSite(send, log, signal) {
	const call = async (path, init) => {
		signal?.throwIfAborted();
		return send(path, { ...init, signal });
	};
	let { operation } = await data(await call("exports", json({}, fresh())));
	while (!ENDED.includes(operation.state)) {
		const step = await data(await call(`exports/${operation.id}/advance`, { method: "POST" }));
		operation = step.operation;
		stopIfStuck(operation);
		log("Preparing the export", count(operation));
		if (!ENDED.includes(operation.state)) await wait(step.nextRequestInMs, signal);
	}
	if (operation.state !== "complete") throw new Error(`Export ${operation.state}.`);

	const bytes = async (path) => new Uint8Array(await (await ok(await call(path))).arrayBuffer());
	// A Worker over its limits can cut a file off partway after answering 200, so
	// each file is checked as it arrives and fetched again if it is wrong.
	async function download(entry) {
		let problem = "";
		for (let attempt = 0; attempt < 5; attempt++) {
			if (attempt) await wait(1000 * 2 ** attempt, signal);
			try {
				const body = await bytes(`exports/${operation.id}/files/${entry.path}`);
				if (body.length === entry.bytes && (await sha256(body)) === entry.sha256) return body;
				problem = `got ${body.length} of ${entry.bytes} bytes`;
			} catch (error) {
				signal?.throwIfAborted();
				problem = error.message;
			}
		}
		throw new Error(`Could not download ${entry.path} after 5 tries (${problem}).`);
	}
	const manifestBytes = await bytes(`exports/${operation.id}/manifest`);
	const files = new Map([["manifest.json", manifestBytes]]);
	for (const index of JSON.parse(new TextDecoder().decode(manifestBytes)).index) {
		files.set(index.path, await download(index));
		const lines = new TextDecoder().decode(files.get(index.path)).split("\n").filter(Boolean);
		for (const [i, line] of lines.entries()) {
			const entry = JSON.parse(line);
			files.set(entry.path, await download(entry));
			log(`Downloaded ${i + 1} of ${lines.length} files`, [i + 1, lines.length]);
		}
	}
	await verifyPackage(files);
	return files;
}

/** Upload and analyze a package. Returns the operation with its plan. */
async function prepareImport(files, decisions) {
	const manifest = files.get("manifest.json");
	const created = await data(
		await local("imports", {
			method: "POST",
			headers: { "Content-Type": "application/json", ...fresh() },
			body: manifest,
		}),
	);
	const id = created.operation.id;
	for (let page = created.missing; page.items.length; ) {
		for (const file of page.items) {
			const body = files.get(file.path);
			await ok(
				await local(`imports/${id}/files/${file.path}`, {
					method: "PUT",
					headers: { "Content-Type": "application/octet-stream" },
					body,
				}),
			);
		}
		page = await data(await local(`imports/${id}/missing`));
	}
	let result = await data(await local(`imports/${id}/analyze`, json({})));
	while (!result.plan) {
		if (ENDED.includes(result.operation.state)) throw new Error(`Analysis ${result.operation.state}.`);
		await wait(result.nextRequestInMs);
		result = await data(await local(`imports/${id}/analyze`, json({})));
	}
	if (decisions) {
		result = await data(await local(`imports/${id}/analyze`, json({ decisions: decisions(result.plan) })));
	}
	const reviewed = await data(await local(`imports/${id}/plan`));
	return { id, ...reviewed };
}

const describe = (blockers) => blockers.map((b) => b.code).join(", ");

/** End unfinished imports: a stuck one blocks all writes to the site. */
async function clearImports() {
	const { items } = await data(await local("imports?limit=50"));
	for (const item of items) {
		if (["complete", "abandoned", "expired"].includes(item.state)) continue;
		if (!["failed", "cancelled"].includes(item.state)) {
			await ok(await local(`imports/${item.id}/cancel`, { method: "POST" }));
		}
		// An import that never started writing has nothing to abandon.
		await local(`imports/${item.id}/abandon`, { method: "POST" });
	}
}

/** Replace this site with `files`: empty it, then import. Used by Pull and Restore. */
export async function replaceLocal(files, log) {
	await verifyPackage(files);
	const { userId } = await data(await apiFetch(`${SYNC}/status`));

	// EmDash refuses to analyze a package while the site has content, so check
	// what we can before emptying: the format and the size of every file.
	log("Checking that the package can be imported");
	const manifest = JSON.parse(new TextDecoder().decode(files.get("manifest.json")));
	const here = await data(await local("capabilities"));
	if (!here.formatVersions.includes(manifest.formatVersion)) {
		throw new Error("The package was made by an incompatible EmDash version.");
	}
	const tooBig = [...files].find(([path, bytes]) => path.startsWith("media/") && bytes.length > here.limits.maxBlobBytes);
	if (tooBig) throw new Error("A media file is larger than this site accepts.");
	await clearImports();

	log("Emptying this site");
	await data(await apiFetch(`${SYNC}/empty`, json({ confirm: window.location.host })));

	log("Importing");
	// Authors with no matching account here become the person pulling.
	const run = await prepareImport(files, (plan) => ({
		principalMappings: Object.fromEntries(plan.principals.map((p) => [p.id, p.suggestedUserId ?? userId])),
	}));
	if (run.plan.blockers.length) throw new Error(`Cannot import: ${describe(run.plan.blockers)}`);
	let { operation } = await data(
		await local(`imports/${run.id}/execute`, json({ packageDigest: run.plan.packageDigest, planDigest: run.planDigest })),
	);
	while (!ENDED.includes(operation.state)) {
		const step = await data(await local(`imports/${run.id}/advance`, { method: "POST" }));
		operation = step.operation;
		stopIfStuck(operation);
		log("Importing", count(operation));
		if (!ENDED.includes(operation.state)) await wait(step.nextRequestInMs);
	}
	if (operation.state !== "complete") {
		throw new Error(`Import ${operation.state}${operation.errorCode ? ` (${operation.errorCode})` : ""}.`);
	}
}

export const backupLocal = async (log, signal) => writeTar([...(await exportSite(local, log, signal))]);

export async function downloadRemote(log, signal) {
	const [here, there] = [await data(await local("capabilities", { signal })), await data(await remote("capabilities", { signal }))];
	if (!there.formatVersions.some((v) => here.formatVersions.includes(v))) {
		throw new Error("The two sites run incompatible EmDash versions.");
	}
	return exportSite(remote, log, signal);
}

export const readBackup = (file) => readTar(file);
