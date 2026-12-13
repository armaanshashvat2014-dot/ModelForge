const $ = id => document.getElementById(id);
function cleanBase(value) {
  try {
    const u = new URL(String(value || "").trim());
    if (u.protocol !== "https:" && u.hostname !== "localhost") return "";
    return u.origin.replace(/\/$/, "");
  } catch { return ""; }
}
let API_BASE = cleanBase(window.MODELFORGE_VAAR_API_BASE || localStorage.getItem("modelforgeVaarApiBase")) ||
  (location.hostname.endsWith(".workers.dev") ? location.origin : "");
function updateConnection() {
  $("apiBaseInput").value = API_BASE;
  $("baseUrl").textContent = API_BASE || "Not connected";
  $("connectionStatus").textContent = API_BASE
    ? "Gateway URL saved. Loading available models…"
    : "Dashboard is hosted in ModelForge. Deploy the Worker, then paste its URL here.";
}
function baseOrThrow() {
  if (!API_BASE) throw new Error("Connect your deployed VAAR Worker URL above first.");
  return API_BASE;
}
$("year").textContent = new Date().getFullYear();
updateConnection();
async function loadModels() {
  if (!API_BASE) return;
  try {
    const r = await fetch(API_BASE + "/v1/models");
    if (!r.ok) throw new Error("Model list returned HTTP " + r.status);
    const data = await r.json();
    $("modelSelect").innerHTML = '<option value="auto">Auto — best available</option>';
    for (const m of data.data || []) {\n      if (m.id === "auto") continue;
      const option = document.createElement("option");
      option.value = m.id;
      option.textContent = m.id;
      $("modelSelect").append(option);
    }
    $("connectionStatus").textContent = "Connected to VAAR API Hub.";
    $("playgroundStatus").textContent = "Public mode is ready. No personal key is needed.";
  } catch (e) {
    $("connectionStatus").textContent = e.message || "Could not reach the Worker.";
  }
}
$("saveApiBase").addEventListener("click", () => {
  const base = cleanBase($("apiBaseInput").value);
  if (!base) { $("connectionStatus").textContent = "Enter a valid HTTPS Worker URL."; return; }
  API_BASE = base;
  localStorage.setItem("modelforgeVaarApiBase", base);
  updateConnection();
  loadModels();
});
$("sendPrompt").addEventListener("click", async () => {
  const prompt = $("prompt").value.trim();
  if (!prompt) { $("playgroundStatus").textContent = "Enter a prompt first."; return; }
  const button = $("sendPrompt");
  button.disabled = true; button.textContent = "Sending…";
  $("responseText").textContent = "Waiting for AI response…";
  $("playgroundStatus").textContent = "Routing request…";
  const start = performance.now();
  try {
    const r = await fetch(baseOrThrow() + "/public/v1/chat/completions", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: $("modelSelect").value || "auto", messages: [{ role: "user", content: prompt }], max_tokens: 450 })
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || "Request failed with HTTP " + r.status);
    $("responseText").textContent = data.choices?.[0]?.message?.content || JSON.stringify(data, null, 2);
    $("responseProvider").textContent = "Provider: " + (data.provider || data.model || "available model");
    $("responseLatency").textContent = Math.round(performance.now() - start) + " ms";
    $("playgroundStatus").textContent = "Success. Response received.";
  } catch (e) {
    $("responseText").textContent = e.message;
    $("responseProvider").textContent = "Provider: unavailable";
    $("responseLatency").textContent = Math.round(performance.now() - start) + " ms";
    $("playgroundStatus").textContent = "Request failed.";
  } finally { button.disabled = false; button.textContent = "Send request →"; }
});
$("createKey").addEventListener("click", async () => {
  const button = $("createKey");
  button.disabled = true; button.textContent = "Generating…"; $("newKeyWrap").hidden = true;
  try {
    const r = await fetch(baseOrThrow() + "/v1/keys", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: $("keyName").value.trim() || "My application" })
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || "Key creation failed with HTTP " + r.status);
    $("newKeyValue").textContent = data.key;
    $("newKeyWrap").hidden = false;
    $("keyStatus").textContent = "Key created. Copy it now; it is shown only once.";
  } catch (e) { $("keyStatus").textContent = e.message; }
  finally { button.disabled = false; button.textContent = "Generate developer key →"; }
});
$("copyKey").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("newKeyValue").textContent); $("copyKey").textContent = "Copied"; }
  catch { $("copyKey").textContent = "Select and copy"; }
});
$("copyResponse").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("responseText").textContent); $("copyResponse").textContent = "Copied"; }
  catch { $("copyResponse").textContent = "Select and copy"; }
});
$("copyBaseUrl").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(API_BASE); $("copyBaseUrl").textContent = "Copied"; }
  catch { $("copyBaseUrl").textContent = "Select and copy"; }
});
loadModels();
