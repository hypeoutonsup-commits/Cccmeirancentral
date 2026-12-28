import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { BIBLE_BOOKS, bibleQueryReady, loadBible, parseBibleReference, referenceLabel, searchBible } from "../bible";
import { adjacentChapter, findBibleBook, verseText } from "../listen";
import ListenControls, { useListen } from "../components/ListenControls";
import ExplainVerse from "../components/ExplainVerse";
import { useAuth } from "../context/AuthContext";
import { api } from "../apiClient";

export function bibleLink({ book, chapter = 1, verse = null, end = null }) {
  const params = new URLSearchParams({ book, chapter: String(chapter) });
  if (verse) {
    params.set("verse", String(verse));
    if (end && Number(end) !== Number(verse)) params.set("end", String(end));
  }
  return `/bible?${params.toString()}`;
}

function positive(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : fallback;
}

function parseView(bible, params) {
  const ref = params.get("ref") || params.get("reference");
  let bookName = params.get("book");
  let chapter = positive(params.get("chapter"), 1);
  let verse = positive(params.get("verse"), 0);
  let end = positive(params.get("end"), verse);

  if (!bookName && ref) {
    const parsed = parseBibleReference(ref)[0];
    if (parsed) {
      bookName = parsed.book;
      chapter = parsed.chapter;
      verse = parsed.verse || 0;
      end = parsed.end || verse;
    }
  }
  if (!bookName) return null;

  let book = findBibleBook(bible, bookName);
  if (book < 0) {
    const parsed = parseBibleReference(bookName)[0];
    if (parsed) book = parsed.index;
  }
  if (book < 0) return { book: 0, chapter: 1, verse: 0, end: 0, invalid: true };
  const chapters = bible[book][1];
  if (!chapters[chapter - 1]) return { book, chapter, verse: 0, end: 0, invalid: true };
  if (verse && !chapters[chapter - 1][verse - 1]) return { book, chapter, verse: 0, end: 0, invalid: true };
  if (end < verse || end > chapters[chapter - 1].length) end = verse;
  return { book, chapter, verse, end };
}

export default function BiblePage() {
  const [bible, setBible] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError("");
    loadBible()
      .then((data) => {
        if (!cancelled) setBible(data);
      })
      .catch(() => {
        if (!cancelled) setError("Unable to load the Bible. Please try again.");
      });
    return () => { cancelled = true; };
  }, [attempt]);

  if (!bible) {
    return (
      <div className="mx-auto w-full max-w-[720px] px-4 py-4">
        <h1 className="mb-4 text-2xl font-bold">Bible</h1>
        {error ? (
          <div className="card p-4">
            <p role="alert">{error}</p>
            <button type="button" className="btn-secondary mt-3" onClick={() => setAttempt((value) => value + 1)}>Try again</button>
          </div>
        ) : <p role="status">Loading the Bible…</p>}
      </div>
    );
  }
  return <BibleReader bible={bible} />;
}

