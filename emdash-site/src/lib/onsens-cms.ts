import { entries } from "./cms";
import initialOnsens from "../data/onsens.json";

export interface OnsenItem {
	id?: string;
	name: string;
	prefecture_code: string;
	inn?: string;
	year?: string;
	note?: string;
}

const COLLECTION_ID = "01ONSENCOLLECTION000000001";
const FIELD_DEFS = [
	{ id: "01ONSENFIELD00000000000001", slug: "name", label: "Onsen name", type: "string", columnType: "TEXT", required: 1, searchable: 1, sortOrder: 0 },
	{ id: "01ONSENFIELD00000000000002", slug: "prefecture_code", label: "Prefecture code (01-47)", type: "string", columnType: "TEXT", required: 1, searchable: 0, sortOrder: 1 },
	{ id: "01ONSENFIELD00000000000003", slug: "year", label: "Visited year", type: "string", columnType: "TEXT", required: 0, searchable: 0, sortOrder: 2 },
	{ id: "01ONSENFIELD00000000000004", slug: "inn", label: "Inn / Facility", type: "string", columnType: "TEXT", required: 0, searchable: 1, sortOrder: 3 },
	{ id: "01ONSENFIELD00000000000005", slug: "note", label: "Note", type: "text", columnType: "TEXT", required: 0, searchable: 0, sortOrder: 4 },
] as const;

let ensuredInIsolate = false;

/**
 * Ensures the `onsens` EmDash CMS collection and its initial entries exist in D1.
 * Runs only once when the collection has never been created; subsequent edits or
 * deletions made in `/_emdash/admin` are always preserved.
 */
export async function ensureOnsensCollection(db?: D1Database): Promise<void> {
	if (!db || ensuredInIsolate) return;

	const existing = await db
		.prepare(`SELECT id FROM "_emdash_collections" WHERE "slug" = 'onsens' LIMIT 1`)
		.first<{ id: string }>()
		.catch(() => null);

	if (existing?.id) {
		ensuredInIsolate = true;
		return;
	}

	const now = new Date().toISOString().replace("T", " ").slice(0, 19);
	const statements: D1PreparedStatement[] = [
		db.prepare(`
			INSERT OR IGNORE INTO "_emdash_collections" (
				"id", "slug", "label", "label_singular", "supports", "source",
				"created_at", "updated_at", "has_seo", "comments_enabled",
				"comments_moderation", "comments_closed_after_days", "comments_auto_approve_users",
				"hidden", "title_field", "routable", "edit_locking"
			) VALUES (
				?, 'onsens', 'Onsen log', 'Onsen', '["drafts","revisions","search","seo"]', 'seed',
				?, ?, 1, 0,
				'first_time', 90, 1,
				0, 'name', 0, 1
			)
		`).bind(COLLECTION_ID, now, now),
		...FIELD_DEFS.map((f) =>
			db.prepare(`
				INSERT OR IGNORE INTO "_emdash_fields" (
					"id", "collection_id", "slug", "label", "type", "column_type",
					"required", "unique", "sort_order", "created_at",
					"searchable", "translatable", "indexed"
				) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 1, 0)
			`).bind(f.id, COLLECTION_ID, f.slug, f.label, f.type, f.columnType, f.required, f.sortOrder, now, f.searchable),
		),
		db.prepare(`
			CREATE TABLE IF NOT EXISTS "ec_onsens" (
				"id" text primary key,
				"slug" text,
				"status" text default 'draft',
				"author_id" text,
				"primary_byline_id" text,
				"created_at" text default (datetime('now')),
				"updated_at" text default (datetime('now')),
				"published_at" text,
				"scheduled_at" text,
				"deleted_at" text,
				"version" integer default 1,
				"live_revision_id" text references "revisions" ("id"),
				"draft_revision_id" text references "revisions" ("id"),
				"locale" text default 'en' not null,
				"translation_group" text,
				"name" text default '' not null,
				"prefecture_code" text default '' not null,
				"year" text,
				"inn" text,
				"note" text,
				constraint "ec_onsens_slug_locale_unique" unique ("slug", "locale")
			)
		`),
	];

	const seedList = initialOnsens as OnsenItem[];
	for (let i = 0; i < seedList.length; i++) {
		const item = seedList[i];
		const id = `onsen-${String(i + 1).padStart(3, "0")}`;
		const code = String(item.prefecture_code).padStart(2, "0");
		statements.push(
			db.prepare(`
				INSERT OR IGNORE INTO "ec_onsens" (
					"id", "slug", "status", "created_at", "updated_at", "published_at",
					"version", "locale", "name", "prefecture_code", "year", "inn", "note"
				) VALUES (?, ?, 'published', ?, ?, ?, 1, 'en', ?, ?, ?, ?, ?)
			`).bind(id, id, now, now, now, item.name, code, item.year || "", item.inn || "", item.note || ""),
		);
	}

	await db.batch(statements);
	ensuredInIsolate = true;
}

export async function getCmsOnsens(db?: D1Database): Promise<OnsenItem[]> {
	await ensureOnsensCollection(db).catch((error) => {
		console.error("[onsens-cms] Failed to bootstrap onsens collection:", error);
	});
	const cmsEntries = await entries("onsens", { limit: 200 }).catch(() => []);
	return cmsEntries
		.map((entry: any) => ({
			id: String(entry.id || entry.data?.id || ""),
			name: String(entry.data?.name || ""),
			prefecture_code: String(entry.data?.prefecture_code || "").padStart(2, "0"),
			inn: entry.data?.inn ? String(entry.data.inn) : "",
			year: entry.data?.year ? String(entry.data.year) : "",
			note: entry.data?.note ? String(entry.data.note) : "",
		}))
		.filter((item) => item.name)
		.sort((a, b) => a.prefecture_code.localeCompare(b.prefecture_code));
}
