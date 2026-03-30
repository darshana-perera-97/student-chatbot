import { useCallback, useEffect, useRef, useState } from "react";
import { apiUrl } from "../api";
import "./Chatbot.css";

/** Persists the same id the backend uses for chats + student profile (stored per browser). */
const CHAT_ID_KEY = "beacanadian_chat_id";
const LEGACY_SESSION_KEY = "beacanadian_chat_session_id";

const WELCOME_TEXT =
  "Hi — I’m the Be a Canadian assistant. Ask about studying abroad, pathways, and how we help Sri Lankan students and families.";

const AFTER_DETAILS_TEAM_CONTACT =
  "Our assistant team will contact you soon.";

/** Shown right after team-contact line; further replies use /api/chat with the system (master) prompt. */
const ASK_MORE_QUESTIONS =
  "Do you have more questions? Ask here—I’ll answer from Be a Canadian’s official information.";

/** Delay between empty chat → 1st line → 2nd line when opening with two bot messages */
const INTRO_MESSAGE_DELAY_MS = 1000;

function firstNameFromFullName(fullName) {
  const s = String(fullName || "").trim();
  if (!s) return "there";
  return s.split(/\s+/)[0];
}

/** Shown when we already have this user’s profile from the backend (chatId in storage). */
function returningUserWelcome(fullName) {
  const n = firstNameFromFullName(fullName);
  return `Hi ${n} — great to see you again. Would you like more details about our study-abroad pathways and how we can help, or is there something specific you’d like to know?`;
}

/** If history still starts with the generic welcome, swap in a personalized line. */
function personalizeStoredWelcome(rows, student) {
  if (
    !student ||
    !rows.length ||
    rows[0].role !== "assistant" ||
    rows[0].text !== WELCOME_TEXT
  ) {
    return rows;
  }
  const copy = rows.slice();
  copy[0] = { ...copy[0], text: returningUserWelcome(student.name) };
  return copy;
}

const ASK_NAME = "First, what is your full name?";
const ASK_CONTACT = "Thank you. What is the best contact number to reach you?";
const STUDY_DESTINATION_COUNTRIES =
  "Canada, UK, Finland, Germany, Ireland, New Zealand, Sweden, and the United States";
/** Two-step prompt after contact: hope-to-visit, then destinations (one user reply). */
const ASK_COUNTRY_HOPE_TO_VISIT =
  "Which country are you hoping to visit?";
const ASK_COUNTRY_STUDY_OPTIONS = `We cover: ${STUDY_DESTINATION_COUNTRIES}. Which country—or say you’re still deciding?`;
const ASK_LOCATION =
  "Got it. Which city or area are you in now (or nearest to)?";

let msgId = 0;
const nextId = () => {
  msgId += 1;
  return msgId;
};

