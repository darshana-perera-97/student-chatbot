require("dotenv").config();

const http = require("http");
const fs = require("fs");
const path = require("path");
const OpenAI = require("openai");
const SYSTEM_PROMPT = require("./systemPrompt");
const chatStore = require("./chatStore");
const studentStore = require("./studentStore");

const PORT = process.env.PORT || 6090;
const BUILD_DIR = path.resolve(__dirname, "..", "frontend", "build");
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";
const MAX_HISTORY_MESSAGES = 40;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".map": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

let openaiClient = null;
function getOpenAI() {
  if (!process.env.OPENAI_API_KEY) return null;
  if (!openaiClient) {
    openaiClient = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }
  return openaiClient;
}

function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        if (!raw.trim()) return resolve({});
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

function json(res, status, obj) {
  setCors(res);
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(obj));
}

/** Accept chatId or sessionId (same value links students + chats) */
function sessionIdFromBody(body) {
  if (!body || typeof body !== "object") return "";
  const c = typeof body.chatId === "string" ? body.chatId.trim() : "";
  const s = typeof body.sessionId === "string" ? body.sessionId.trim() : "";
  return c || s || "";
}

function sessionIdFromQuery(url) {
  return (
    url.searchParams.get("chatId") ||
    url.searchParams.get("sessionId") ||
    ""
  ).trim();
}

const CHAT_LOG_PREVIEW_LEN = 500;

function previewText(text) {
  const s = String(text ?? "");
  if (s.length <= CHAT_LOG_PREVIEW_LEN) return s;
  return `${s.slice(0, CHAT_LOG_PREVIEW_LEN)}…`;
}

/** Log inbound chat traffic to the terminal (chat id + payload summary). */
function logInboundChat(chatId, tag, detail) {
  const id = chatId && String(chatId).trim() ? chatId : "(no-chat-id)";
  const line =
    typeof detail === "string" ? previewText(detail) : JSON.stringify(detail);
  console.log(`[chat ${id}] ${tag} ${line}`);
}

function handleChatHistory(res, sessionId) {
  if (!sessionId || typeof sessionId !== "string") {
    return json(res, 400, { error: "chatId or sessionId required" });
  }
  logInboundChat(sessionId, "GET history", "");
  const raw = chatStore.getSessionMessages(sessionId);
  const messages = raw.map((m) => ({
    role: m.role,
    text: m.content,
  }));
  return json(res, 200, { chatId: sessionId, sessionId, messages });
}

async function handleChatLogPost(req, res) {
  setCors(res);
  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    return json(res, 400, { error: "Invalid JSON body" });
  }
  const sessionId = sessionIdFromBody(body);
  const role = body.role;
  const content =
    typeof body.content === "string" ? body.content.trim() : "";
  if (!sessionId) {
    return json(res, 400, { error: "chatId or sessionId is required" });
  }
  if (role !== "user" && role !== "assistant") {
    return json(res, 400, { error: "role must be user or assistant" });
  }
  if (!content) {
    return json(res, 400, { error: "content is required" });
  }
  logInboundChat(sessionId, `log ${role}`, content);
  try {
    chatStore.appendMessage(sessionId, role, content);
    return json(res, 200, { ok: true });
  } catch (err) {
    console.error("Chat log failed:", err.message || err);
    return json(res, 500, { error: "Could not save message." });
  }
}

async function handleChatSeedPost(req, res) {
  setCors(res);
  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    return json(res, 400, { error: "Invalid JSON body" });
  }
  const sessionId = sessionIdFromBody(body);
  const messages = body.messages;
  if (!sessionId) {
    return json(res, 400, { error: "chatId or sessionId is required" });
  }
  if (!Array.isArray(messages)) {
    return json(res, 400, { error: "messages array is required" });
  }
  messages.forEach((m, i) => {
    if (m && typeof m.content === "string" && m.content.trim()) {
      logInboundChat(
        sessionId,
        `seed [${i}] ${m.role || "?"}`,
        m.content.trim(),
      );
    }
  });
  try {
    const seeded = chatStore.seedIfEmpty(sessionId, messages);
    return json(res, 200, { seeded });
  } catch (err) {
    console.error("Chat seed failed:", err.message || err);
    return json(res, 500, { error: "Could not seed chat." });
  }
}

