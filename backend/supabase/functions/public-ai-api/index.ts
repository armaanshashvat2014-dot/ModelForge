import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const DAILY_LIMIT = 10;
const MAX_BODY_CHARS = 2_000_000;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Use POST for AI requests." }, 405);

  try {
    const authHeader = req.headers.get("authorization") || "";
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    const accessToken = match?.[1]?.trim();

    if (!accessToken) {
      return json({ error: "Sign in to your ModelForge account before using AI." }, 401);
    }

    const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
    const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");

    if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !LOVABLE_API_KEY) {
      console.error("Missing required server environment configuration.");
      return json({ error: "The AI service is not configured. Contact the site administrator." }, 500);
    }

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // Validate the Supabase access token server-side. Never trust a user ID from the browser.
    const { data: userData, error: userError } = await admin.auth.getUser(accessToken);
    const user = userData?.user;

    if (userError || !user) {
      return json({ error: "Your sign-in session is invalid or expired. Please sign in again." }, 401);
    }

    if (!user.email_confirmed_at) {
      return json({ error: "Please confirm your email address before using AI." }, 403);
    }

    const rawBody = await req.text();
    if (rawBody.length > MAX_BODY_CHARS) {
      return json({ error: "The design request is too large. Use a smaller sketch or shorter prompt." }, 413);
    }

    let body: { messages?: Array<{ role?: string; content?: unknown }> };
    try {
      body = JSON.parse(rawBody);
    } catch {
      return json({ error: "Request body must be valid JSON." }, 400);
    }

    if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > 8) {
      return json({ error: "Send between 1 and 8 messages." }, 400);
    }

    // Ignore browser-supplied system instructions; the backend owns the system prompt.
    const messages = body.messages
      .filter((message) =>
        message &&
        (message.role === "user" || message.role === "assistant") &&
        (typeof message.content === "string" || Array.isArray(message.content))
      )
      .map((message) => ({ role: message.role as "user" | "assistant", content: message.content }));

    if (!messages.some((message) => message.role === "user")) {
      return json({ error: "At least one user message is required." }, 400);
    }

    const contentLength = messages.reduce((total, message) => {
      return total + (typeof message.content === "string"
        ? message.content.length
        : JSON.stringify(message.content).length);
    }, 0);

    if (contentLength > 1_500_000) {
      return json({ error: "The design input is too large. Try a smaller image." }, 413);
    }

    // Atomic per-user daily limit; only the service-role backend can call this RPC.
    const { data: usageData, error: usageError } = await admin.rpc(
      "consume_modelforge_ai_request",
      { p_user_id: user.id, p_daily_limit: DAILY_LIMIT },
    );

    if (usageError) {
      console.error("AI usage counter failed:", usageError.message);
      return json({ error: "Could not check your AI usage limit. Please try again later." }, 500);
    }

    const usage = Array.isArray(usageData) ? usageData[0] : usageData;
    if (!usage?.allowed) {
      return json({
        error: `Daily AI limit reached (${DAILY_LIMIT} refinements per account). Please try again tomorrow.`,
        requestsUsed: usage?.requests_used ?? DAILY_LIMIT,
        dailyLimit: DAILY_LIMIT,
      }, 429);
    }

    const systemPrompt = [
      "You are ModelForge's CAD design refinement assistant.",
      "Interpret the user's object, sketch, or product idea and propose a practical CAD concept.",
      "Preserve the intended purpose while improving useful proportions and manufacturable simplicity.",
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
      console.error("Lovable AI gateway returned", aiResp.status, providerMessage.slice(0, 500));
      if (aiResp.status === 429) return json({ error: "AI is busy right now. Please try again shortly." }, 429);
      if (aiResp.status === 402) return json({ error: "The AI service has run out of credits. Please contact the site administrator." }, 402);
      return json({ error: "The AI provider could not complete this request. Please try again later." }, 502);
    }

    const data = await aiResp.json();
    return json({
      ...data,
      usage: {
        requestsUsed: usage.requests_used,
        dailyLimit: DAILY_LIMIT,
        requestsRemaining: Math.max(0, DAILY_LIMIT - usage.requests_used),
      },
    });
  } catch (error) {
    console.error("ModelForge public-ai-api error:", error);
    return json({ error: "Unexpected AI service error. Please try again later." }, 500);
  }
});
