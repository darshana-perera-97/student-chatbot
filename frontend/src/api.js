const DEFAULT_API_PORT = "6090";

/**
 * API base URL with no trailing slash.
 * 1) REACT_APP_API_URL when set (production / custom hosts)
 * 2) On local dev, if the page is not already on :6090, use same host + :6090
 *    (so `npm start` on :3000 talks to the backend without a .env file)
 * 3) Otherwise "" → relative URLs (same origin when UI is served by Node on :6090)
 */
function getApiBase() {
  const fromEnv = String(process.env.REACT_APP_API_URL || "")
    .trim()
    .replace(/\/+$/, "");
  if (fromEnv) return fromEnv;

  if (typeof window === "undefined") return "";

  const { hostname, port, protocol } = window.location;
  const isLocal =
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]";
  if (!isLocal) return "";

  if (port === DEFAULT_API_PORT) return "";

  const proto = protocol === "https:" ? "https" : "http";
  return `${proto}://${hostname}:${DEFAULT_API_PORT}`;
}

export function apiUrl(path) {
  const base = getApiBase();
  const p = path.startsWith("/") ? path : `/${path}`;
  return base ? `${base.replace(/\/+$/, "")}${p}` : p;
}
