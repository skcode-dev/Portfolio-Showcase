import { bindings, defineConfig, triggers } from "cf/config";

/**
 * Secret-like files were detected but not read or migrated: .env, dist/server/.dev.vars. Only `secrets.required` entries are migrated.
 * @see https://developers.cloudflare.com/workers/configuration/secrets/
 */

export default defineConfig({
	worker: {
		name: "skcode",
		compatibilityDate: "2026-02-24",
		compatibilityFlags: [
			"nodejs_compat",
		],
		entrypoint: "./src/worker.ts",
		triggers: [
			triggers.scheduled({
				schedule: "* * * * *",
			}),
			triggers.scheduled({
				schedule: "0 22 * * *",
			}),
		],
		env: {
			EMDASH_ENCRYPTION_KEY: bindings.secret(),
			GEMINI_API_KEY: bindings.secret(),
			DB: bindings.d1({
				name: "skcode-portfolio",
				id: "57db5dcc-3ea7-460e-8d2b-b73bedcd69ae",
			}),
			SESSION: bindings.kv({
				id: "f45df256bb5141959104869ed872ea65",
			}),
			MEDIA: bindings.r2({
				name: "skcode-portfolio-media",
			}),
		},
	},
});
