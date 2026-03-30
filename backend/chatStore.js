const fs = require("fs");
const path = require("path");

const DATA_DIR = path.join(__dirname, "data");
const CHATS_FILE = path.join(DATA_DIR, "chats.json");

/**
 * On disk: ./backend/data/chats.json is a JSON array:
 * [ { "chatId": "...", "messages": [...], "updatedAt": "..." }, ... ]
 */

function ensureFile() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(CHATS_FILE)) {
    fs.writeFileSync(CHATS_FILE, JSON.stringify([], null, 2), "utf8");
  }
}

/** Migrate legacy { sessions: { [id]: { messages, updatedAt } } } to array form */
function normalizeToSessionsArray(parsed) {
  if (Array.isArray(parsed)) {
    return parsed
      .filter(
        (entry) =>
          entry &&
          typeof entry === "object" &&
          typeof entry.chatId === "string" &&
          entry.chatId.trim(),
      )
      .map((entry) => ({
        chatId: entry.chatId.trim(),
        messages: Array.isArray(entry.messages) ? entry.messages : [],
        updatedAt:
          typeof entry.updatedAt === "string"
            ? entry.updatedAt
            : new Date().toISOString(),
      }));
  }
  if (
    parsed &&
    typeof parsed === "object" &&
    parsed.sessions &&
    typeof parsed.sessions === "object" &&
    !Array.isArray(parsed.sessions)
  ) {
    return Object.entries(parsed.sessions).map(([chatId, s]) => {
      const sess = s && typeof s === "object" ? s : {};
      return {
        chatId,
        messages: Array.isArray(sess.messages) ? sess.messages : [],
        updatedAt:
          typeof sess.updatedAt === "string"
            ? sess.updatedAt
            : new Date().toISOString(),
      };
    });
  }
  return [];
}

function readSessions() {
  ensureFile();
  try {
    const raw = fs.readFileSync(CHATS_FILE, "utf8");
    const parsed = JSON.parse(raw);
    const isLegacySessionsObject =
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      parsed.sessions &&
      typeof parsed.sessions === "object" &&
      !Array.isArray(parsed.sessions);
    const list = normalizeToSessionsArray(parsed);
    if (isLegacySessionsObject) {
      writeSessions(list);
    }
    return list;
  } catch {
    return [];
  }
}

function writeSessions(sessions) {
  ensureFile();
  fs.writeFileSync(CHATS_FILE, JSON.stringify(sessions, null, 2), "utf8");
}

function getSession(sessions, chatId) {
  if (!chatId || typeof chatId !== "string") return null;
  return sessions.find((s) => s.chatId === chatId) || null;
}

function ensureSession(sessions, chatId) {
  const now = new Date().toISOString();
  let s = getSession(sessions, chatId);
  if (!s) {
    s = { chatId, messages: [], updatedAt: now };
    sessions.push(s);
  }
  return s;
}

function readStore() {
  return readSessions();
}

function writeStore(sessions) {
  writeSessions(sessions);
}

function getSessionMessages(sessionId) {
  if (!sessionId || typeof sessionId !== "string") return [];
  const sessions = readSessions();
  const session = getSession(sessions, sessionId);
  if (!session || !Array.isArray(session.messages)) return [];
  return session.messages.map((m) => ({
    role: m.role,
    content: m.content,
    at: m.at,
  }));
}

function appendExchange(sessionId, userContent, assistantContent) {
  const sessions = readSessions();
  const now = new Date().toISOString();
  const s = ensureSession(sessions, sessionId);
  s.messages.push({ role: "user", content: userContent, at: now });
  s.messages.push({
    role: "assistant",
    content: assistantContent,
    at: new Date().toISOString(),
  });
  s.updatedAt = new Date().toISOString();
  writeSessions(sessions);
}

function appendMessage(sessionId, role, content) {
  if (!sessionId || typeof sessionId !== "string") return;
  if (role !== "user" && role !== "assistant") return;
  const sessions = readSessions();
  const now = new Date().toISOString();
  const s = ensureSession(sessions, sessionId);
  s.messages.push({
    role,
    content: String(content),
    at: now,
  });
  s.updatedAt = new Date().toISOString();
  writeSessions(sessions);
}

function seedIfEmpty(sessionId, messages) {
  if (!sessionId || !Array.isArray(messages) || messages.length === 0) {
    return false;
  }
  const sessions = readSessions();
  const existing = getSession(sessions, sessionId);
  if (
    existing &&
    Array.isArray(existing.messages) &&
    existing.messages.length > 0
  ) {
    return false;
  }
  const s = ensureSession(sessions, sessionId);
  for (const m of messages) {
    if (!m || typeof m !== "object") continue;
    const r = m.role;
    if (r !== "user" && r !== "assistant") continue;
    const text = typeof m.content === "string" ? m.content : "";
    if (!text) continue;
    s.messages.push({
      role: r,
      content: text,
      at: new Date().toISOString(),
    });
  }
  s.updatedAt = new Date().toISOString();
  writeSessions(sessions);
  return true;
}

module.exports = {
  CHATS_FILE,
  getSessionMessages,
  appendExchange,
  appendMessage,
  seedIfEmpty,
  /** @returns {Array<{ chatId: string, messages: Array, updatedAt: string }>} */
  readStore,
};