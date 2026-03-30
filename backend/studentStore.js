const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");

const DATA_DIR = path.join(__dirname, "data");
const STUDENTS_FILE = path.join(DATA_DIR, "students.json");

function ensureFile() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(STUDENTS_FILE)) {
    fs.writeFileSync(
      STUDENTS_FILE,
      JSON.stringify({ students: [] }, null, 2),
      "utf8",
    );
  }
}

function readStore() {
  ensureFile();
  try {
    const data = JSON.parse(fs.readFileSync(STUDENTS_FILE, "utf8"));
    if (!Array.isArray(data.students)) {
      return { students: [] };
    }
    return data;
  } catch {
    return { students: [] };
  }
}

function writeStore(data) {
  ensureFile();
  fs.writeFileSync(STUDENTS_FILE, JSON.stringify(data, null, 2), "utf8");
}

function getBySessionId(sessionId) {
  if (!sessionId || typeof sessionId !== "string") return null;
  const { students } = readStore();
  return students.find((s) => s.sessionId === sessionId) || null;
}

function listStudentsSorted() {
  const { students } = readStore();
  return students
    .slice()
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
}

function upsertStudent({ sessionId, name, contact, country, location }) {
  const data = readStore();
  const now = new Date().toISOString();
  const idx = data.students.findIndex((s) => s.sessionId === sessionId);
  const base = idx >= 0 ? data.students[idx] : null;
  const row = {
    id: base?.id || randomUUID(),
    sessionId,
    name: String(name).trim(),
    contact: String(contact).trim(),
    country: String(country ?? "").trim(),
    location: String(location).trim(),
    createdAt: base?.createdAt || now,
    updatedAt: now,
  };
  if (idx >= 0) {
    data.students[idx] = row;
  } else {
    data.students.push(row);
  }
  writeStore(data);
  return row;
}

module.exports = {
  STUDENTS_FILE,
  getBySessionId,
  listStudentsSorted,
  upsertStudent,
};