async function handleChatPost(req, res) {
  setCors(res);
  if (!getOpenAI()) {
    return json(res, 503, {
      error: "OpenAI is not configured",
      hint: "Set OPENAI_API_KEY in backend/.env (see .env.example).",
    });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    return json(res, 400, { error: "Invalid JSON body" });
  }

  const message =
    typeof body.message === "string" ? body.message.trim() : "";
  const sessionId = sessionIdFromBody(body) || null;

  if (!message) {
    return json(res, 400, { error: "message is required" });
  }

  if (!sessionId) {
    return json(res, 400, { error: "chatId or sessionId is required" });
  }

  logInboundChat(sessionId, "user message → /api/chat", message);

  const prior = chatStore.getSessionMessages(sessionId);
  const priorForApi = prior
    .filter((m) => m.role === "user" || m.role === "assistant")
    .slice(-MAX_HISTORY_MESSAGES)
    .map((m) => ({ role: m.role, content: m.content }));

  const completionMessages = [
    { role: "system", content: SYSTEM_PROMPT },
    ...priorForApi,
    { role: "user", content: message },
  ];

  try {
    const client = getOpenAI();
    const completion = await client.chat.completions.create({
      model: OPENAI_MODEL,
      messages: completionMessages,
      max_tokens: 600,
      temperature: 0.5,
    });

    const reply =
      completion.choices[0]?.message?.content?.trim() ||
      "Sorry, I could not generate a reply. Please try again.";

    chatStore.appendExchange(sessionId, message, reply);
    return json(res, 200, { chatId: sessionId, sessionId, reply });
  } catch (err) {
    console.error("OpenAI error:", err.message || err);
    return json(res, 502, {
      error: "The assistant is temporarily unavailable. Please try again.",
    });
  }
}

async function handleStudentsUpsert(req, res) {
  setCors(res);
  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    return json(res, 400, { error: "Invalid JSON body" });
  }
  const sessionId = sessionIdFromBody(body);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const contact = typeof body.contact === "string" ? body.contact.trim() : "";
  const country =
    typeof body.country === "string" ? body.country.trim() : "";
  const location =
    typeof body.location === "string" ? body.location.trim() : "";
  if (!sessionId || !name || !contact || !country || !location) {
    return json(res, 400, {
      error:
        "chatId (or sessionId), name, contact, country, and location are required",
    });
  }
  logInboundChat(
    sessionId,
    "student profile",
    JSON.stringify({ name, contact, country, location }),
  );
  try {
    const student = studentStore.upsertStudent({
      sessionId,
      name,
      contact,
      country,
      location,
    });
    return json(res, 200, { student });
  } catch (err) {
    console.error("Student save failed:", err.message || err);
    return json(res, 500, {
      error: "Could not save your details. Please try again.",
    });
  }
}

function handleStudentsList(res) {
  const students = studentStore.listStudentsSorted();
  return json(res, 200, { students });
}

function handleStudentBySession(res, sessionId) {
  if (!sessionId || typeof sessionId !== "string") {
    return json(res, 400, { error: "chatId or sessionId required" });
  }
  logInboundChat(sessionId.trim(), "GET student by session", "");
  const student = studentStore.getBySessionId(sessionId.trim());
  return json(res, 200, { student });
}

function pathUnderBuild(filePath) {
  const resolved = path.resolve(filePath);
  const relative = path.relative(BUILD_DIR, resolved);
  return relative && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function sendFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const type = MIME[ext] || "application/octet-stream";
  const stream = fs.createReadStream(filePath);
  stream.on("error", () => {
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Failed to read file" }));
  });
  res.writeHead(200, { "Content-Type": type });
  stream.pipe(res);
}

