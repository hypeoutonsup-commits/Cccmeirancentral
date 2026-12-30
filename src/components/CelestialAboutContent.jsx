import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { aboutBlocks, sectionBlocks, CELESTIAL_ABOUT_URL, CELESTIAL_COURTESY } from "../../celestial-about.js";

function SectionBody({ body, title }) {
  const levels = [];
  return sectionBlocks(body).map((block, index) => {
    if (block.type === "heading") {
      while (levels.length && levels.at(-1) > block.level) levels.pop();
      if (levels.at(-1) !== block.level) levels.push(block.level);
      const Heading = `h${Math.min(6, levels.length + 1)}`;
      return <Heading key={index} className="pt-2 text-lg font-semibold text-[var(--blue-900)]">{block.text}</Heading>;
    }
    if (block.type === "list") {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List
          key={index}
          start={block.ordered ? block.items[0].number : undefined}
          className={`space-y-2 pl-6 ${block.ordered ? "list-decimal" : "list-disc"}`}
        >
          {block.items.map((item, itemIndex) => <li key={itemIndex} className="whitespace-pre-wrap">{item.text}</li>)}
        </List>
      );
    }
    if (block.type === "table") {
      const [header, ...rows] = block.rows;
      return (
        <table key={index} aria-label={title} className="w-full table-fixed border-collapse text-left text-sm leading-6">
          <thead>
            <tr>
              {header.map((cell, cellIndex) => (
                <th key={cellIndex} scope="col" className="border border-[var(--blue-100)] bg-[var(--blue-50)] p-2 align-top font-semibold">{cell}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, cellIndex) => (
                  <td key={cellIndex} className="border border-[var(--blue-100)] p-2 align-top">{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    }
    return <p key={index} className="whitespace-pre-wrap">{block.text}</p>;
  });
}

export default function CelestialAboutContent({
  about,
  share = null,
  title = "About Us",
  sourceUrl = CELESTIAL_ABOUT_URL,
  section = false,
  onBack = null,
}) {
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    setAnnouncement("");
    const timer = window.setTimeout(
      () => setAnnouncement(section ? `${title}. ${CELESTIAL_COURTESY}` : CELESTIAL_COURTESY),
      100
    );
    return () => window.clearTimeout(timer);
  }, [title, section]);

  useEffect(() => {
    if (!section) return undefined;
    const previous = document.title;
    document.title = `${title} – Celestial Church of Christ`;
    return () => { document.title = previous; };
  }, [title, section]);

  return (
    <>
      <aside className="card p-4 text-base leading-6" role="note" aria-label="Courtesy notice" style={{ background: "var(--blue-100)", color: "var(--blue-900)" }}>
        <strong>{CELESTIAL_COURTESY}</strong>
      </aside>
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>
      {section && (
        <div>
          <button type="button" className="btn-secondary min-h-11" onClick={onBack} aria-label="Back">
            Back
          </button>
        </div>
      )}
      <h1 className="text-xl font-semibold text-[var(--blue-900)]">{title}</h1>
      <p className="text-sm text-[var(--muted)]">Celestial Church of Christ Worldwide</p>
      {share}
      <article className="reading-page card space-y-3 p-4 text-base leading-7 break-words" style={{ overflowWrap: "anywhere" }}>
        {about ? (
          section ? <SectionBody body={about.body} title={title} /> : (
            aboutBlocks(about.body).map((block, index) => {
              if (block.type === "heading") {
                const Heading = `h${block.level}`;
                return <Heading key={index} className="pt-2 text-lg font-semibold text-[var(--blue-900)]">{block.text}</Heading>;
              }
              return <p key={index} className="whitespace-pre-wrap">{block.text}</p>;
            })
          )
        ) : <p>Loading</p>}
      </article>
      {!section && about?.more_links?.length > 0 && (
        <nav className="card space-y-2 p-4" aria-labelledby="celestial-more-heading">
          <h2 id="celestial-more-heading" className="text-lg font-semibold text-[var(--blue-900)]">Learn more</h2>
          <ul className="grid gap-2">
            {about.more_links.map((link) => (
              <li key={link.url}>
                <Link className="btn-secondary min-h-11 w-full" to={link.path}>
                  {link.title}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <a className="btn-primary min-h-11 w-full text-center" href={sourceUrl} target="_blank" rel="noopener noreferrer" aria-label="Read the original on celestialchurch.com (opens in a new tab)">
        Read the original on celestialchurch.com
      </a>
    </>
  );
}
