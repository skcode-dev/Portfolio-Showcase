# skCode Portfolio — EmDash

This repository contains the skCode portfolio, built with Astro and EmDash and deployed to Cloudflare Workers. Editable content lives in EmDash, with media stored in Cloudflare R2.

## Local development

Requirements: Node.js 26.14.0 and pnpm 12.29.0. The preferred Node.js version is recorded in the repository root `.node-version` file.

```sh
pnpm install
pnpm dev
```

Open <http://localhost:4321> for the site and <http://localhost:4321/_emdash/admin> for the CMS. The initial setup wizard loads the included seed content into local development storage. Use the development login shortcut shown by EmDash if this browser cannot register a passkey. Local CMS data is stored under `.wrangler/` and is not committed.

The seed is generated from the portfolio bootstrap data in `src/data/` with:

```sh
pnpm seed:generate
pnpm exec emdash seed seed/seed.json --validate
```

The CMS includes editable page copy, profile and experience, skills, projects, car ownership, international trips, Japan prefecture travel scores, running results, site labels, and navigation menu. Images are included in the seed media library.

## Cloudflare deployment

To deploy manually, authenticate with Cloudflare and run:

```sh
pnpm exec cf auth login
pnpm deploy
```

The Worker, D1, KV, R2, and cron configuration is in `cloudflare.config.ts`. GitHub Actions builds and deploys this app when changes under `emdash-site/` are pushed to `main`. CMS content changes are saved to D1 and do not require a code deployment.