function getOrCreateChatId() {
  try {
    let id = window.localStorage.getItem(CHAT_ID_KEY);
    if (!id || id.length < 8) {
      const legacy = window.localStorage.getItem(LEGACY_SESSION_KEY);
      if (legacy && legacy.length >= 8) {
        id = legacy;
        window.localStorage.removeItem(LEGACY_SESSION_KEY);
      }
    }
    if (!id || id.length < 8) {
      id =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `chat-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    }
    window.localStorage.setItem(CHAT_ID_KEY, id);
    return id;
  } catch {
    return `chat-${Date.now()}`;
  }
}

function logChatMessage(chatId, role, content) {
  const apiRole =
    role === "bot" || role === "assistant" ? "assistant" : "user";
  fetch(apiUrl("/api/chat/log"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chatId, role: apiRole, content }),
  }).catch(() => {});
}

async function seedOnboardingGreeting(chatId) {
  await fetch(apiUrl("/api/chat/seed"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chatId,
      messages: [
        { role: "assistant", content: WELCOME_TEXT },
        { role: "assistant", content: ASK_NAME },
      ],
    }),
  });
}

/** Hide recap / generic help lines from chat UI and from new persisted turns. */
function isHiddenOnboardingAssistantLine(text) {
  const t = String(text || "").trim();
  return (
    /^How can I help you with Be a Canadian today\?$/i.test(t) ||
    /^Name:\s+/i.test(t) ||
    /^Contact number:\s+/i.test(t) ||
    /^Preferred study country:\s+/i.test(t) ||
    /^Country you.re hoping to visit:\s+/i.test(t) ||
    /^City \/ area:\s+/i.test(t)
  );
}

function mapHistoryToMessages(rows) {
  const out = [];
  for (const row of rows) {
    if (row.role === "user") {
      out.push({ id: nextId(), role: "user", text: row.text });
    } else if (row.role === "assistant") {
      if (isHiddenOnboardingAssistantLine(row.text)) continue;
      out.push({ id: nextId(), role: "bot", text: row.text });
    }
  }
  return out;
}

function ChatIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden
    >
      <path d="M20 2H4c-1.1 0-1.99.9-1.99 2L2 22l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-2 12H6v-2h12v2zm0-3H6V9h12v2zm0-3H6V6h12v2z" />
    </svg>
  );
}

export default function Chatbot() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [onboardingStep, setOnboardingStep] = useState("name");
  const [draft, setDraft] = useState({ name: "", contact: "", country: "" });
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [introStaggerPending, setIntroStaggerPending] = useState(false);
  const listRef = useRef(null);
  const chatIdRef = useRef(null);
  const staggerTimersRef = useRef([]);

  useEffect(() => {
    chatIdRef.current = getOrCreateChatId();
  }, []);

  const clearMessageStagger = useCallback(() => {
    staggerTimersRef.current.forEach(clearTimeout);
    staggerTimersRef.current = [];
  }, []);

  /** Empty first; after 1s show first line; after 2s show both — only when exactly two messages. */
  const revealMessages = useCallback(
    (all) => {
      clearMessageStagger();
      if (!all || all.length === 0) {
        setMessages([]);
        setIntroStaggerPending(false);
        return;
      }
      if (all.length === 2) {
        setIntroStaggerPending(true);
        setMessages([]);
        const t1 = setTimeout(() => {
          setMessages([all[0]]);
        }, INTRO_MESSAGE_DELAY_MS);
        const t2 = setTimeout(() => {
          setMessages(all);
          setIntroStaggerPending(false);
        }, INTRO_MESSAGE_DELAY_MS * 2);
        staggerTimersRef.current = [t1, t2];
        return;
      }
      if (all.length === 1) {
        setIntroStaggerPending(true);
        setMessages([]);
        const t1 = setTimeout(() => {
          setMessages(all);
          setIntroStaggerPending(false);
        }, INTRO_MESSAGE_DELAY_MS);
        staggerTimersRef.current = [t1];
        return;
      }
      setIntroStaggerPending(false);
      setMessages(all);
    },
    [clearMessageStagger],
  );

  useEffect(() => {
    if (!open) {
      clearMessageStagger();
      setIntroStaggerPending(false);
    }
  }, [open, clearMessageStagger]);

  const loadSession = useCallback(async () => {
    const chatId = chatIdRef.current;
    if (!chatId) return;
    clearMessageStagger();
    setIntroStaggerPending(false);
    setMessages([]);
    setHistoryLoaded(false);
    try {
      const q = `chatId=${encodeURIComponent(chatId)}`;
      const [histRes, stuRes] = await Promise.all([
        fetch(apiUrl(`/api/chat/history?${q}`)),
        fetch(apiUrl(`/api/students/by-session?${q}`)),
      ]);

      const histData = histRes.ok ? await histRes.json() : { messages: [] };
      const stuData = stuRes.ok ? await stuRes.json() : { student: null };
      const student = stuData.student;
      let rows = Array.isArray(histData.messages) ? histData.messages : [];

      const nameOk = String(student?.name || "").trim();
      const contactOk = String(student?.contact || "").trim();
      const locationOk = String(student?.location || "").trim();
      const countryVal = String(student?.country ?? "").trim();
      const countryOk =
        countryVal ||
        !Object.prototype.hasOwnProperty.call(student || {}, "country");
      const hasProfile = Boolean(
        student && nameOk && contactOk && locationOk && countryOk,
      );

      if (hasProfile) {
        setOnboardingStep("done");
        setDraft({
          name: student.name,
          contact: student.contact,
          country: student.country || "",
        });
        if (rows.length > 0) {
          const tailored = personalizeStoredWelcome(rows, student);
          revealMessages(mapHistoryToMessages(tailored));
        } else {
          const greet = returningUserWelcome(student.name);
          try {
            await fetch(apiUrl("/api/chat/seed"), {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                chatId,
                messages: [{ role: "assistant", content: greet }],
              }),
            });
          } catch {
            /* still show UI below */
          }
          const histRefresh = await fetch(apiUrl(`/api/chat/history?${q}`));
          const histRefreshData = histRefresh.ok
            ? await histRefresh.json()
            : { messages: [] };
          const refreshed = Array.isArray(histRefreshData.messages)
            ? histRefreshData.messages
            : [];
          if (refreshed.length > 0) {
            revealMessages(
              mapHistoryToMessages(personalizeStoredWelcome(refreshed, student)),
            );
          } else {
            revealMessages([{ id: nextId(), role: "bot", text: greet }]);
          }
        }
      } else if (rows.length > 0) {
        const userRows = rows.filter((r) => r.role === "user");
        const name0 = userRows[0]?.text?.trim() || "";
        const contact0 = userRows[1]?.text?.trim() || "";
        const country0 = userRows[2]?.text?.trim() || "";
        setDraft({ name: name0, contact: contact0, country: country0 });
        let step = "name";
        if (userRows.length >= 3) step = "location";
        else if (userRows.length >= 2) step = "country";
        else if (userRows.length >= 1) step = "contact";
        setOnboardingStep(step);
        revealMessages(mapHistoryToMessages(rows));
      } else {
        await seedOnboardingGreeting(chatId);
        const histRes2 = await fetch(apiUrl(`/api/chat/history?${q}`));
        const histData2 = histRes2.ok ? await histRes2.json() : { messages: [] };
        rows = Array.isArray(histData2.messages) ? histData2.messages : [];
        setOnboardingStep("name");
        setDraft({ name: "", contact: "", country: "" });
        revealMessages(
          rows.length > 0
            ? mapHistoryToMessages(rows)
            : [
                { id: nextId(), role: "bot", text: WELCOME_TEXT },
                { id: nextId(), role: "bot", text: ASK_NAME },
              ],
        );
      }
    } catch {
      setOnboardingStep("name");
      setDraft({ name: "", contact: "", country: "" });
      revealMessages([
        { id: nextId(), role: "bot", text: WELCOME_TEXT },
        { id: nextId(), role: "bot", text: ASK_NAME },
      ]);
    } finally {
      setHistoryLoaded(true);
    }
  }, [clearMessageStagger, revealMessages]);

  useEffect(() => {
    if (!open) return;
    loadSession();
  }, [open, loadSession]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, open, loading]);

  const inputPlaceholder = (() => {
    if (!historyLoaded) return "Loading…";
    if (introStaggerPending) return "One moment…";
    if (onboardingStep === "name") return "Type your full name…";
    if (onboardingStep === "contact") {
      return "Phone number (e.g. +94…)…";
    }
    if (onboardingStep === "country") {
      return "Country you’re hoping to visit…";
    }
    if (onboardingStep === "location") {
      return "City or area…";
    }
    return "Type a message…";
  })();

  const send = async (e) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || loading || !historyLoaded) return;

    const chatId = chatIdRef.current || getOrCreateChatId();
    chatIdRef.current = chatId;

    const userMsg = { id: nextId(), role: "user", text: trimmed };
    setInput("");

    if (onboardingStep === "name") {
      logChatMessage(chatId, "user", trimmed);
      logChatMessage(chatId, "assistant", ASK_CONTACT);
      setMessages((prev) => [
        ...prev,
        userMsg,
        { id: nextId(), role: "bot", text: ASK_CONTACT },
      ]);
      setDraft((d) => ({ ...d, name: trimmed }));
      setOnboardingStep("contact");
      return;
    }

    if (onboardingStep === "contact") {
      logChatMessage(chatId, "user", trimmed);
      logChatMessage(chatId, "assistant", ASK_COUNTRY_HOPE_TO_VISIT);
      logChatMessage(chatId, "assistant", ASK_COUNTRY_STUDY_OPTIONS);
      setMessages((prev) => [
        ...prev,
        userMsg,
        { id: nextId(), role: "bot", text: ASK_COUNTRY_HOPE_TO_VISIT },
        { id: nextId(), role: "bot", text: ASK_COUNTRY_STUDY_OPTIONS },
      ]);
      setDraft((d) => ({ ...d, contact: trimmed }));
      setOnboardingStep("country");
      return;
    }

    if (onboardingStep === "country") {
      logChatMessage(chatId, "user", trimmed);
      logChatMessage(chatId, "assistant", ASK_LOCATION);
      setMessages((prev) => [
        ...prev,
        userMsg,
        { id: nextId(), role: "bot", text: ASK_LOCATION },
      ]);
      setDraft((d) => ({ ...d, country: trimmed }));
      setOnboardingStep("location");
      return;
    }

    if (onboardingStep === "location") {
      const name = draft.name.trim();
      const contact = draft.contact.trim();
      const country = draft.country.trim();
      const location = trimmed;
      setLoading(true);
      try {
        const r = await fetch(apiUrl("/api/students"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chatId,
            name,
            contact,
            country,
            location,
          }),
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) {
          let errText =
            typeof data.error === "string" ? data.error : null;
          if (!errText) {
            if (r.status === 502 || r.status === 503 || r.status === 504) {
              errText =
                "Could not reach the server. Start the backend (port 6090) and try again.";
            } else if (r.status === 404) {
              errText =
                "Could not reach the API. Start the backend on port 6090 (node server.js), then refresh. If the UI is not on localhost, set REACT_APP_API_URL to your API URL.";
            } else {
              errText = `Could not save your details (error ${r.status}). Please try again.`;
            }
          }
          setLoading(false);
          logChatMessage(chatId, "user", trimmed);
          logChatMessage(chatId, "assistant", errText);
          setMessages((prev) => [
            ...prev,
            userMsg,
            { id: nextId(), role: "bot", text: errText },
          ]);
          return;
        }
        logChatMessage(chatId, "user", trimmed);
        logChatMessage(chatId, "assistant", AFTER_DETAILS_TEAM_CONTACT);
        logChatMessage(chatId, "assistant", ASK_MORE_QUESTIONS);
        setLoading(false);
        setOnboardingStep("done");
        setMessages((prev) => [
          ...prev,
          userMsg,
          { id: nextId(), role: "bot", text: AFTER_DETAILS_TEAM_CONTACT },
          { id: nextId(), role: "bot", text: ASK_MORE_QUESTIONS },
        ]);
      } catch {
        setLoading(false);
        const netErr =
          "Network error saving your details. Check the server and try again.";
        logChatMessage(chatId, "user", trimmed);
        logChatMessage(chatId, "assistant", netErr);
        setMessages((prev) => [
          ...prev,
          userMsg,
          {
            id: nextId(),
            role: "bot",
            text: netErr,
          },
        ]);
      }
      return;
    }

    setMessages((prev) => [...prev, userMsg]);
    setLoading(true);

    try {
      const r = await fetch(apiUrl("/api/chat"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId,
          message: trimmed,
        }),
      });

      const data = await r.json().catch(() => ({}));

      if (!r.ok) {
        const errText =
          typeof data.error === "string"
            ? data.error
            : "Something went wrong. Please try again.";
        logChatMessage(chatId, "user", trimmed);
        logChatMessage(chatId, "assistant", errText);
        setLoading(false);
        setMessages((prev) => [
          ...prev,
          { id: nextId(), role: "bot", text: errText },
        ]);
        return;
      }

      const reply =
        typeof data.reply === "string" && data.reply
          ? data.reply
          : "Sorry, I didn’t get a reply. Please try again.";
      setLoading(false);
      setMessages((prev) => [
        ...prev,
        { id: nextId(), role: "bot", text: reply },
      ]);
    } catch {
      setLoading(false);
      const netErr =
        "Network error — check that the server is running and try again.";
      logChatMessage(chatId, "user", trimmed);
      logChatMessage(chatId, "assistant", netErr);
      setMessages((prev) => [
        ...prev,
        {
          id: nextId(),
          role: "bot",
          text: netErr,
        },
      ]);
    }
  };

  const panelSub = !historyLoaded
    ? "Loading…"
    : onboardingStep !== "done"
      ? "A few quick details"
      : "Here to help";

  return (
    <>
      {open && (
        <div
          className="chatbot-panel"
          role="dialog"
          aria-modal="false"
          aria-label="Chat assistant"
        >
          <div className="chatbot-panel-header">
            <div>
              <p className="chatbot-panel-title">Be a Canadian</p>
              <p className="chatbot-panel-sub">{panelSub}</p>
            </div>
            <button
              type="button"
              className="chatbot-close"
              onClick={() => setOpen(false)}
              aria-label="Close chat"
            >
              ×
            </button>
          </div>
          <div className="chatbot-messages" ref={listRef}>
            {messages.map((m) => (
              <div
                key={m.id}
                className={
                  m.role === "user"
                    ? "chatbot-msg chatbot-msg--user"
                    : "chatbot-msg chatbot-msg--bot"
                }
              >
                {m.text}
              </div>
            ))}
            {loading && (
              <div className="chatbot-msg chatbot-msg--bot chatbot-msg--typing">
                Working…
              </div>
            )}
          </div>
          <form className="chatbot-form" onSubmit={send}>
            <input
              className="chatbot-input"
              type="text"
              placeholder={inputPlaceholder}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              autoComplete="off"
              aria-label="Message"
              disabled={loading || !historyLoaded || introStaggerPending}
            />
            <button
              type="submit"
              className="chatbot-send"
              disabled={
                !input.trim() ||
                loading ||
                !historyLoaded ||
                introStaggerPending
              }
            >
              Send
            </button>
          </form>
        </div>
      )}

      <button
        type="button"
        className="chatbot-fab"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={open ? "Close chat assistant" : "Open chat assistant"}
      >
        <ChatIcon />
      </button>
    </>
  );
}