function BibleReader({ bible }) {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const { controller, state } = useListen({ mode: "bible", bible });
  const [view, setView] = useState(() => parseView(bible, params) || { book: 0, chapter: 1, verse: 0, end: 0 });
  const [query, setQuery] = useState(() => params.get("q") || "");
  const [submitted, setSubmitted] = useState(() => params.get("q") || "");
  const controllerRef = useRef(controller);
  controllerRef.current = controller;
  const previousRoute = useRef(null);
  const initializedController = useRef(null);
  const ownRoute = useRef(null);
  const continueSaved = useRef(true);
  const reader = useRef(null);
  const [scrollTarget, setScrollTarget] = useState(0);
  const { me, isAdmin } = useAuth();
  const [downloadReady, setDownloadReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api("/api/explanations/status", { retry: false })
      .then((data) => { if (!cancelled) setDownloadReady(Boolean(data.complete && (data.download || isAdmin))); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isAdmin, me?.premium]);

  const downloadExplanations = async () => {
    const data = await api(isAdmin ? "/api/admin/explanations/download" : "/api/explanations/download", { action: true });
    const url = URL.createObjectURL(new Blob([JSON.stringify(data.explanations, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = data.filename || "verse-reflections.json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const results = useMemo(() => searchBible(bible, submitted), [bible, submitted]);
  const search = params.toString();

  // Follow links, including legacy links redirected from Daily Commit.
  useEffect(() => {
    const routeKey = `${location.key}:${search}`;
    if (previousRoute.current === routeKey) return;
    const first = previousRoute.current === null;
    previousRoute.current = routeKey;
    // Choosing a verse here updates the address but must not stop its reading or move the page.
    const own = ownRoute.current === search;
    ownRoute.current = null;
    if (own) return;
    const next = parseView(bible, params);
    if (params.has("q")) {
      setQuery(params.get("q") || "");
      setSubmitted(params.get("q") || "");
    }
    if (!first) {
      const current = controllerRef.current;
      if (current) current.stop();
    }
    if (next) {
      continueSaved.current = false;
      setView(next);
      if (next.verse || !first) setScrollTarget((value) => value + 1);
    } else {
      continueSaved.current = true;
      const saved = controllerRef.current?.getSnapshot();
      if (saved?.hasSaved) {
        setView({ book: saved.position.book, chapter: saved.position.chapter, verse: saved.position.verse, end: saved.position.verse });
      } else if (!first) {
        setView({ book: 0, chapter: 1, verse: 0, end: 0 });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bible, location.key, search]);

  useEffect(() => {
    if (!controller || initializedController.current === controller) return;
    initializedController.current = controller;
    const saved = controller.getSnapshot();
    if (!parseView(bible, params) && saved.hasSaved) {
      // Open on the saved chapter with every verse showing. A verse is isolated only when the member chooses one.
      setView({ book: saved.position.book, chapter: saved.position.chapter, verse: 0, end: 0 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controller, bible]);

  const listening = state && (state.status === "playing" || state.status === "paused");
  const spoken = state?.position;

  // Follow continuous reading across chapters and books.
  useEffect(() => {
    if (!spoken || !state || state.status !== "playing") return;
    setView((current) => {
      if (current.book === spoken.book && current.chapter === spoken.chapter) return current;
      return {
        book: spoken.book,
        chapter: spoken.chapter,
        verse: 0,
        end: 0,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spoken?.book, spoken?.chapter, spoken?.verse, state?.status]);

  const bookName = bible[view.book]?.[0] || BIBLE_BOOKS[0][0];
  const chapters = bible[view.book]?.[1] || [];
  const verses = view.invalid && !chapters[view.chapter - 1] ? [] : (chapters[view.chapter - 1] || []);
  const previous = adjacentChapter(bible, view.book, Math.min(Math.max(view.chapter, 1), chapters.length || 1), -1);
  const next = adjacentChapter(bible, view.book, Math.min(Math.max(view.chapter, 1), chapters.length || 1), 1);

  const spokenHere = listening && spoken && spoken.book === view.book && spoken.chapter === view.chapter;

  useEffect(() => {
    if (!scrollTarget || !reader.current) return;
    const target = view.verse ? reader.current.querySelector(`[data-verse="${view.verse}"]`) : reader.current;
    target?.scrollIntoView?.({ block: "start", behavior: "auto" });
    // Scroll only when the member opens or selects a passage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollTarget]);

  useEffect(() => {
    if (!spokenHere || state?.status !== "playing" || !reader.current) return;
    const target = reader.current.querySelector(`[data-verse="${spoken.verse}"]`);
    if (!target) return;
    const rect = target.getBoundingClientRect?.();
    if (rect && rect.top >= 100 && rect.bottom <= window.innerHeight - 100) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    target.scrollIntoView?.({ block: "center", behavior: reduced ? "auto" : "smooth" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spokenHere, spoken?.book, spoken?.chapter, spoken?.verse, state?.status]);

  const navigateTo = (nextView) => {
    controller?.stop();
    continueSaved.current = false;
    const link = bibleLink({
      book: bible[nextView.book][0],
      chapter: nextView.chapter,
      verse: nextView.verse || null,
      end: nextView.end || null,
    });
    setView(nextView);
    setParams(new URLSearchParams(link.split("?")[1]));
  };

  const chooseVerse = (verse) => {
    navigateTo({ book: view.book, chapter: view.chapter, verse, end: verse });
  };

  const readVerse = (verse) => {
    if (!controller) return;
    continueSaved.current = false;
    const next = new URLSearchParams(bibleLink({ book: bookName, chapter: view.chapter, verse }).split("?")[1]);
    if (next.toString() !== search) {
      ownRoute.current = next.toString();
      setParams(next, { replace: true });
    }
    setView({ book: view.book, chapter: view.chapter, verse, end: verse });
    // Phones allow speech only when it starts directly from the tap.
    controller.play({ book: view.book, chapter: view.chapter, verse, chunk: 0 }, { single: true });
  };

  const startPosition = continueSaved.current && state?.hasSaved && !state.finished
    ? { ...state.position }
    : {
      book: view.book,
      chapter: view.chapter,
      verse: view.verse || 1,
      chunk: 0,
    };

  const isolated = view.verse > 0 && (view.end || view.verse) === view.verse;

  const play = () => {
    if (!controller) return;
    // One chosen verse: Play reads only that verse.
    if (isolated) {
      continueSaved.current = false;
      controller.play({ book: view.book, chapter: view.chapter, verse: view.verse, chunk: 0 }, { single: true });
      return;
    }
    if (!verseText(bible, startPosition)) return;
    continueSaved.current = true;
    controller.play(startPosition);
  };

  // Resuming a saved passage should display that passage.
  useEffect(() => {
    if (!controller) return undefined;
    return controller.subscribe((snapshot) => {
      if (snapshot.status !== "playing" || snapshot.single) return;
      continueSaved.current = true;
      const p = snapshot.position;
      setView((current) => (
        current.book === p.book && current.chapter === p.chapter && !current.invalid
          ? current
          : {
            book: p.book,
            chapter: p.chapter,
            verse: 0,
            end: 0,
          }
      ));
    });
  }, [controller]);

  const openResult = (item) => {
    const resultParams = new URLSearchParams(item.link.split("?")[1] || "");
    const nextView = parseView(bible, resultParams);
    if (!nextView) return;
    navigateTo(nextView);
  };

  const explanationReference = view.verse && verses[view.verse - 1]
    ? referenceLabel({ book: bookName, chapter: view.chapter, verse: view.verse, end: view.end || view.verse })
    : "";

  const chapterNavigation = (suffix) => (
    <nav aria-label={`Chapter navigation${suffix ? ` (${suffix})` : ""}`} className="flex flex-wrap items-center justify-between gap-2">
      <button
        type="button"
        className="btn-secondary !px-3"
        disabled={!previous}
        onClick={() => previous && navigateTo({ ...previous, verse: 0, end: 0 })}
        aria-label={previous ? `Previous chapter: ${referenceLabel({ book: bible[previous.book][0], chapter: previous.chapter })}` : "Previous chapter"}
      >
        ← Previous chapter
      </button>
      <button
        type="button"
        className="btn-secondary !px-3"
        disabled={!next}
        onClick={() => next && navigateTo({ ...next, verse: 0, end: 0 })}
        aria-label={next ? `Next chapter: ${referenceLabel({ book: bible[next.book][0], chapter: next.chapter })}` : "Next chapter"}
      >
        Next chapter →
      </button>
    </nav>
  );

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-4 px-4 py-4 pb-8" lang="en">
      <div>
        <Link to="/daily" className="inline-flex min-h-11 items-center text-sm">← Daily Commit</Link>
        <h1 className="text-2xl font-bold">Bible</h1>
        <p className="text-sm text-[var(--muted)]">King James Version</p>
      </div>

      <section className="card p-4" aria-labelledby="bible-search-title">
        <h2 id="bible-search-title" className="font-semibold">Search the Bible</h2>
        <form
          role="search"
          aria-label="Search the Bible"
          className="mt-2"
          onSubmit={(event) => {
            event.preventDefault();
            setSubmitted(query.trim());
          }}
        >
          <label htmlFor="bible-search-input" className="block text-sm">Words or a reference, such as John 3:16</label>
          <div className="mt-1 flex gap-2">
            <input
              id="bible-search-input"
              type="search"
              value={query}
              maxLength={100}
              autoComplete="off"
              onChange={(event) => setQuery(event.target.value)}
              className="min-h-11 min-w-0 flex-1 rounded-xl border px-3 text-sm"
            />
            <button type="submit" className="btn-primary">Search</button>
          </div>
        </form>
        <p role="status" aria-live="polite" className="mt-2 text-sm text-[var(--muted)]">
          {submitted
            ? (!bibleQueryReady(submitted)
              ? "Type at least 3 letters or numbers."
              : results.length
                ? `${results.length} ${results.length === 1 ? "result" : "results"}`
                : "No Bible results found.")
            : ""}
        </p>
        {results.length > 0 && (
          <ul className="mt-2 max-h-80 overflow-y-auto" aria-label="Bible search results">
            {results.map((item) => (
              <li key={item.id} className="border-t border-[var(--blue-100)] first:border-0">
                <a
                  href={item.link.replace(/^\/daily\?/, "/bible?")}
                  className="block min-h-11 rounded-lg px-2 py-2"
                  onClick={(event) => {
                    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    event.preventDefault();
                    openResult(item);
                  }}
                >
                  <span className="block font-medium">{item.title}</span>
                  <span className="scripture mt-1 block text-sm">{item.excerpt}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card p-4" aria-label="Choose a Bible passage">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="col-span-2 sm:col-span-1">
            <label htmlFor="bible-book" className="mb-1 block text-sm font-medium">Book</label>
            <select
              id="bible-book"
              value={view.book}
              onChange={(event) => navigateTo({ book: Number(event.target.value), chapter: 1, verse: 0, end: 0 })}
              className="min-h-11 w-full rounded-lg border bg-white px-2 text-sm"
            >
              {bible.map(([name], index) => <option key={name} value={index}>{name}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="bible-chapter" className="mb-1 block text-sm font-medium">Chapter</label>
            <select
              id="bible-chapter"
              value={chapters[view.chapter - 1] ? view.chapter : ""}
              onChange={(event) => navigateTo({ book: view.book, chapter: Number(event.target.value), verse: 0, end: 0 })}
              className="min-h-11 w-full rounded-lg border bg-white px-2 text-sm"
            >
              {!chapters[view.chapter - 1] && <option value="" disabled>Unavailable</option>}
              {chapters.map((_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="bible-verse" className="mb-1 block text-sm font-medium">Verse</label>
            <select
              id="bible-verse"
              value={view.verse || ""}
              disabled={!verses.length}
              onChange={(event) => {
                const verse = Number(event.target.value);
                if (verse) chooseVerse(verse);
                else navigateTo({ book: view.book, chapter: view.chapter, verse: 0, end: 0 });
              }}
              className="min-h-11 w-full rounded-lg border bg-white px-2 text-sm"
            >
              <option value="">All Verses</option>
              {verses.map((_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
            </select>
          </div>
        </div>
        <div className="mt-3">{chapterNavigation("")}</div>
      </section>

      <div>
        <p className="mb-2 text-sm text-[var(--muted)]">
          {isolated
            ? `Play reads only ${referenceLabel({ book: bookName, chapter: view.chapter, verse: view.verse })}. Choose All Verses to read the whole chapter.`
            : verseText(bible, startPosition)
              ? `Listen from ${referenceLabel({ book: bible[startPosition.book][0], chapter: startPosition.chapter, verse: startPosition.verse })}. Play reads verse by verse and continues to the next chapter and book. Tap a verse number to hear only that verse.`
              : "Choose an available chapter to listen."}
        </p>
        <ListenControls
          controller={controller}
          state={state}
          onPlay={play}
          disabled={isolated ? !verses[view.verse - 1] : !verseText(bible, startPosition)}
          title="Listen to the Bible"
        />
        {downloadReady && (
          <button type="button" className="btn-secondary mt-3 min-h-11" onClick={() => downloadExplanations().catch(() => {})}>
            Download verse reflections
          </button>
        )}
      </div>

      <article ref={reader} className="card scroll-mt-24 p-4" aria-labelledby="bible-chapter-title">
        <h2 id="bible-chapter-title" className="mb-3 text-xl font-bold">
          {isolated
            ? referenceLabel({ book: bookName, chapter: view.chapter, verse: view.verse })
            : referenceLabel({ book: bookName, chapter: view.chapter })}
        </h2>
        {view.invalid && <p role="alert" className="mb-3 text-sm text-[var(--danger)]">This passage is not available. Choose another book, chapter, or verse.</p>}
        {verses.map((text, index) => {
          const number = index + 1;
          if (view.verse > 0 && (number < view.verse || number > (view.end || view.verse))) return null;
          const selected = view.verse > 0 && number >= view.verse && number <= (view.end || view.verse);
          const reading = Boolean(spokenHere && spoken.verse === number);
          return (
            <div
              key={number}
              data-verse={number}
              aria-current={reading || (!spokenHere && selected) ? "true" : undefined}
              className={`mb-2 scroll-mt-24 rounded px-1 py-1 ${
                reading
                  ? "bg-[var(--blue-100)] ring-2 ring-[var(--blue-700)]"
                  : selected ? "bg-[var(--blue-50)]" : ""
              }`}
            >
              <p className="scripture leading-relaxed">
                <button
                  type="button"
                  onClick={() => readVerse(number)}
                  aria-label={`Listen to ${referenceLabel({ book: bookName, chapter: view.chapter, verse: number })} only`}
                  className="mr-1 inline-flex min-h-8 min-w-8 items-center justify-center rounded font-sans text-xs font-semibold text-[var(--blue-700)]"
                >
                  {number}
                </button>
                {text}
                {reading && <span className="sr-only"> (currently reading)</span>}
              </p>
            </div>
          );
        })}
        {explanationReference && <ExplainVerse key={explanationReference} reference={explanationReference} />}
      </article>

      {chapterNavigation("end of chapter")}
    </div>
  );
}
