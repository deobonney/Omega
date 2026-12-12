"use strict";

const fs = require("fs");
const path = require("path");

const ConfigPath = process.env.BEYOND_CONFIG || path.join(__dirname, "..", "groq.json");
const Version = require("../package.json").version;
const MaxBody = 4 * 1024 * 1024;

let configCache = { mtime: 0, value: null, error: null };

function LoadConfig() {
  let stat;
  try {
    stat = fs.statSync(ConfigPath);
  } catch {
    configCache = { mtime: 0, value: null, error: "groq.json was not found on the server" };
    return configCache;
  }
  if (stat.mtimeMs === configCache.mtime && (configCache.value || configCache.error)) return configCache;
  try {
    const raw = JSON.parse(fs.readFileSync(ConfigPath, "utf8"));
    const available = Array.isArray(raw.available) ? raw.available.filter(m => m && typeof m.id === "string") : [];
    const models = raw.models || {};
    const value = {
      provider: raw.provider || "groq",
      baseUrl: String(raw.baseUrl || "https://api.groq.com/openai/v1").replace(/\/+$/, ""),
      apiKey: (raw.apiKey || process.env.GROQ_API_KEY || "").trim(),
      models: {
        chat: process.env.GROQ_CHAT_MODEL || models.chat || (available.find(m => !m.vision) || available[0] || {}).id || "",
        vision: process.env.GROQ_VISION_MODEL || models.vision || (available.find(m => m.vision) || {}).id || "",
        title: models.title || models.chat || ""
      },
      available,
      generation: Object.assign({ maxTokens: 8192, temperature: 0.7 }, raw.generation || {}),
      systemPrompt: typeof raw.systemPrompt === "string" ? raw.systemPrompt : ""
    };
    for (const id of [value.models.chat, value.models.vision, value.models.title]) {
      if (id && !value.available.some(m => m.id === id)) value.available.push({ id, label: id, vision: id === value.models.vision });
    }
    configCache = { mtime: stat.mtimeMs, value, error: null };
  } catch (err) {
    configCache = { mtime: stat.mtimeMs, value: null, error: "groq.json could not be parsed: " + err.message };
  }
  return configCache;
}

function ModelInfo(config, id) {
  return config.available.find(m => m.id === id) || null;
}

function PublicModel(m) {
  return {
    id: m.id,
    label: m.label || m.id,
    description: m.description || "",
    vision: !!m.vision,
    maxImages: m.vision ? m.maxImages || 5 : 0,
    contextWindow: m.contextWindow || null
  };
}

function SendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

function ReadBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === "object" && !Buffer.isBuffer(req.body)) return Promise.resolve(req.body);
    try {
      return Promise.resolve(JSON.parse(req.body.toString() || "{}"));
    } catch {
      return Promise.reject(Object.assign(new Error("The request body is not valid JSON."), { status: 400 }));
    }
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", chunk => {
      size += chunk.length;
      if (size > MaxBody) {
        reject(Object.assign(new Error("The request is too large. Try fewer or smaller images."), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch {
        reject(Object.assign(new Error("The request body is not valid JSON."), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function EstimateTokens(text) {
  return Math.ceil((text || "").length / 3.6) + 4;
}

function UserText(message) {
  let text = typeof message.content === "string" ? message.content : "";
  const files = Array.isArray(message.files) ? message.files : [];
  if (files.length) {
    const blocks = files
      .filter(f => f && typeof f.text === "string")
      .map(f => `<file name="${String(f.name || "file").replace(/"/g, "'")}">\n${f.text}\n</file>`);
    text = blocks.join("\n\n") + (text ? "\n\n" + text : "");
  }
  return text;
}

function ValidImage(url) {
  return typeof url === "string" && url.length < 12 * 1024 * 1024 && /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]/.test(url);
}

function BuildMessages(config, model, history) {
  const info = ModelInfo(config, model) || {};
  const vision = !!info.vision;
  const maxImages = vision ? info.maxImages || 5 : 0;
  const imageTokens = info.imageTokens || 1500;
  const contextWindow = info.contextWindow || 32768;
  const reserve = Math.min(config.generation.maxTokens, info.maxOutputTokens || config.generation.maxTokens);
  const date = new Date().toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  const system = config.systemPrompt ? config.systemPrompt.replace(/\{date\}/g, date) : "";

  let imagesLeft = maxImages;
  const prepared = [];
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (!m || (m.role !== "user" && m.role !== "assistant")) continue;
    if (m.role === "assistant") {
      const text = typeof m.content === "string" ? m.content : "";
      if (!text.trim()) continue;
      prepared.unshift({ message: { role: "assistant", content: text }, tokens: EstimateTokens(text) });
      continue;
    }
    const text = UserText(m);
    const images = (Array.isArray(m.images) ? m.images : []).filter(ValidImage);
    const kept = [];
    let omitted = Math.max(0, Math.min(50, Number(m.omittedImages) || 0));
    for (let j = images.length - 1; j >= 0; j--) {
      if (imagesLeft > 0) {
        kept.unshift(images[j]);
        imagesLeft--;
      } else {
        omitted++;
      }
    }
    let finalText = text;
    if (omitted) finalText = `[${omitted} earlier image${omitted > 1 ? "s were" : " was"} shared here but ${omitted > 1 ? "are" : "is"} no longer visible to you]\n` + finalText;
    if (!finalText.trim() && !kept.length) continue;
    const content = kept.length
      ? [{ type: "text", text: finalText.trim() || "Describe this image." }, ...kept.map(url => ({ type: "image_url", image_url: { url } }))]
      : finalText;
    prepared.unshift({ message: { role: "user", content }, tokens: EstimateTokens(finalText) + kept.length * imageTokens });
  }

  let budget = contextWindow - reserve - EstimateTokens(system) - 256;
  const selected = [];
  for (let i = prepared.length - 1; i >= 0; i--) {
    if (selected.length && budget - prepared[i].tokens < 0) break;
    budget -= prepared[i].tokens;
    selected.unshift(prepared[i].message);
  }
  while (selected.length && selected[0].role !== "user") selected.shift();
  return { messages: system ? [{ role: "system", content: system }, ...selected] : selected, maxTokens: reserve };
}

function ConversationHasImages(history) {
  return history.some(m => m && m.role === "user" && ((Array.isArray(m.images) && m.images.some(ValidImage)) || Number(m.omittedImages) > 0));
}

function UpstreamError(status, payload, headers) {
  const detail = payload && payload.error ? payload.error.message || payload.error.code : typeof payload === "string" ? payload : "";
  if (status === 401) return "The Groq API key was rejected. Check the key in groq.json.";
  if (status === 404) return "The selected model is not available on Groq. " + (detail || "");
  if (status === 413) return "The request is too large for this model. Try a shorter message or smaller images.";
  if (status === 429) {
    const retry = headers && headers.get ? headers.get("retry-after") : null;
    return "Groq rate limit reached." + (retry ? ` Try again in ${Math.ceil(Number(retry))} seconds.` : " Please wait a moment and try again.");
  }
  if (status >= 500) return "Groq is temporarily unavailable. Please try again shortly.";
  return detail || `Groq returned an error (${status}).`;
}

async function HandleChat(req, res) {
  const { value: config, error } = LoadConfig();
  if (!config) return SendJson(res, 500, { error });
  if (!config.apiKey) return SendJson(res, 503, { error: "No Groq API key is configured on the server. Add it to groq.json." });

  let body;
  try {
    body = await ReadBody(req);
  } catch (err) {
    return SendJson(res, err.status || 400, { error: err.message });
  }
  const history = Array.isArray(body.messages) ? body.messages.slice(-400) : [];
  if (!history.length || history[history.length - 1].role !== "user") return SendJson(res, 400, { error: "The last message must be from the user." });

  let model = typeof body.model === "string" && ModelInfo(config, body.model) ? body.model : config.models.chat;
  let routed = false;
  if (ConversationHasImages(history) && !(ModelInfo(config, model) || {}).vision) {
    if (!config.models.vision) return SendJson(res, 400, { error: "No vision model is configured, so images cannot be read." });
    model = config.models.vision;
    routed = true;
  }
  const info = ModelInfo(config, model) || {};
  const { messages, maxTokens } = BuildMessages(config, model, history);

  const controller = new AbortController();
  res.on("close", () => controller.abort());

  const payload = Object.assign(
    { temperature: config.generation.temperature },
    info.params || {},
    { model, messages, stream: true, max_completion_tokens: maxTokens }
  );

  let upstream;
  try {
    upstream = await fetch(config.baseUrl + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + config.apiKey },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
  } catch (err) {
    if (controller.signal.aborted) return;
    return SendJson(res, 502, { error: "Could not reach Groq. Check the server's internet connection." });
  }

  if (!upstream.ok) {
    let detail = null;
    try {
      detail = await upstream.json();
    } catch {}
    return SendJson(res, upstream.status === 401 ? 502 : upstream.status, { error: UpstreamError(upstream.status, detail, upstream.headers) });
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no"
  });
  res.flushHeaders && res.flushHeaders();
  const Emit = data => {
    if (!res.writableEnded) res.write("data: " + JSON.stringify(data) + "\n\n");
  };
  Emit({ t: "model", v: model, label: info.label || model, routed });

  const decoder = new TextDecoder();
  let buffer = "";
  let finish = null;
  let usage = null;
  let thinkOpen = false;
  let reasoningSent = false;
  const Reasoning = () => {
    if (!reasoningSent) Emit({ t: "reasoning" });
    reasoningSent = true;
  };
  try {
    for await (const chunk of upstream.body) {
      buffer += decoder.decode(chunk, { stream: true });
      let index;
      while ((index = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") continue;
        let event;
        try {
          event = JSON.parse(data);
        } catch {
          continue;
        }
        if (event.error) {
          Emit({ t: "error", v: event.error.message || "The model stopped with an error." });
          continue;
        }
        const choice = event.choices && event.choices[0];
        if (choice) {
          const delta = choice.delta || {};
          if (delta.reasoning) Reasoning();
          if (typeof delta.content === "string" && delta.content) {
            let text = delta.content;
            if (!thinkOpen && text.includes("<think>")) thinkOpen = true;
            if (thinkOpen) {
              const end = text.indexOf("</think>");
              if (end < 0) {
                Reasoning();
                text = "";
              } else {
                thinkOpen = false;
                text = text.slice(end + 8);
              }
            }
            if (text) Emit({ t: "content", v: text });
          }
          if (choice.finish_reason) finish = choice.finish_reason;
        }
        if (event.x_groq && event.x_groq.usage) usage = event.x_groq.usage;
        if (event.usage) usage = event.usage;
      }
    }
    Emit({ t: "done", finish, usage: usage ? { prompt: usage.prompt_tokens, completion: usage.completion_tokens } : null });
  } catch (err) {
    if (!controller.signal.aborted) Emit({ t: "error", v: "The connection to Groq was interrupted." });
  }
  res.end();
}

async function HandleTitle(req, res) {
  const { value: config, error } = LoadConfig();
  if (!config) return SendJson(res, 500, { error });
  if (!config.apiKey) return SendJson(res, 503, { error: "No API key configured." });
  let body;
  try {
    body = await ReadBody(req);
  } catch (err) {
    return SendJson(res, err.status || 400, { error: err.message });
  }
  const prompt = String(body.prompt || "").slice(0, 2000);
  const reply = String(body.reply || "").slice(0, 1500);
  if (!prompt.trim()) return SendJson(res, 400, { error: "Missing prompt." });
  const model = config.models.title || config.models.chat;
  const info = ModelInfo(config, model) || {};
  const params = Object.assign({}, info.params || {});
  if ("reasoning_effort" in params) params.reasoning_effort = "low";
  try {
    const upstream = await fetch(config.baseUrl + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + config.apiKey },
      body: JSON.stringify(Object.assign(params, {
        model,
        temperature: 0.3,
        max_completion_tokens: 1024,
        messages: [
          { role: "system", content: "Write a short title (2 to 6 words) for a chat that starts with the exchange below. Reply with the title only, no quotes, no punctuation at the end." },
          { role: "user", content: `User: ${prompt}\n\nAssistant: ${reply}` }
        ]
      })),
      signal: AbortSignal.timeout(20000)
    });
    const data = await upstream.json().catch(() => null);
    if (!upstream.ok) return SendJson(res, 502, { error: UpstreamError(upstream.status, data, upstream.headers) });
    let title = (data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || "";
    title = title.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/["*#`]/g, "").split("\n").map(s => s.trim()).filter(Boolean)[0] || "";
    title = title.replace(/[.:;]+$/, "").slice(0, 60);
    if (!title) return SendJson(res, 502, { error: "No title generated." });
    SendJson(res, 200, { title });
  } catch {
    SendJson(res, 502, { error: "Could not generate a title." });
  }
}

let statusCache = { at: 0, key: "", value: null };

async function HandleStatus(req, res) {
  const { value: config, error } = LoadConfig();
  if (!config) return SendJson(res, 200, { ok: false, state: "error", message: error, version: Version });
  const base = {
    version: Version,
    provider: config.provider,
    models: { chat: config.models.chat, vision: config.models.vision },
    available: config.available.map(PublicModel)
  };
  if (!config.apiKey) return SendJson(res, 200, Object.assign(base, { ok: false, state: "unconfigured", message: "No API key is configured on the server." }));
  const fresh = new URL(req.url, "http://x").searchParams.has("refresh");
  const cacheKey = config.apiKey + config.baseUrl;
  if (!fresh && statusCache.value && statusCache.key === cacheKey && Date.now() - statusCache.at < 60000) {
    return SendJson(res, 200, Object.assign(base, statusCache.value));
  }
  const started = Date.now();
  let result;
  try {
    const upstream = await fetch(config.baseUrl + "/models", {
      headers: { Authorization: "Bearer " + config.apiKey },
      signal: AbortSignal.timeout(8000)
    });
    const data = await upstream.json().catch(() => null);
    if (!upstream.ok) {
      result = { ok: false, state: "error", message: UpstreamError(upstream.status, data, upstream.headers) };
    } else {
      const ids = new Set(((data && data.data) || []).map(m => m.id));
      const missing = [config.models.chat, config.models.vision].filter(id => id && !ids.has(id));
      result = {
        ok: true,
        state: "connected",
        latency: Date.now() - started,
        message: missing.length ? "Not offered by the provider: " + missing.join(", ") : "Connected",
        unavailable: config.available.filter(m => !ids.has(m.id)).map(m => m.id)
      };
    }
  } catch {
    result = { ok: false, state: "unreachable", message: "The server could not reach Groq." };
  }
  statusCache = { at: Date.now(), key: cacheKey, value: result };
  SendJson(res, 200, Object.assign(base, result));
}

module.exports = { HandleChat, HandleTitle, HandleStatus, SendJson, LoadConfig };
