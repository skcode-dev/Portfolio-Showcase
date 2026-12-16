# skCode Portfolio

The portfolio is built with Astro and EmDash and runs on Cloudflare Workers. Site content is edited in EmDash, stored in D1, and media is stored in R2.

## Run locally

```sh
cd emdash-site
pnpm install
pnpm dev
```

Open <http://localhost:4321> for the public site and <http://localhost:4321/_emdash/admin> for the CMS.

## Deploy

GitHub Actions deploys changes under `emdash-site/` to the Cloudflare Worker when they are pushed to `main`. CMS content edits are saved directly to Cloudflare and do not require a code deployment.

For a manual deployment, see [`emdash-site/README.md`](emdash-site/README.md).
