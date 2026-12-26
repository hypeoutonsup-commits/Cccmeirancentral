import React, { useEffect, useState } from "react";
import { aboutBlocks, CELESTIAL_ABOUT_URL, CELESTIAL_COURTESY } from "../../celestial-about.js";

export default function CelestialAboutContent({ about, share = null }) {
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => setAnnouncement(CELESTIAL_COURTESY), 100);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <>
      <aside className="card p-4 text-sm leading-6" role="note" aria-label="Courtesy notice" style={{ background: "var(--blue-100)", color: "var(--blue-900)" }}>
        <strong>Courtesy notice: </strong>{CELESTIAL_COURTESY}
      </aside>
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>
      <h1 className="text-xl font-semibold text-[var(--blue-900)]">About Us</h1>
      <p className="text-sm text-[var(--muted)]">Celestial Church of Christ Worldwide</p>
      {share}
      <article className="card space-y-3 p-4 text-base leading-7 break-words">
        {about ? (
          aboutBlocks(about.body).map((block, index) => {
            if (block.type === "heading") {
              const Heading = `h${block.level}`;
              return <Heading key={index} className="pt-2 text-lg font-semibold text-[var(--blue-900)]">{block.text}</Heading>;
            }
            return <p key={index} className="whitespace-pre-wrap">{block.text}</p>;
          })
        ) : <p>Loading</p>}
      </article>
      {about?.more_links?.length > 0 && (
        <nav className="card space-y-2 p-4" aria-labelledby="celestial-more-heading">
          <h2 id="celestial-more-heading" className="text-lg font-semibold text-[var(--blue-900)]">More from celestialchurch.com</h2>
          <ul className="grid gap-2">
            {about.more_links.map((link) => (
              <li key={link.url}>
                <a className="btn-secondary min-h-11 w-full" href={link.url} target="_blank" rel="noopener noreferrer" aria-label={`${link.title} on celestialchurch.com (opens in a new tab)`}>
                  {link.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <a className="btn-primary min-h-11 w-full text-center" href={CELESTIAL_ABOUT_URL} target="_blank" rel="noopener noreferrer" aria-label="Read the original on celestialchurch.com (opens in a new tab)">
        Read the original on celestialchurch.com
      </a>
    </>
  );
}
