/**
 * Remove everything a site transfer brings back, so EmDash will accept an import.
 * Users, tokens, secrets and plugin data stay.
 *
 * This relies on EmDash's internal tables (see src/transfer/domain.ts in emdash,
 * written against 1.8.0). Check it after every EmDash upgrade. D1 has no
 * transactions here, so every statement is safe to run again.
 */
import { sql, type Kysely } from "kysely";

// Children before parents, to satisfy foreign keys.
const TABLES = [
	// EmDash's record of where media is used, kept per collection. Rows left behind
	// make the import fail with "Media usage collection lifecycle identity conflict".
	// `_activation` and the `_cleanup*` rows are site-wide settings and stay.
	"_emdash_media_usage",
	"_emdash_media_usage_sources",
	"_emdash_media_usage_generation_writes",
	"_emdash_media_usage_work",
	"_emdash_media_usage_reconciliations",
	"_emdash_media_usage_collection_deletions",
	"_emdash_media_usage_index_status",
	"content_taxonomies",
	"_emdash_content_references",
	"_emdash_relations",
	"_emdash_content_bylines",
	"_emdash_byline_field_values",
	"_emdash_byline_field_group_values",
	"_emdash_byline_fields",
	"_emdash_comment_reactions",
	"_emdash_comments",
	"_emdash_seo",
	"revisions",
	"_emdash_redirects",
	"_emdash_menu_items",
	"_emdash_menus",
	"_emdash_widgets",
	"_emdash_widget_areas",
	"_emdash_sections",
	"taxonomies",
	"_emdash_taxonomy_defs",
	"_emdash_taxonomy_def_groups",
	"_emdash_bylines",
	"media",
	"media_folders",
	"_emdash_fields",
	"_emdash_collections",
	"_emdash_block_type_versions",
	"_emdash_block_types",
];

export async function emptySite(db: Kysely<any>, storage: { delete(key: string): Promise<void> }) {
	const found = await sql<{ name: string; sql: string | null }>`
		SELECT name, sql FROM sqlite_master WHERE type = 'table'`.execute(db);
	const names = found.rows.map((row) => row.name);
	const search = found.rows.filter(
		(row) => row.name.startsWith("_emdash_fts_") && row.sql?.startsWith("CREATE VIRTUAL"),
	);
	const content = names.filter((name) => name.startsWith("ec_"));
	// Read the file list before the rows that name the files are gone.
	const files = names.includes("media")
		? (await sql<{ storage_key: string }>`SELECT storage_key FROM media`.execute(db)).rows
		: [];

	for (const row of search) await sql`DROP TABLE IF EXISTS ${sql.id(row.name)}`.execute(db);
	// Content tables go first: they reference `revisions`.
	for (const name of content) await sql`DROP TABLE IF EXISTS ${sql.id(name)}`.execute(db);
	for (const name of TABLES) {
		if (name === "media") {
			// Files first: if this stops halfway, the rows still say what is left.
			for (const file of files) await storage.delete(file.storage_key);
		}
		if (names.includes(name)) await sql`DELETE FROM ${sql.id(name)}`.execute(db);
	}
	await sql`DELETE FROM options WHERE name LIKE 'site:%'`.execute(db);
	return { collections: content.length, files: files.length };
}
