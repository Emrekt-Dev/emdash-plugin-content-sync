import * as React from "react";
import { Button, Checkbox, Input, LayerDialog, Loader, Surface, Tabs, Banner, Meter, Text } from "@cloudflare/kumo";
import { apiFetch } from "emdash/plugin-utils";
import type { PluginAdminExports } from "emdash";

import { backupLocal, downloadRemote, readBackup, replaceLocal } from "./sync.mjs";

const SETTINGS = "/_emdash/api/plugins/content-sync/settings";

// What to say under a token field once one is saved.
const SAVED_TOKEN: Record<string, string> = {
	site: "A token is saved and encrypted. Leave empty to keep it.",
	own: "A token is saved and encrypted. Add EMDASH_ENCRYPTION_KEY to the site to keep the key out of the database. Leave empty to keep it.",
	plain: "A token is saved but could not be encrypted. Check EMDASH_ENCRYPTION_KEY. Leave empty to keep it.",
	unreadable: "The saved token cannot be read with this site’s encryption key. Enter it again.",
};

async function settings(body?: object): Promise<{ remoteUrl: string; hasToken: boolean; tokenState: string; siteKey: boolean }> {
	const res = await apiFetch(
		SETTINGS,
		body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined,
	);
	if (!res.ok) throw new Error(`Request failed (${res.status})`);
	return (await res.json()).data;
}

