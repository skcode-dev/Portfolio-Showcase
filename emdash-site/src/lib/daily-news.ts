export type NewsCategory = "AI" | "Web" | "Infra" | "Tech";

export interface DailyNewsItem {
	id: number;
	published_date: string;
	hn_id: number;
	title_en: string;
	title_ja: string;
	summary_ja: string;
	takeaway_ja: string;
	vocab_term: string;
	vocab_note: string;
	category: NewsCategory;
	url: string;
	domain: string;
	hn_score: number;
	created_at: string;
}

interface HnStoryCandidate {
	hn_id: number;
	title: string;
	url: string;
	domain: string;
	score: number;
}

interface GeminiCuratedPick {
	hn_id: number;
	category: NewsCategory;
	title_ja: string;
	summary_ja: string;
	takeaway_ja: string;
	vocab_term: string;
	vocab_note: string;
}

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

export function resolveGeminiConfig(workerEnv: {
	GEMINI_API_KEY?: string;
	GEMINI_MODEL?: string;
}): { apiKey: string | undefined; model: string } {
	const apiKey =
		workerEnv.GEMINI_API_KEY ||
		(typeof process !== "undefined" ? process.env?.GEMINI_API_KEY : undefined) ||
		(import.meta.env.GEMINI_API_KEY as string | undefined);
	const model =
		workerEnv.GEMINI_MODEL ||
		(typeof process !== "undefined" ? process.env?.GEMINI_MODEL : undefined) ||
		(import.meta.env.GEMINI_MODEL as string | undefined) ||
		DEFAULT_GEMINI_MODEL;
	return { apiKey: apiKey?.trim() || undefined, model: model.trim() || DEFAULT_GEMINI_MODEL };
}

