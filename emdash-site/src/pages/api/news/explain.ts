import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { getDailyNewsById, resolveGeminiConfig } from "../../../lib/daily-news";

const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_REQUESTS = 12;
const ipHits = new Map<string, number[]>();

function isRateLimited(ip: string): boolean {
	const now = Date.now();
	const recent = (ipHits.get(ip) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
	if (recent.length >= RATE_MAX_REQUESTS) {
		ipHits.set(ip, recent);
		return true;
	}
	recent.push(now);
	ipHits.set(ip, recent);
	return false;
}

const MODE_INSTRUCTIONS: Record<string, string> = {
	background:
		"このニュースの英語タイトルに書かれている技術トピックについて、エンジニア向けに背景・仕組み・注目されている理由をわかりやすく3〜5文の日本語で解説してください。",
	beginner:
		"この技術トピックについて、専門用語をかみ砕いて身近なたとえ話を交えながら、3〜4文の日本語でやさしく説明してください。",
};

export const POST: APIRoute = async ({ request }) => {
	const workerEnv = env as { DB?: D1Database; GEMINI_API_KEY?: string; GEMINI_MODEL?: string };
	const { apiKey, model } = resolveGeminiConfig(workerEnv);
	if (!workerEnv.DB) {
		return new Response("Database binding is unavailable.", { status: 503 });
	}
	if (!apiKey) {
		return new Response(
			"GEMINI_API_KEY が未設定のためライブ解説を利用できません。管理者が設定すると利用可能になります。",
			{ status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } },
		);
	}

	const clientIp =
		request.headers.get("cf-connecting-ip") ||
		request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
		"local";
	if (isRateLimited(clientIp)) {
		return new Response(
			"リクエストが集中しています。少し時間をおいてから再度お試しください。",
			{ status: 429, headers: { "Content-Type": "text/plain; charset=utf-8" } },
		);
	}

	let body: { itemId?: unknown; mode?: unknown; question?: unknown };
	try {
		body = (await request.json()) as { itemId?: unknown; mode?: unknown; question?: unknown };
	} catch {
		return new Response("Invalid JSON payload.", { status: 400 });
	}

	const itemId = Number(body.itemId);
	if (!Number.isInteger(itemId) || itemId <= 0) {
		return new Response("Invalid itemId.", { status: 400 });
	}

	const item = await getDailyNewsById(workerEnv.DB, itemId);
	if (!item) {
		return new Response("News item not found.", { status: 404 });
	}

	const rawQuestion = typeof body.question === "string" ? body.question.trim().slice(0, 140) : "";
	const modeKey = typeof body.mode === "string" && body.mode in MODE_INSTRUCTIONS ? body.mode : "background";
	const taskInstruction = rawQuestion
		? `ユーザーからの質問（このニュースの技術トピックに関する範囲のみ回答し、無関係な依頼は丁寧に断ること）: ${rawQuestion}`
		: MODE_INSTRUCTIONS[modeKey];

	const prompt = [
		"あなたはWebエンジニア向けポートフォリオサイトのAIアシスタントです。",
		"以下のニュースの公開タイトル・メタ情報をもとに、簡潔で正確な日本語で回答してください。",
		"注意: 元記事の本文は読んでいないため、タイトルから推測できない具体的な数値や引用を創作しないでください。一般的な技術知識として解説してください。",
		"マークダウンの見出し（#）は使わず、簡潔な段落または「・」の箇条書きで250〜400文字程度に収めてください。",
		"",
		`英語タイトル: ${item.title_en}`,
		`日本語タイトル訳: ${item.title_ja}`,
		`カテゴリ: ${item.category}`,
		`出典ドメイン: ${item.domain}`,
		`概要: ${item.summary_ja}`,
		"",
		taskInstruction,
	].join("\n");

	const upstream = await fetch(
		`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
		{
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"x-goog-api-key": apiKey,
			},
			body: JSON.stringify({
				contents: [{ role: "user", parts: [{ text: prompt }] }],
				generationConfig: {
					temperature: 0.5,
					maxOutputTokens: 512,
				},
			}),
		},
	);

	if (upstream.status === 429) {
		return new Response(
			"現在 Gemini API の無料枠レート上限に達しています。1分ほど待ってから再度お試しください。",
			{ status: 429, headers: { "Content-Type": "text/plain; charset=utf-8" } },
		);
	}
	if (!upstream.ok || !upstream.body) {
		return new Response("AI応答の取得に失敗しました。しばらくしてからお試しください。", {
			status: 502,
			headers: { "Content-Type": "text/plain; charset=utf-8" },
		});
	}

	const decoder = new TextDecoder();
	const encoder = new TextEncoder();
	const reader = upstream.body.getReader();

	const stream = new ReadableStream<Uint8Array>({
		async start(controller) {
			let buffer = "";
			try {
				while (true) {
					const { done, value } = await reader.read();
					if (done) break;
					buffer += decoder.decode(value, { stream: true });
					const lines = buffer.split("\n");
					buffer = lines.pop() ?? "";
					for (const line of lines) {
						const trimmed = line.trim();
						if (!trimmed.startsWith("data:")) continue;
						const jsonStr = trimmed.slice(5).trim();
						if (!jsonStr || jsonStr === "[DONE]") continue;
						try {
							const parsed = JSON.parse(jsonStr) as {
								candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
							};
							const text = parsed.candidates?.[0]?.content?.parts
								?.map((part) => part.text ?? "")
								.join("");
							if (text) controller.enqueue(encoder.encode(text));
						} catch {
							// Ignore partial SSE JSON frames
						}
					}
				}
			} finally {
				reader.releaseLock();
				controller.close();
			}
		},
	});

	return new Response(stream, {
		status: 200,
		headers: {
			"Content-Type": "text/plain; charset=utf-8",
			"Cache-Control": "no-store",
		},
	});
};
