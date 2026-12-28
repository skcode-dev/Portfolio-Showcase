import handler, { createScheduledHandler, PluginBridge } from "@emdash-cms/cloudflare/worker";
import { curateAndStoreDailyNews } from "./lib/daily-news";

export { PluginBridge };

const emdashScheduled = createScheduledHandler();

export default {
	...handler,
	async scheduled(controller, env, ctx) {
		if (controller.cron === "0 22 * * *") {
			const workerEnv = env as { DB?: D1Database; GEMINI_API_KEY?: string; GEMINI_MODEL?: string };
			if (workerEnv.DB && workerEnv.GEMINI_API_KEY) {
				ctx.waitUntil(
					curateAndStoreDailyNews(workerEnv.DB, workerEnv.GEMINI_API_KEY, {
						model: workerEnv.GEMINI_MODEL,
					}).catch((error) => {
						console.error("[daily-news] Scheduled curation failed:", error);
					}),
				);
			}
			return;
		}
		return emdashScheduled(controller, env, ctx);
	},
} satisfies ExportedHandler;
