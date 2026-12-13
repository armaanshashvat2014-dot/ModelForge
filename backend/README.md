# ModelForge AI backend deployment

This folder contains the server-side files for the ModelForge AI Refiner. These files are **not** deployed by GitHub Pages.

## 1. Create the daily usage counter

In the Supabase project `raujzsawwpmixwlcgcgs`, open **SQL Editor**, paste and run:

`supabase/migrations/20261213000000_modelforge_ai_usage.sql`

The migration creates an RLS-protected usage table and an atomic RPC. The default limit in the Edge Function is **10 requests per account per UTC day**.

## 2. Update the Edge Function

In Lovable/Supabase, open the existing `public-ai-api` Edge Function and replace its code with:

`supabase/functions/public-ai-api/index.ts`

Deploy the function after saving. Keep the platform's JWT verification enabled (the default). The function expects a signed-in Supabase user's access token in the Authorization header.

The function uses these server-side environment values:
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `LOVABLE_API_KEY`

Do not put the service-role key or Lovable AI key in ModelForge's browser code or GitHub repository. They must remain server-side secrets.

## 3. Enable verified email accounts

In Supabase **Authentication → URL Configuration**, add:

`https://armaanshashvat2014-dot.github.io/ModelForge/editor.html`

to the allowed redirect URLs. Keep email confirmation enabled so new accounts must verify their email before using the AI.

## 4. Add the browser-safe public key

The frontend needs the project's **publishable key** (preferred) or legacy **anon public key**. It is designed for browser use; it is not the service-role key.

In `editor.js`, replace `PASTE_SUPABASE_PUBLISHABLE_OR_ANON_KEY_HERE` with that public key. Never paste a secret/service-role key there.

## 5. Verify

After the GitHub Pages deployment and Edge Function deployment complete:
1. Open the editor and create an account.
2. Confirm the email, then sign in.
3. Use Text idea or select a model and click Refine design.
4. The backend should reject signed-out requests and enforce the per-account daily cap.
