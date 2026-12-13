import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const ALLOWED_ORIGIN = "https://armaanshashvat2014-dot.github.io";
const IP_DAILY_LIMIT = 10;
const GLOBAL_DAILY_LIMIT = 100;
const MAX_BODY_CHARS = 2_000_000;

function corsHeaders(origin: string | null) {
  return {
    "Access-Control-Allow-Origin": origin === ALLOWED_ORIGIN ? ALLOWED_ORIGIN : ALLOWED_ORIGIN,
    "Access-Control-Allow-Headers": "content-type, authorization",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Cache-Control": "no-store",
  };
}

function json(data: unknown, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json" },
  });
}

async function sha256(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function getClientIp(req: Request): string | null {
  // Supabase's edge proxy supplies these forwarding headers.
  const cloudflareIp = req.headers.get("cf-connecting-ip")?.trim();
  const realIp = req.headers.get("x-real-ip")?.trim();
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return cloudflareIp || realIp || forwarded || null;
}

serve(async (req: Request) => {
  const origin = req.headers.get("origin");

  if (req.method === "OPTIONS") {
    if (origin && origin !== ALLOWED_ORIGIN) {
      return new Response(null, { status: 403, headers: corsHeaders(origin) });
    }
    return new Response(null, { headers: corsHeaders(origin) });
  }

  if (req.method !== "POST") {
    return json({ error: "Use POST for AI requests." }, 405, origin);
  }

  // Browser CORS is not authentication, but reject unexpected website origins too.
  if (origin && origin !== ALLOWED_ORIGIN) {
    return json({ error: "This AI endpoint is available through ModelForge only." }, 403, origin);
  }

  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
    const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");

    if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !LOVABLE_API_KEY) {
      console.error("Missing required backend environment configuration.");
      return json({ error: "The AI service is not configured. Please contact the site administrator." }, 500, origin);
    }

    const clientIp = getClientIp(req);
    if (!clientIp) {
      return json({ error: "Could not identify the network for the public fair-use limit. Please try again later." }, 503, origin);
    }

    // Hash the address with a server-only secret. Raw IP addresses are never stored.
    const ipHash = await sha256(SERVICE_ROLE_KEY + ":" + clientIp);

    const rawBody = await req.text();
    if (rawBody.length > MAX_BODY_CHARS) {
      return json({ error: "The design request is too large. Use a smaller sketch or shorter prompt." }, 413, origin);
    }

    let body: { messages?: Array<{ role?: string; content?: unknown }> };
    try {
      body = JSON.parse(rawBody);
    } catch {
      return json({ error: "Request body must be valid JSON." }, 400, origin);
    }

    if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > 8) {
      return json({ error: "Send between 1 and 8 messages." }, 400, origin);
    }

    const messages = body.messages
      .filter((message) =>
        message &&
        (message.role === "user" || message.role === "assistant") &&
        (typeof message.content === "string" || Array.isArray(message.content))
      )
      .map((message) => ({
        role: message.role as "user" | "assistant",
        content: message.content,
      }));

    if (!messages.some((message) => message.role === "user")) {
      return json({ error: "At least one user message is required." }, 400, origin);
    }

    const messageSize = messages.reduce((total, message) => {
      return total + (typeof message.content === "string"
        ? message.content.length
        : JSON.stringify(message.content).length);
    }, 0);

    if (messageSize > 1_500_000) {
      return json({ error: "The design input is too large. Try a smaller image." }, 413, origin);
    }

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: usageData, error: usageError } = await admin.rpc(
      "consume_modelforge_public_ai_request",
      {
        p_ip_hash: ipHash,
        p_ip_daily_limit: IP_DAILY_LIMIT,
        p_global_daily_limit: GLOBAL_DAILY_LIMIT,
      },
    );

    if (usageError) {
      console.error("Public AI rate-limit check failed:", usageError.message);
      return json({ error: "Could not check AI fair-use limits. Please try again later." }, 500, origin);
    }

    const usage = Array.isArray(usageData) ? usageData[0] : usageData;
    if (!usage?.allowed) {
      if (usage?.reason === "global_limit") {
        return json({
          error: "ModelForge's shared daily AI allowance has been reached. Please try again tomorrow.",
          dailyLimit: GLOBAL_DAILY_LIMIT,
        }, 429, origin);
      }
      return json({
        error: "This network has reached its daily AI limit. Please try again tomorrow.",
        requestsUsed: usage?.ip_requests ?? IP_DAILY_LIMIT,
        dailyLimit: IP_DAILY_LIMIT,
      }, 429, origin);
    }

    const systemPrompt = [
      "You are ModelForge's CAD design refinement assistant.",
      "Interpret the user's object, sketch, or product idea and propose a practical CAD concept.",
      "Preserve the intended function while improving useful proportions and simple manufacturable geometry.",
      "Return ONLY valid JSON with this exact shape:",
      '{"name":"short design name","geometryType":"box|sphere|cylinder|cone|torus","dimensions":{"x":20,"y":20,"z":20},"description":"brief explanation"}.',
      "All dimensions must be positive numbers in millimetres. Do not return markdown or text outside the JSON.",
    ].join(" ");

    const aiResp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${LOVABLE_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "google/gemini-3-flash-preview",
        messages: [
          { role: "system", content: systemPrompt },
          ...messages,
        ],
      }),
    });

    if (!aiResp.ok) {
      const providerMessage = await aiResp.text();
      console.error("Lovable AI gateway returned", aiResp.status, providerMessage.slice(0, 400));
      if (aiResp.status === 429) return json({ error: "AI is busy. Please try again shortly." }, 429, origin);
      if (aiResp.status === 402) return json({ error: "The shared AI allowance is temporarily unavailable. Please try again later." }, 402, origin);
      return json({ error: "The AI provider could not complete this request. Please try again later." }, 502, origin);
    }

    const data = await aiResp.json();
    return json({
      ...data,
      usage: {
        networkRequestsUsed: usage.ip_requests,
        networkDailyLimit: IP_DAILY_LIMIT,
        sharedRequestsUsed: usage.global_requests,
        sharedDailyLimit: GLOBAL_DAILY_LIMIT,
      },
    }, 200, origin);
  } catch (error) {
    console.error("ModelForge public-ai-api error:", error);
    return json({ error: "Unexpected AI service error. Please try again later." }, 500, origin);
  }
});
