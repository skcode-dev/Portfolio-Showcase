import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { curateAndStoreDailyNews, resolveGeminiConfig } from "../../../lib/daily-news";

export const POST: APIRoute = async ({ request }) => {
	const workerEnv = env as {
		DB?: D1Database;
		GEMINI_API_KEY?: string;
		GEMINI_MODEL?: string;
		NEWS_ADMIN_TOKEN?: string;
	};
	const { apiKey, model } = resolveGeminiConfig(workerEnv);

	const authHeader = request.headers.get("authorization") || "";
	const hasValidToken =
		Boolean(workerEnv.NEWS_ADMIN_TOKEN) && authHeader === `Bearer ${workerEnv.NEWS_ADMIN_TOKEN}`;

	if (!import.meta.env.DEV && !hasValidToken) {
		return new Response(JSON.stringify({ error: "Forbidden" }), {
			status: 403,
			headers: { "Content-Type": "application/json" },
		});
	}

	if (!workerEnv.DB) {
		return new Response(JSON.stringify({ error: "DB binding is unavailable" }), {
			status: 503,
			headers: { "Content-Type": "application/json" },
		});
	}

	if (!apiKey) {
		return new Response(
			JSON.stringify({
				error: "GEMINI_API_KEY is not set. Add it to emdash-site/.env (local) or Cloudflare Workers Secrets.",
			}),
			{ status: 503, headers: { "Content-Type": "application/json" } },
		);
	}

	const url = new URL(request.url);
	const force = url.searchParams.get("force") === "1";

	try {
		const result = await curateAndStoreDailyNews(workerEnv.DB, apiKey, {
			model,
			force,
		});
		return new Response(JSON.stringify({ ok: true, ...result }), {
			status: 200,
			headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : "Failed to curate daily news";
		return new Response(JSON.stringify({ ok: false, error: message }), {
			status: 500,
			headers: { "Content-Type": "application/json" },
		});
	}
};
