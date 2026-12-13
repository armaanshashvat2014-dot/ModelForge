const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store"
};
const DEFAULT_MODEL = "@cf/google/gemma-4-26b-a4b-it";

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...headers } });
}
function cors(request) {
  return {
    "access-control-allow-origin": request.headers.get("origin") || "*",
    "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-max-age": "86400",
    "vary": "Origin"
  };
}
function today() { return new Date().toISOString().slice(0, 10); }
function randomHex(bytes = 32) {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return [...data].map(x => x.toString(16).padStart(2, "0")).join("");
}
async function sha(value) {
  const data = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(hash)].map(x => x.toString(16).padStart(2, "0")).join("");
}
function int(value, fallback, max = 100) {
  const n = Number.parseInt(value || "", 10);
  return Number.isFinite(n) ? Math.max(1, Math.min(max, n)) : fallback;
}
async function consume(db, bucket, id, limit) {
  return db.prepare(`
    INSERT INTO usage_limits(bucket, bucket_id, usage_date, request_count)
    VALUES (?1, ?2, ?3, 1)
    ON CONFLICT(bucket, bucket_id, usage_date)
    DO UPDATE SET request_count = request_count + 1
    WHERE request_count < ?4
    RETURNING request_count
  `).bind(bucket, id, today(), limit).first();
}
async function clientHash(request, env) {
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  return sha(env.IP_HASH_PEPPER + ":" + ip);
}
async function findKey(request, env) {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token.startsWith("vaar_live_")) return null;
  const keyHash = await sha(env.KEY_HASH_PEPPER + ":" + token);
  const row = await env.DB.prepare("SELECT id, prefix, revoked_at FROM api_keys WHERE key_hash = ?1")
    .bind(keyHash).first();
  return row && !row.revoked_at ? row : null;
}
async function createKey(request, env) {
  const ip = await clientHash(request, env);
  const issue = await consume(env.DB, "issue", ip, int(env.KEY_CREATION_DAILY_LIMIT, 1, 3));
  if (!issue) return json({ error: "This network has reached its daily key-creation limit." }, 429);
  const issueGlobal = await consume(env.DB, "issue-global", "all", int(env.KEY_CREATION_GLOBAL_DAILY_LIMIT, 10, 50));
  if (!issueGlobal) return json({ error: "The shared daily developer-key creation limit has been reached." }, 429);
  let label = "My application";
  try {
    const body = await request.json();
    if (typeof body.name === "string") label = body.name.replace(/[<>\u0000-\u001f]/g, "").trim().slice(0, 48) || label;
  } catch {}
  const key = "vaar_live_" + randomHex(32);
  const prefix = key.slice(0, 18);
  const id = crypto.randomUUID();
  const keyHash = await sha(env.KEY_HASH_PEPPER + ":" + key);
  await env.DB.prepare("INSERT INTO api_keys(id,prefix,key_hash,label,created_at) VALUES(?1,?2,?3,?4,?5)")
    .bind(id, prefix, keyHash, label, new Date().toISOString()).run();
  return json({ object: "api_key", key, prefix, name: label, warning: "Copy this key now. It is shown only once." }, 201);
}
function validate(body, env) {
  if (!Array.isArray(body?.messages) || body.messages.length < 1 || body.messages.length > 12) {
    return { error: "messages must contain between 1 and 12 chat messages." };
  }
  const messages = [];
  let size = 0;
  for (const item of body.messages) {
    if (!item || !["system", "user", "assistant"].includes(item.role)) return { error: "Unsupported message role." };
    if (typeof item.content !== "string" && !Array.isArray(item.content)) return { error: "Message content must be text or a supported image array." };
    size += JSON.stringify(item.content).length;
    if (size > 700000) return { error: "Request is too large (700 KB maximum)." };
    messages.push({ role: item.role, content: item.content });
  }
  if (!messages.some(m => m.role === "user")) return { error: "At least one user message is required." };
  return {
    messages,
    model: typeof body.model === "string" ? body.model.slice(0, 150) : "auto",
    maxTokens: int(body.max_tokens, 450, int(env.MAX_OUTPUT_TOKENS, 700, 1200)),
    temperature: typeof body.temperature === "number" ? Math.max(0, Math.min(2, body.temperature)) : 0.6
  };
}
function completion(text, model, provider) {
  return {
    id: "chatcmpl-" + randomHex(12),
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    provider
  };
}
function extractText(result) {
  if (typeof result === "string") return result;
  if (typeof result?.response === "string") return result.response;
  if (typeof result?.generated_text === "string") return result.generated_text;
  if (typeof result?.choices?.[0]?.message?.content === "string") return result.choices[0].message.content;
  return JSON.stringify(result);
}
async function callWorkersAI(env, body) {
  if (!env.AI) throw new Error("Cloudflare Workers AI binding is unavailable.");
  const model = body.model.startsWith("cloudflare/") ? body.model.slice(10) : (env.DEFAULT_MODEL || DEFAULT_MODEL);
  const out = await env.AI.run(model, { messages: body.messages, max_tokens: body.maxTokens, temperature: body.temperature });
  const text = extractText(out);
  if (!text || text === "{}") throw new Error("Workers AI returned an empty answer.");
  return completion(text, model, "cloudflare-workers-ai");
}
async function callCompatible(url, key, model, body, provider) {
  if (!key) throw new Error(provider + " is not configured.");
  const response = await fetch(url, {
    method: "POST",
    headers: { authorization: "Bearer " + key, "content-type": "application/json" },
    body: JSON.stringify({ model, messages: body.messages, max_tokens: body.maxTokens, temperature: body.temperature, stream: false })
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(provider + " returned HTTP " + response.status + ": " + raw.slice(0, 180));
  const data = JSON.parse(raw);
  if (!data.choices?.[0]?.message?.content) throw new Error(provider + " returned no message.");
  return { ...data, provider };
}
async function runAI(env, body) {
  const isAuto = !body.model || body.model === "auto";
  const candidates = [];
  if (isAuto || body.model.startsWith("cloudflare/")) candidates.push(() => callWorkersAI(env, body));
  if (!body.messages.some(m => Array.isArray(m.content))) {
    if ((isAuto || body.model.startsWith("groq/")) && env.GROQ_API_KEY) {
      candidates.push(() => callCompatible("https://api.groq.com/openai/v1/chat/completions", env.GROQ_API_KEY,
        isAuto ? (env.GROQ_MODEL || "openai/gpt-oss-20b") : body.model.slice(5), body, "groq"));
    }
    if ((isAuto || body.model.startsWith("openrouter/")) && env.OPENROUTER_API_KEY) {
      candidates.push(() => callCompatible("https://openrouter.ai/api/v1/chat/completions", env.OPENROUTER_API_KEY,
        isAuto ? (env.OPENROUTER_MODEL || "openrouter/free") : body.model.slice(11), body, "openrouter"));
    }
    if ((isAuto || body.model.startsWith("gemini/")) && env.GEMINI_API_KEY) {
      candidates.push(() => callCompatible("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", env.GEMINI_API_KEY,
        isAuto ? (env.GEMINI_MODEL || "gemini-2.5-flash") : body.model.slice(7), body, "gemini"));
    }
  }
  if (!candidates.length) throw new Error("No configured AI provider supports this request.");
  const failures = [];
  for (const call of candidates) {
    try { return await call(); }
    catch (error) { failures.push(String(error.message || error)); }
  }
  throw new Error(failures.join(" | ").slice(0, 700));
}
async function chat(request, env, mode, keyRow = null) {
  const raw = await request.text();
  if (raw.length > 1000000) return json({ error: "Request is too large." }, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return json({ error: "Body must be valid JSON." }, 400); }
  const parsed = validate(body, env);
  if (parsed.error) return json({ error: parsed.error }, 400);
  const global = await consume(env.DB, "all", "requests", int(env.GLOBAL_DAILY_LIMIT, 30, 1000));
  if (!global) return json({ error: "VAAR shared daily limit reached. Try again tomorrow." }, 429);
  if (mode === "public") {
    const ip = await clientHash(request, env);
    const perIp = await consume(env.DB, "public-ip", ip, int(env.PUBLIC_IP_DAILY_LIMIT, 3, 50));
    if (!perIp) return json({ error: "This network has reached its daily public limit." }, 429);
    const pub = await consume(env.DB, "public", "all", int(env.PUBLIC_DAILY_LIMIT, 10, 100));
    if (!pub) return json({ error: "The shared public daily allowance is used up." }, 429);
  } else {
    const own = await consume(env.DB, "developer", keyRow.id, int(env.DEVELOPER_KEY_DAILY_LIMIT, 20, 200));
    if (!own) return json({ error: "This developer key has reached its daily limit." }, 429);
  }
  try { return json(await runAI(env, parsed)); }
  catch (error) { return json({ error: "No provider could complete the request.", details: String(error.message || error).slice(0, 700) }, 502); }
}
async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (request.method === "GET" && path === "/health") return json({ status: "ok", service: "VAAR API Hub", version: "0.1.0" });
  if (request.method === "GET" && path === "/v1/models") {
    return json({ object: "list", data: [
      { id: "auto", object: "model", owned_by: "vaar" },
      { id: "cloudflare/" + (env.DEFAULT_MODEL || DEFAULT_MODEL), object: "model", owned_by: "cloudflare" },
      ...(env.GROQ_API_KEY ? [{ id: "groq/" + (env.GROQ_MODEL || "openai/gpt-oss-20b"), object: "model", owned_by: "groq" }] : []),
      ...(env.OPENROUTER_API_KEY ? [{ id: "openrouter/" + (env.OPENROUTER_MODEL || "openrouter/free"), object: "model", owned_by: "openrouter" }] : []),
      ...(env.GEMINI_API_KEY ? [{ id: "gemini/" + (env.GEMINI_MODEL || "gemini-2.5-flash"), object: "model", owned_by: "google" }] : [])
    ] });
  }
  if (request.method === "POST" && path === "/v1/keys") return createKey(request, env);
  if (request.method === "POST" && path === "/public/v1/chat/completions") return chat(request, env, "public");
  if (request.method === "POST" && path === "/v1/chat/completions") {
    const key = await findKey(request, env);
    if (!key) return json({ error: "Send Authorization: Bearer vaar_live_... ." }, 401);
    return chat(request, env, "developer", key);
  }
  if (request.method === "DELETE" && path === "/v1/keys/current") {
    const key = await findKey(request, env);
    if (!key) return json({ error: "Valid VAAR key required." }, 401);
    await env.DB.prepare("UPDATE api_keys SET revoked_at = ?1 WHERE id = ?2").bind(new Date().toISOString(), key.id).run();
    return json({ revoked: true, prefix: key.prefix });
  }
  if (request.method === "GET" && path === "/v1/usage") {
    const key = await findKey(request, env);
    if (!key) return json({ error: "Valid VAAR key required." }, 401);
    const row = await env.DB.prepare("SELECT request_count FROM usage_limits WHERE bucket='developer' AND bucket_id=?1 AND usage_date=?2")
      .bind(key.id, today()).first();
    const used = row?.request_count || 0;
    const limit = int(env.DEVELOPER_KEY_DAILY_LIMIT, 20, 200);
    return json({ date: today(), requests_used: used, daily_limit: limit, requests_remaining: Math.max(0, limit-used) });
  }
  if (request.method === "GET" || request.method === "HEAD") return env.ASSETS.fetch(request);
  return json({ error: "Route not found." }, 404);
}
export default {
  async fetch(request, env) {
    const headers = cors(request);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    try {
      const response = await route(request, env);
      const merged = new Headers(response.headers);
      for (const [key, value] of Object.entries(headers)) merged.set(key, value);
      return new Response(response.body, { status: response.status, headers: merged });
    } catch (error) {
      console.error("VAAR API Hub:", error);
      return json({ error: "Internal gateway error." }, 500, headers);
    }
  }
};
