import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../apiClient";
import { referenceQuery, splitBibleText } from "../bibleRefs.js";

const VerseSheetContext = createContext(null);

export function VerseSheetProvider({ children }) {
  const [open, setOpen] = useState(null);
  const opener = useRef(null);

  const show = (ref, node) => {
    opener.current = node || document.activeElement;
    setOpen(ref);
  };

  const close = () => {
    setOpen(null);
    const node = opener.current;
    if (node && typeof node.focus === "function") node.focus();
  };

  return (
    <VerseSheetContext.Provider value={{ show }}>
      {children}
      {open && <VerseSheet reference={open} onClose={close} />}
    </VerseSheetContext.Provider>
  );
}

export function useVerseSheet() {
  return useContext(VerseSheetContext);
}

export function LinkedText({ text, className }) {
  const sheet = useVerseSheet();
  const parts = splitBibleText(text);
  return (
    <span className={className}>
      {parts.map((part, index) =>
        part.ref && sheet ? (
          <button
            key={`${part.ref.label}-${index}`}
            type="button"
            className="font-medium text-[var(--blue-700)] underline"
            onClick={(event) => sheet.show(part.ref, event.currentTarget)}
          >
            {part.text}
          </button>
        ) : (
          <span key={index}>{part.text}</span>
        )
      )}
    </span>
  );
}

export function RelatedVersesButton({ reference }) {
  const sheet = useVerseSheet();
  if (!sheet) return null;
  return (
    <button
      type="button"
      className="btn-secondary min-h-11 !px-4 text-sm"
      onClick={(event) => {
        const found = splitBibleText(reference).find((part) => part.ref)?.ref;
        if (found) sheet.show(found, event.currentTarget);
      }}
    >
      Related verses
    </button>
  );
}

function firstWords(text) {
  return String(text || "").split(/\s+/).slice(0, 8).join(" ");
}

function RelatedList({ book, chapter, verse }) {
  const [items, setItems] = useState(null);
  const [open, setOpen] = useState({});

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams({ book, chapter: String(chapter), verse: String(verse) });
    api(`/api/bible/related?${params}`)
      .then((data) => {
        if (!cancelled) setItems(data.items || []);
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      });
    return () => {
      cancelled = true;
    };
  }, [book, chapter, verse]);

  if (!items) return <p className="text-sm text-[var(--muted)]">Loading related verses…</p>;
  if (!items.length) return <p className="text-sm text-[var(--muted)]">No related verses yet.</p>;
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Related verses</p>
      {items.map((item) => {
        const expanded = Boolean(open[item.reference]);
        return (
          <div key={item.reference} className="rounded-xl bg-[var(--blue-50)] p-2">
            <button
              type="button"
              className="w-full text-left text-sm"
              aria-expanded={expanded}
              onClick={() => setOpen((current) => ({ ...current, [item.reference]: !expanded }))}
            >
              <span className="font-medium">{item.reference}</span>
              {!expanded && <span className="text-[var(--muted)]"> {item.preview || firstWords(item.text)}</span>}
            </button>
            {expanded && <p className="mt-1 text-sm leading-relaxed">{item.text || "That verse was not found"}</p>}
          </div>
        );
      })}
    </div>
  );
}

function VerseSheet({ reference, onClose }) {
  const titleId = "verse-sheet-title";
  const navigate = useNavigate();
  const closeButton = useRef(null);
  const [passage, setPassage] = useState(null);
  const [expanded, setExpanded] = useState({});

  useEffect(() => {
    closeButton.current?.focus();
    window.history.pushState({ verseSheet: true }, "");
    const onPop = () => onClose();
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    api(`/api/bible/passage?${referenceQuery(reference)}`)
      .then((data) => {
        if (!cancelled) setPassage(data);
      })
      .catch(() => {
        if (!cancelled) setPassage({ found: false, verses: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [reference]);

  const close = () => {
    if (window.history.state?.verseSheet) window.history.back();
    else onClose();
  };

  const single = passage?.found && passage.verses.length === 1;
  const allOpen = passage?.verses?.length && passage.verses.every((verse) => expanded[verse.verse]);

  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/40" onClick={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="max-h-[85vh] w-full overflow-y-auto rounded-t-2xl bg-white p-4"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <h2 id={titleId} className="text-lg font-semibold text-[var(--blue-900)]">{reference.label}</h2>
          <button ref={closeButton} type="button" className="btn-secondary" onClick={close}>Close</button>
        </div>
        {!passage && <p role="status">Loading…</p>}
        {passage && !passage.found && <p>That verse was not found</p>}
        {passage?.found && single && (
          <div className="space-y-3">
            <p className="scripture leading-relaxed">{passage.verses[0].text}</p>
            <RelatedList book={passage.verses[0].book} chapter={passage.verses[0].chapter} verse={passage.verses[0].verse} />
          </div>
        )}
        {passage?.found && !single && (
          <div className="space-y-2">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                const next = {};
                for (const verse of passage.verses) next[verse.verse] = !allOpen;
                setExpanded(next);
              }}
            >
              {allOpen ? "Collapse all" : "Expand all"}
            </button>
            {passage.verses.map((verse) => {
              const open = Boolean(expanded[verse.verse]);
              return (
                <div key={verse.reference} className="rounded-xl border border-[var(--blue-100)] p-2">
                  <button
                    type="button"
                    className="w-full text-left text-sm"
                    aria-expanded={open}
                    onClick={() => setExpanded((current) => ({ ...current, [verse.verse]: !open }))}
                  >
                    <span className="font-medium">{verse.verse}</span> {open ? verse.text : verse.preview}
                  </button>
                  {open && <div className="mt-2"><RelatedList book={verse.book} chapter={verse.chapter} verse={verse.verse} /></div>}
                </div>
              );
            })}
          </div>
        )}
        <button
          type="button"
          className="btn-primary mt-4 w-full"
          onClick={() => {
            onClose();
            navigate(`/bible?${referenceQuery(reference)}`);
          }}
        >
          Open in Bible
        </button>
        <p className="mt-3 text-xs text-[var(--muted)]">Cross references: OpenBible.info (CC BY), mainly from the Treasury of Scripture Knowledge</p>
      </div>
    </div>
  );
}
