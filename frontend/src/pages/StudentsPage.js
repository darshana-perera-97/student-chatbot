import { Link } from "react-router-dom";
import { useCallback, useEffect, useState } from "react";
import { apiUrl } from "../api";
import { SITE_DESC_HOME, SITE_TITLE_HOME } from "../siteMeta";
import "./StudentsPage.css";

const STUDENTS_TITLE = "Student leads | Be a Canadian";
const STUDENTS_DESC =
  "Overview of names, contacts, and locations collected through the Be a Canadian chat assistant.";

export default function StudentsPage() {
  const [students, setStudents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await fetch(apiUrl("/api/students"));
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(
          typeof data.error === "string" ? data.error : "Failed to load students",
        );
        setStudents([]);
        return;
      }
      setStudents(Array.isArray(data.students) ? data.students : []);
    } catch {
      setError("Network error — is the backend running?");
      setStudents([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    document.title = STUDENTS_TITLE;
    const meta = document.querySelector('meta[name="description"]');
    if (meta) meta.setAttribute("content", STUDENTS_DESC);
    const canonical = document.querySelector('link[rel="canonical"]');
    const prevCanonical = canonical?.getAttribute("href") || "";
    const studentsUrl = "https://beacanadian.lk/students";
    if (canonical) canonical.setAttribute("href", studentsUrl);
    return () => {
      document.title = SITE_TITLE_HOME;
      if (meta) meta.setAttribute("content", SITE_DESC_HOME);
      if (canonical && prevCanonical) canonical.setAttribute("href", prevCanonical);
    };
  }, []);

  function formatDate(iso) {
    if (!iso) return "—";
    try {
      return new Date(iso).toLocaleString();
    } catch {
      return iso;
    }
  }

  return (
    <div className="students-page">
      <header className="students-page-header">
        <div>
          <h1 className="students-page-title">Students</h1>
          <p className="students-page-desc">
            Details collected from the chatbot (stored on the server)
          </p>
        </div>
        <div className="students-page-actions">
          <button type="button" className="students-refresh" onClick={load}>
            Refresh
          </button>
          <Link to="/" className="students-back">
            Back to home
          </Link>
        </div>
      </header>

      {loading && <p className="students-status">Loading…</p>}
      {error && !loading && (
        <p className="students-status students-status--error">{error}</p>
      )}

      {!loading && !error && students.length === 0 && (
        <p className="students-status">No students yet. Complete the chatbot onboarding to add a row.</p>
      )}

      {!loading && students.length > 0 && (
        <div className="students-table-wrap">
          <table className="students-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Contact</th>
                <th>Country</th>
                <th>City / area</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {students.map((s) => (
                <tr key={s.id}>
                  <td>{s.name}</td>
                  <td>{s.contact}</td>
                  <td>{s.country || "—"}</td>
                  <td>{s.location}</td>
                  <td className="students-table-meta">
                    {formatDate(s.updatedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
