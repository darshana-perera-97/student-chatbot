import { useEffect } from "react";
import websiteImg from "../assets/website.png";
import { SITE_DESC_HOME, SITE_TITLE_HOME } from "../siteMeta";
import "../App.css";

export default function HomePage() {
  useEffect(() => {
    document.title = SITE_TITLE_HOME;
    const meta = document.querySelector('meta[name="description"]');
    if (meta) meta.setAttribute("content", SITE_DESC_HOME);
  }, []);

  return (
    <main className="App-main">
      <h1 className="App-seo-heading">Be a Canadian — study abroad support</h1>
      <img
        src={websiteImg}
        alt="Be a Canadian — study abroad and immigration pathways for Sri Lankan students"
        className="App-hero"
      />
    </main>
  );
}
