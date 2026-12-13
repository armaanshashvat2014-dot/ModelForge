# VAAR API Hub — inside ModelForge

VAAR API Hub lives inside the existing ModelForge repository. Its public dashboard is served by GitHub Pages, while the API runtime is a Cloudflare Worker deployed from this same repository.

- GitHub Pages dashboard: `https://armaanshashvat2014-dot.github.io/ModelForge/vaar-api-hub/`
- Worker name: `modelforge-vaar-api`
- Default model: `@cf/google/gemma-4-26b-a4b-it`

## Two ways to use the gateway

### Public/keyless
`POST /public/v1/chat/completions`

No VAAR key is required. This route is intended for ModelForge and other small demos. The starter defaults are:
- 3 public requests per network per UTC day;
- 10 public requests total per UTC day;
- 30 total requests across all routes per UTC day.

### Developer keys
Create a personal key with `POST /v1/keys`. The full `vaar_live_...` value is returned only once. Only its SHA-256 hash and a short prefix are stored in D1.

Use the key with `POST /v1/chat/completions` and `Authorization: Bearer vaar_live_...`.

Default developer-key quota is 20 requests per key per UTC day. Key creation is limited to one per network and 10 total per UTC day. A key can be revoked through `DELETE /v1/keys/current`. Usage can be checked through `GET /v1/usage`.

Other routes:
- `GET /health`
- `GET /v1/models`

All chat-completion routes accept an OpenAI-style `messages` array. The Worker returns an OpenAI-style chat completion.

## Provider routing

Cloudflare Workers AI is the default provider, using the free-plan-available Gemma 4 model configured in `wrangler.toml`. The Worker can optionally fall back to Groq, OpenRouter, and Gemini when their server-side API keys are configured.

A provider's free allocation is not unlimited and may change. The gateway has additional daily caps so a single visitor cannot consume the entire provider allocation. If all providers are unavailable or their quotas are exhausted, the endpoint returns an error instead of pretending the request succeeded.

The Workers AI Free plan currently includes 10,000 Neurons per day; exceeding that allocation causes further requests to fail on the Free plan. See the current [Cloudflare Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/) and [Gemma 4 model page](https://developers.cloudflare.com/workers-ai/models/gemma-4-26b-a4b-it/).

## Deploy the backend

GitHub Pages cannot execute backend code. The Worker is deployed to Cloudflare, with deployment automation stored in this same GitHub repository.

### 1. Create a D1 database

In the Cloudflare dashboard, open **Storage & Databases → D1 SQL Database** (the label may vary), create a database named:

`modelforge-vaar-api`

Copy its database ID.

### 2. Create a Cloudflare API token

Create a token for GitHub Actions. It needs:
- Workers product **Admin** for the first deployment, because the Worker does not exist yet. After the Worker has been created, the permission can be narrowed to **Editor** for subsequent deployments.
- D1 **Edit** to apply migrations.

Cloudflare's current permission documentation explains the difference between Workers Admin and Editor: https://developers.cloudflare.com/workers/authorization/workers/

### 3. Create persistent hash peppers

Generate two different random values on your own computer. On a terminal with OpenSSL, run this twice:

```bash
openssl rand -hex 32
```

Keep the values private. They are long-term server secrets used to hash developer keys and network identifiers. Do not change them after deployment, or existing VAAR keys will stop validating.

### 4. Add GitHub Actions secrets

In this repository, open **Settings → Secrets and variables → Actions → New repository secret**.

Required secrets:
- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_D1_DATABASE_ID`
- `VAAR_KEY_HASH_PEPPER`
- `VAAR_IP_HASH_PEPPER`

Optional provider fallback secrets:
- `GROQ_API_KEY`
- `OPENROUTER_API_KEY`
- `GEMINI_API_KEY`

The optional provider keys are not needed for the Cloudflare Workers AI default provider. Do not put any secret in website JavaScript, HTML, or the public GitHub repository.

### 5. Deploy

Open **Actions → Deploy ModelForge VAAR API Hub → Run workflow** on the `main` branch.

The workflow:
1. Installs Wrangler and checks the Worker, dashboard, and ModelForge editor JavaScript.
2. Inserts the D1 database ID into a temporary deployment config on the GitHub runner.
3. Applies D1 migrations.
4. Deploys the Worker.
5. Uploads the persistent hashing peppers and any optional provider secrets.

After the initial deployment, pushes to `vaar-api-hub/**` automatically run the deployment workflow.

## Connect ModelForge's AI Refiner

After deployment, Cloudflare shows a Worker URL similar to:

`https://modelforge-vaar-api.<your-workers-subdomain>.workers.dev`

Update both public config files:
- `vaar-api-hub/config.js`
- `vaar-api-hub/public/config.js`

Set the public base URL (it is not a secret):

```js
window.MODELFORGE_VAAR_API_BASE = "https://modelforge-vaar-api.<your-workers-subdomain>.workers.dev";
```

The ModelForge editor reads this config. When a visitor has not entered a personal `mle_` key, the AI Refiner uses:

`POST <worker-url>/public/v1/chat/completions`

Visitors therefore do not need their own API key. Until the Worker is deployed and its URL is added to both config files, the keyless route cannot work; the existing personal `mle_` key path remains available as a temporary fallback.

## GitHub Pages

The static dashboard is at:

`https://armaanshashvat2014-dot.github.io/ModelForge/vaar-api-hub/`

It can display the playground, request available models, and create developer keys once connected to the deployed Worker. The dashboard does not contain provider credentials.

## Fair-use and privacy notes

- Daily caps are enforced on the Worker, not in browser JavaScript.
- Developer keys are stored as hashes; the original key is returned only when created.
- Raw client IP addresses are not stored by this starter; a keyed hash is used for network-level quotas.
- Shared public requests use the project owner's provider allocation. Keep conservative limits, monitor usage, and do not promise unlimited free access.
- Do not send confidential or sensitive information through a shared public endpoint.
