# ModelForge AI backend

The files in this folder are backend source and SQL. GitHub Pages does **not** deploy them.

## Current live behaviour

The currently deployed `public-ai-api` still requires a personal `mle_` API key in the browser. That is why each visitor currently has to provide a key.

The AI provider key is a different secret: `LOVABLE_API_KEY`. It belongs only in Lovable Cloud's server-side Secrets / Edge Function environment. Never put either private key in `editor.js`, HTML, or GitHub Pages.

## Public access without visitor API keys

When Lovable credits are available, deploy the public-access variant:

1. In Lovable Cloud, keep the existing server-side secrets:
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `LOVABLE_API_KEY`
2. Run `supabase/migrations/20261213010000_modelforge_public_ai_limits.sql` using Lovable Cloud's database tools / SQL editor.
3. Replace the deployed `public-ai-api` Edge Function with `public-access/public-ai-api.ts`, then deploy it.
4. This variant does not ask visitors for `mle_` keys. It keeps the provider key on the server and applies:
   - 10 requests per network per UTC day;
   - 100 requests total across ModelForge per UTC day;
   - request-size validation and origin checks.
5. The frontend now allows the key field to be left blank. After the public Edge Function is deployed, visitors can refine designs without entering any key. The personal-key field can be removed later; while the old function is still deployed, users who leave it blank will receive the expected missing-key 401.

**Cost warning:** Public requests consume the owner's Lovable AI allowance. The global daily cap is intentionally conservative. A visitor can still invoke the public endpoint outside the website, so CORS alone is not security; the server-side rate limits are essential. Consider adding a CAPTCHA/Turnstile challenge and monitoring usage before promoting the feature widely.

## Existing authenticated/private variant

`supabase/functions/public-ai-api/index.ts` and `supabase/migrations/20261213000000_modelforge_ai_usage.sql` are the earlier sign-in-based option. Do not mix its session-token requirement with the public-access variant above.

## AI shape behaviour

The frontend currently asks the AI for one base solid type (`box`, `sphere`, `cylinder`, `cone`, or `torus`) plus overall dimensions. It scales that primitive; it does not generate a detailed custom mesh yet. The refiner first creates a preview. The visitor must click **Apply to workspace** to add it to the 3D scene.