function trySendStatic(req, res, pathname, callback) {
  const rel =
    pathname === "/" || pathname === ""
      ? "index.html"
      : pathname.slice(1).replace(/\//g, path.sep);
  const filePath = path.join(BUILD_DIR, rel);

  if (!pathUnderBuild(filePath)) {
    return callback();
  }

  fs.stat(filePath, (err, stat) => {
    if (!err && stat.isFile()) {
      return sendFile(res, filePath);
    }
    if (!err && stat.isDirectory()) {
      const indexPath = path.join(filePath, "index.html");
      return fs.stat(indexPath, (errIdx, st) => {
        if (!errIdx && st.isFile()) {
          return sendFile(res, indexPath);
        }
        return callback();
      });
    }
    return callback();
  });
}

function sendSpaIndex(res) {
  const indexPath = path.join(BUILD_DIR, "index.html");
  if (!fs.existsSync(indexPath) || !pathUnderBuild(indexPath)) {
    res.writeHead(503, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        error: "Frontend build not found",
        hint: 'Run npm run build in the frontend folder, or check that ../frontend/build exists.',
      }),
    );
    return;
  }
  sendFile(res, indexPath);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host}`);
  let pathname = url.pathname === "" ? "/" : url.pathname;
  pathname = pathname.replace(/\/+/g, "/");
  if (pathname.length > 1 && pathname.endsWith("/")) {
    pathname = pathname.slice(0, -1);
  }

  if (pathname === "/health" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok" }));
    return;
  }

  if (pathname === "/api/chat") {
    setCors(res);
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === "POST") {
      handleChatPost(req, res);
      return;
    }
    json(res, 405, { error: "Method not allowed" });
    return;
  }

  if (pathname === "/api/chat/log") {
    setCors(res);
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === "POST") {
      handleChatLogPost(req, res);
      return;
    }
    json(res, 405, { error: "Method not allowed" });
    return;
  }

  if (pathname === "/api/chat/seed") {
    setCors(res);
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === "POST") {
      handleChatSeedPost(req, res);
      return;
    }
    json(res, 405, { error: "Method not allowed" });
    return;
  }

  if (pathname.startsWith("/api/chat/history")) {
    setCors(res);
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === "GET") {
      const sessionId = sessionIdFromQuery(url);
      handleChatHistory(res, sessionId);
      return;
    }
    json(res, 405, { error: "Method not allowed" });
    return;
  }

  if (pathname === "/api/students") {
    setCors(res);
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === "GET") {
      handleStudentsList(res);
      return;
    }
    if (req.method === "POST") {
      handleStudentsUpsert(req, res);
      return;
    }
    json(res, 405, { error: "Method not allowed" });
    return;
  }

  if (pathname === "/api/students/by-session") {
    setCors(res);
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method === "GET") {
      handleStudentBySession(res, sessionIdFromQuery(url));
      return;
    }
    json(res, 405, { error: "Method not allowed" });
    return;
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Method not allowed" }));
    return;
  }

  if (!fs.existsSync(BUILD_DIR)) {
    res.writeHead(503, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        error: "Frontend build folder missing",
        path: BUILD_DIR,
        hint: "Run npm run build in the frontend folder.",
      }),
    );
    return;
  }

  trySendStatic(req, res, pathname, () => {
    const looksLikeAsset = /\.[a-zA-Z0-9]+$/.test(pathname);
    if (looksLikeAsset) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
      return;
    }
    sendSpaIndex(res);
  });
});

server.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
  console.log(`Serving static files from ${BUILD_DIR}`);
  console.log(`Chat data: ${chatStore.CHATS_FILE}`);
  console.log(`Students data: ${studentStore.STUDENTS_FILE}`);
  if (!process.env.OPENAI_API_KEY) {
    console.warn("OPENAI_API_KEY is not set — /api/chat will return 503.");
  }
});