export function todayJstDate(now = new Date()): string {
	return new Intl.DateTimeFormat("en-CA", {
		timeZone: "Asia/Tokyo",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(now);
}

export async function ensureDailyNewsTable(db: D1Database): Promise<void> {
	await db.batch([
		db.prepare(`
			CREATE TABLE IF NOT EXISTS daily_tech_news (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				published_date TEXT NOT NULL,
				hn_id INTEGER NOT NULL UNIQUE,
				title_en TEXT NOT NULL,
				title_ja TEXT NOT NULL,
				summary_ja TEXT NOT NULL,
				takeaway_ja TEXT NOT NULL,
				vocab_term TEXT NOT NULL,
				vocab_note TEXT NOT NULL,
				category TEXT NOT NULL,
				url TEXT NOT NULL,
				domain TEXT NOT NULL,
				hn_score INTEGER NOT NULL DEFAULT 0,
				created_at TEXT NOT NULL DEFAULT (datetime('now'))
			)
		`),
		db.prepare(`
			CREATE INDEX IF NOT EXISTS idx_daily_tech_news_date
			ON daily_tech_news (published_date DESC, id DESC)
		`),
		db.prepare(`UPDATE daily_tech_news SET category = 'Web' WHERE category = 'Web & Infra'`),
		db.prepare(`UPDATE daily_tech_news SET category = 'Infra' WHERE category = 'AI & Dev' AND LOWER(title_en) LIKE '%ssh%'`),
		db.prepare(`UPDATE daily_tech_news SET category = 'AI' WHERE category = 'AI & Dev'`),
		db.prepare(`UPDATE daily_tech_news SET category = 'Tech' WHERE category = 'Tech & Mobility'`),
	]);
}

export const NEWS_CATEGORIES: readonly NewsCategory[] = [
	"AI",
	"Web",
	"Infra",
	"Tech",
] as const;

export async function getDailyNews(
	db: D1Database,
	{
		limit = 15,
		offset = 0,
		category,
		query,
	}: { limit?: number; offset?: number; category?: string; query?: string } = {},
): Promise<{ items: DailyNewsItem[]; total: number; allTotal: number }> {
	await ensureDailyNewsTable(db);

	const conditions: string[] = [];
	const params: unknown[] = [];

	if (category && NEWS_CATEGORIES.includes(category as NewsCategory)) {
		conditions.push("category = ?");
		params.push(category);
	}

	const trimmedQuery = (query ?? "").trim().slice(0, 80);
	if (trimmedQuery) {
		const like = `%${trimmedQuery.toLowerCase()}%`;
		conditions.push(
			"(LOWER(title_ja) LIKE ? OR LOWER(title_en) LIKE ? OR LOWER(summary_ja) LIKE ? OR LOWER(vocab_term) LIKE ? OR LOWER(domain) LIKE ?)",
		);
		params.push(like, like, like, like, like);
	}

	const whereSql = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

	const [rows, filteredCountRow, allCountRow] = await Promise.all([
		db
			.prepare(
				`SELECT id, published_date, hn_id, title_en, title_ja, summary_ja, takeaway_ja,
				        vocab_term, vocab_note, category, url, domain, hn_score, created_at
				 FROM daily_tech_news
				 ${whereSql}
				 ORDER BY published_date DESC, id ASC
				 LIMIT ? OFFSET ?`,
			)
			.bind(...params, limit, offset)
			.all<DailyNewsItem>(),
		db
			.prepare(`SELECT COUNT(*) AS count FROM daily_tech_news ${whereSql}`)
			.bind(...params)
			.first<{ count: number }>(),
		db.prepare(`SELECT COUNT(*) AS count FROM daily_tech_news`).first<{ count: number }>(),
	]);

	return {
		items: rows.results ?? [],
		total: Number(filteredCountRow?.count ?? 0),
		allTotal: Number(allCountRow?.count ?? 0),
	};
}

export async function getDailyNewsById(db: D1Database, id: number): Promise<DailyNewsItem | null> {
	await ensureDailyNewsTable(db);
	const row = await db
		.prepare(
			`SELECT id, published_date, hn_id, title_en, title_ja, summary_ja, takeaway_ja,
			        vocab_term, vocab_note, category, url, domain, hn_score, created_at
			 FROM daily_tech_news
			 WHERE id = ?`,
		)
		.bind(id)
		.first<DailyNewsItem>();
	return row ?? null;
}

function extractDomain(rawUrl: string): string {
	try {
		return new URL(rawUrl).hostname.replace(/^www\./, "");
	} catch {
		return "news.ycombinator.com";
	}
}

async function fetchHnCandidates(db: D1Database): Promise<HnStoryCandidate[]> {
	const topRes = await fetch("https://hacker-news.firebaseio.com/v0/topstories.json", {
		headers: { Accept: "application/json" },
	});
	if (!topRes.ok) {
		throw new Error(`Failed to fetch Hacker News top stories: HTTP ${topRes.status}`);
	}
	const topIds = ((await topRes.json()) as number[]).slice(0, 35);
	if (!topIds.length) return [];

	const existingResult = await db
		.prepare(`SELECT hn_id FROM daily_tech_news ORDER BY id DESC LIMIT 300`)
		.all<{ hn_id: number }>();
	const existingIds = new Set((existingResult.results ?? []).map((row) => Number(row.hn_id)));

	const freshIds = topIds.filter((id) => !existingIds.has(id)).slice(0, 28);
	const items = await Promise.all(
		freshIds.map(async (id) => {
			try {
				const res = await fetch(`https://hacker-news.firebaseio.com/v0/item/${id}.json`, {
					headers: { Accept: "application/json" },
				});
				if (!res.ok) return null;
				return (await res.json()) as Record<string, unknown> | null;
			} catch {
				return null;
			}
		}),
	);

	const candidates: HnStoryCandidate[] = [];
	for (const item of items) {
		if (!item || item.type !== "story" || item.deleted || item.dead) continue;
		const title = typeof item.title === "string" ? item.title.trim() : "";
		const url = typeof item.url === "string" ? item.url.trim() : "";
		const score = typeof item.score === "number" ? item.score : 0;
		const id = typeof item.id === "number" ? item.id : 0;
		if (!id || !title || !/^https?:\/\//i.test(url)) continue;
		// Skip Ask HN / Show HN hiring posts
		if (/^who is hiring|^ask hn:/i.test(title)) continue;
		candidates.push({
			hn_id: id,
			title,
			url,
			domain: extractDomain(url),
			score,
		});
	}

	return candidates.sort((a, b) => b.score - a.score).slice(0, 20);
}

async function curateWithGemini(
	candidates: HnStoryCandidate[],
	apiKey: string,
	model: string,
): Promise<GeminiCuratedPick[]> {
	const candidateList = candidates.map((c) => ({
		hn_id: c.hn_id,
		title: c.title,
		domain: c.domain,
		score: c.score,
	}));

	const prompt = [
		"You are a technical curator for a software engineer's personal portfolio site.",
		"Select EXACTLY 3 distinct items from the Hacker News candidate list below.",
		"",
		"Selection rules:",
		"- Assign each pick the single most fitting category from: 'AI' (LLMs, agents, ML), 'Web' (frontend, browsers, web frameworks), 'Infra' (cloud, security, OS, networking, databases), 'Tech' (hardware, mobility, general engineering).",
		"- Aim for diverse topics across the 3 picks (avoid picking 3 items from the exact same category when good variety exists).",
		"- Exclude politics, drama, gossip, pure sales/deals, or legal disputes. Prioritize engineering learning value.",
		"- Never select two items from the same domain or overlapping topic.",
		"- Use ONLY the provided hn_id values.",
		"",
		"Copyright & accuracy rules (CRITICAL):",
		"- You are ONLY given the English title, domain, and HN score—not the article body.",
		"- Do NOT fabricate specific benchmarks, quotes, or details not implied by the title.",
		"- In 'summary_ja' (2 concise Japanese sentences, ~80-130 chars), explain what the topic/technology in the title is about and why engineers pay attention to it.",
		"- In 'takeaway_ja' (1 concise Japanese sentence, ~35-60 chars), give a practical engineer takeaway.",
		"- In 'vocab_term', pick 1 useful English tech word or short phrase that literally appears in the English title.",
		"- In 'vocab_note', explain its meaning in Japanese briefly (~20-45 chars).",
		"",
		"Candidates JSON:",
		JSON.stringify(candidateList),
	].join("\n");

	const res = await fetch(
		`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
		{
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"x-goog-api-key": apiKey,
			},
			body: JSON.stringify({
				contents: [{ role: "user", parts: [{ text: prompt }] }],
				generationConfig: {
					temperature: 0.35,
					responseMimeType: "application/json",
					responseSchema: {
						type: "OBJECT",
						properties: {
							picks: {
								type: "ARRAY",
								items: {
									type: "OBJECT",
									properties: {
										hn_id: { type: "INTEGER" },
										category: {
											type: "STRING",
											enum: ["AI", "Web", "Infra", "Tech"],
										},
										title_ja: { type: "STRING" },
										summary_ja: { type: "STRING" },
										takeaway_ja: { type: "STRING" },
										vocab_term: { type: "STRING" },
										vocab_note: { type: "STRING" },
									},
									required: [
										"hn_id",
										"category",
										"title_ja",
										"summary_ja",
										"takeaway_ja",
										"vocab_term",
										"vocab_note",
									],
								},
							},
						},
						required: ["picks"],
					},
				},
			}),
		},
	);

	if (!res.ok) {
		const errText = await res.text().catch(() => "");
		throw new Error(`Gemini API error (${res.status}): ${errText.slice(0, 240)}`);
	}

	const payload = (await res.json()) as {
		candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
	};
	const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
	const parsed = JSON.parse(rawText) as { picks?: GeminiCuratedPick[] };
	return Array.isArray(parsed.picks) ? parsed.picks : [];
}

export async function curateAndStoreDailyNews(
	db: D1Database,
	apiKey: string,
	options: { model?: string; force?: boolean } = {},
): Promise<{ date: string; inserted: number; skipped: boolean }> {
	await ensureDailyNewsTable(db);
	const date = todayJstDate();

	if (!options.force) {
		const todayCount = await db
			.prepare(`SELECT COUNT(*) AS count FROM daily_tech_news WHERE published_date = ?`)
			.bind(date)
			.first<{ count: number }>();
		if (Number(todayCount?.count ?? 0) >= 3) {
			return { date, inserted: 0, skipped: true };
		}
	}

	const candidates = await fetchHnCandidates(db);
	if (candidates.length === 0) {
		return { date, inserted: 0, skipped: true };
	}

	const candidateMap = new Map(candidates.map((c) => [c.hn_id, c]));
	const model = options.model || DEFAULT_GEMINI_MODEL;
	const picks = await curateWithGemini(candidates, apiKey, model);

	const validPicks: Array<{ candidate: HnStoryCandidate; pick: GeminiCuratedPick }> = [];
	const seen = new Set<number>();
	for (const pick of picks) {
		const candidate = candidateMap.get(Number(pick.hn_id));
		if (!candidate || seen.has(candidate.hn_id)) continue;
		seen.add(candidate.hn_id);
		validPicks.push({ candidate, pick });
		if (validPicks.length >= 3) break;
	}

	if (!validPicks.length) {
		return { date, inserted: 0, skipped: false };
	}

	const stmt = db.prepare(`
		INSERT OR IGNORE INTO daily_tech_news (
			published_date, hn_id, title_en, title_ja, summary_ja, takeaway_ja,
			vocab_term, vocab_note, category, url, domain, hn_score
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`);

	await db.batch(
		validPicks.map(({ candidate, pick }) =>
			stmt.bind(
				date,
				candidate.hn_id,
				candidate.title,
				pick.title_ja.trim(),
				pick.summary_ja.trim(),
				pick.takeaway_ja.trim(),
				pick.vocab_term.trim(),
				pick.vocab_note.trim(),
				pick.category,
				candidate.url,
				candidate.domain,
				candidate.score,
			),
		),
	);

	return { date, inserted: validPicks.length, skipped: false };
}