function save(blob: Blob, name: string) {
	const link = document.createElement("a");
	link.href = URL.createObjectURL(blob);
	link.download = name;
	link.click();
	setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

// Inline styles: the admin ships precompiled CSS.
const card: React.CSSProperties = { padding: 20, borderRadius: 8, display: "grid", gap: 16 };

function SyncPage() {
	const [remoteUrl, setRemoteUrl] = React.useState("");
	const [token, setToken] = React.useState("");
	const [hasToken, setHasToken] = React.useState(false);
	const [tokenState, setTokenState] = React.useState("none");
	const [siteKey, setSiteKey] = React.useState(true);
	const [status, setStatus] = React.useState("");
	const [progress, setProgress] = React.useState<[number, number] | null>(null);
	const [error, setError] = React.useState("");
	const [busy, setBusy] = React.useState(false);
	// Set once both downloads are done; nothing has changed until the user confirms.
	const [ready, setReady] = React.useState<{ files: Map<string, Uint8Array>; backup: string } | null>(null);
	const [saved, setSaved] = React.useState(false);
	// Set only while Pull is downloading, which is safe to cancel. Replacing is not.
	const [pulling, setPulling] = React.useState<AbortController | null>(null);

	const [tab, setTab] = React.useState("pull");
	// What the confirm dialog is asking about, if it is open.
	const [asking, setAsking] = React.useState<{ title: string; body: string; action: string; run: () => void } | null>(null);
	const fileInput = React.useRef<HTMLInputElement>(null);

	React.useEffect(() => {
		settings().then(
			(s) => (setRemoteUrl(s.remoteUrl), setHasToken(s.hasToken), setTokenState(s.tokenState), setSiteKey(s.siteKey)),
			(e) => setError(e.message),
		);
	}, []);

	React.useEffect(() => {
		if (!busy) return;
		const warn = (event: BeforeUnloadEvent) => event.preventDefault();
		window.addEventListener("beforeunload", warn);
		return () => window.removeEventListener("beforeunload", warn);
	}, [busy]);

	async function run(task: () => Promise<void>) {
		setBusy(true);
		setError("");
		setProgress(null);
		try {
			await task();
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e));
		} finally {
			setBusy(false);
		}
	}

	// Passed to the sync steps: shows `message` after `prefix`, with a bar when there is a total.
	const report =
		(prefix = "") =>
		(message: string, count?: [number, number]) => {
			setStatus(prefix + message);
			setProgress(count ?? null);
		};

	const startPull = () => {
		const controller = new AbortController();
		const { signal } = controller;
		setPulling(controller);
		run(async () => {
			setReady(null);
			setSaved(false);
			setStatus("Backing up this site");
			const blob = await backupLocal(report("Backing up this site. "), signal);
			const backup = `backup-${location.hostname}-${new Date().toISOString().replace(/[:.]/g, "-")}.emdash`;
			save(blob, backup);
			report()("Downloading the other site");
			const files = await downloadRemote(report("Downloading the other site. "), signal);
			setReady({ files, backup });
			setStatus("Ready. Nothing on this site has changed yet.");
		})
			.finally(() => {
				setPulling(null);
				if (signal.aborted) {
					setError("");
					setStatus("Pull cancelled. Nothing on this site has changed.");
				}
			});
	};

	const pull = () =>
		setAsking({
			title: "Pull and overwrite this site’s content and media.",
			body: `All content, media and uploads on ${location.host} will be erased, including anything that only exists here, and replaced with ${remoteUrl}. A backup downloads first, and nothing is erased until you click “Replace this site”.`,
			action: "Continue",
			run: startPull,
		});

	const replace = (files: Map<string, Uint8Array>) =>
		run(async () => {
			await replaceLocal(files, report());
			setReady(null);
			setStatus("Done. Reload the page to see the new content.");
		});

	const restore = (file: File) => {
		setAsking({
			title: "Erase this site and restore?",
			body: `All content, media and uploads on ${location.host} will be erased and replaced with ${file.name}.`,
			action: "Erase and restore",
			run: () => run(async () => replace(await readBackup(file))),
		});
	};

	return (
		<div style={{ maxWidth: 640, display: "grid", gap: 16 }}>
			<Text variant="heading1" as="h1">Content Sync</Text>

			<Surface style={card}>
				<Input label="Site to pull from" placeholder="https://example.com" value={remoteUrl} onChange={(e) => setRemoteUrl(e.target.value)} />
				<Input label="API token" description={SAVED_TOKEN[tokenState] ?? (siteKey ? undefined : "Add EMDASH_ENCRYPTION_KEY to the project to keep the key out of the database.")} type="password" autoComplete="off" placeholder={hasToken ? "••••••••••••••••" : ""} value={token} onChange={(e) => setToken(e.target.value)} />
				<Text>Create the token on that site with only the “Site Export” permission.</Text>
				<div>
					<Button
						disabled={busy}
						onClick={() =>
							run(async () => {
								const s = await settings({ remoteUrl, token });
								setRemoteUrl(s.remoteUrl);
								setHasToken(s.hasToken);
								setTokenState(s.tokenState);
								setSiteKey(s.siteKey);
								setToken("");
								setStatus("Saved.");
							})
						}
					>
						Save
					</Button>
				</div>
			</Surface>

			<Tabs
				tabs={[
					{ value: "pull", label: "Pull" },
					{ value: "restore", label: "Restore" },
				]}
				value={tab}
				onValueChange={setTab}
			/>

			{/* Both panels stay mounted so switching tabs loses nothing. */}
			<Surface style={{ ...card, display: tab === "pull" ? "grid" : "none" }}>
				<Text>Erases all content, media and uploads on this local site and replaces them with the other site’s. A backup downloads first.</Text>
				<div>
					{pulling ? (
						<Button variant="secondary" onClick={() => pulling.abort()}>
							Cancel
						</Button>
					) : (
						<Button variant="primary" disabled={busy || !hasToken || !remoteUrl} onClick={pull}>
							Pull
						</Button>
					)}
				</div>
				{ready && (
					<div style={{ display: "grid", gap: 16, marginTop: 8 }}>
						<Checkbox label={`I have the backup file ${ready.backup}`} checked={saved} onCheckedChange={setSaved} />
						<div>
							<Button variant="destructive" disabled={busy || !saved} onClick={() => replace(ready.files)}>
								Replace this site
							</Button>
						</div>
					</div>
				)}
			</Surface>

			<Surface style={{ ...card, display: tab === "restore" ? "grid" : "none" }}>
				<Text>Use this if a sync fails or is interrupted: choose the backup file Pull downloaded to put your local site back. It erases what is on this site now.</Text>
				{/* The browser's own file control cannot be styled, so a button opens it. */}
				<div>
					<Button variant="secondary" disabled={busy} onClick={() => fileInput.current?.click()}>
						Choose File
					</Button>
				</div>
				<input
					ref={fileInput}
					hidden
					type="file"
					accept=".emdash"
					disabled={busy}
					onChange={(e) => {
						const file = e.target.files?.[0];
						e.target.value = "";
						if (file) restore(file);
					}}
				/>
			</Surface>

			<LayerDialog.Alert open={asking !== null} onOpenChange={(open) => !open && setAsking(null)}>
				<LayerDialog.Content size="sm">
					<LayerDialog.Title>{asking?.title}</LayerDialog.Title>
					<LayerDialog.Body>
						<Text>{asking?.body}</Text>
					</LayerDialog.Body>
					<LayerDialog.Actions dismissLabel="Cancel">
						<LayerDialog.Action
							variant="destructive"
							onClick={() => {
								setAsking(null);
								asking?.run();
							}}
						>
							{asking?.action}
						</LayerDialog.Action>
					</LayerDialog.Actions>
				</LayerDialog.Content>
			</LayerDialog.Alert>

			{status && (
				<div style={{ display: "grid", gap: 8 }}>
					<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
						{busy && <Loader />}
						<div role="status">
							<Text>{status}</Text>
						</div>
					</div>
					{busy && progress && (
						<Meter label="Progress" value={progress[0]} max={progress[1]} customValue={`${progress[0]} of ${progress[1]}`} />
					)}
				</div>
			)}
			{error && (
				<Banner
					role="alert"
					variant="error"
					description={ready ? `${error} Your backup file is safe. Open the Restore tab to put this site back.` : error}
				/>
			)}
		</div>
	);
}

export const pages: PluginAdminExports["pages"] = { "/sync": SyncPage };
