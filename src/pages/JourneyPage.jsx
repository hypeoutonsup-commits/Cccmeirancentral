import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { capital, FRUITS, fruitFor } from "../devotion";
import { changeJournal, completeDay, loadJourney, loadJourneys, rememberJourney, startJourney } from "../offline/devotion";
import { BackLink, ShareCard, SyncNotices, TextBox, useHeading } from "../components/DevotionParts";
import { LinkedText } from "../components/VerseSheet";

const PAGE = "mx-auto w-full max-w-[720px] space-y-4 px-4 pb-8";
const H1 = "text-xl font-semibold text-[var(--blue-900)]";
const H2 = "text-lg font-semibold text-[var(--blue-900)]";
const H3 = "font-semibold text-[var(--blue-900)]";
const KINDS = {
  prayer: { title: "Prayer Journey", path: "/devotion/prayer" },
  fruit: { title: "Fruit of the Spirit", path: "/devotion/fruit" },
};

function useLoader(fetcher, uid) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const current = useRef(fetcher);
  current.current = fetcher;
  const reload = useCallback(() => fetcher().then((next) => {
    if (current.current !== fetcher) return;
    setData(next);
    setError("");
  }).catch((err) => { if (current.current === fetcher) setError(err.message); }), [fetcher]);

  useEffect(() => {
    if (!uid) return undefined;
    setData(null);
    reload();
    const visible = () => { if (!document.hidden) reload(); };
    window.addEventListener("ccc-devotion-synced", reload);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.removeEventListener("ccc-devotion-synced", reload);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [uid, reload]);
  return { data, setData, error, reload };
}

function describe({ status, total_days: total }) {
  if (status.state === "new") return `${total} days`;
  if (status.state === "completed") return "Journey completed";
  if (status.state === "paused") return `Saved for you. ${status.completed_count} of ${total} days done`;
  return `In progress. Day ${status.day} of ${total}`;
}

function FruitOverview({ day, done }) {
  const current = fruitFor(day);
  return (
    <section className="card p-4" aria-labelledby="fruit-overview">
      <h2 id="fruit-overview" className={H2}>The nine fruits</h2>
      <ol className="mt-2 space-y-1">
        {FRUITS.map((fruit, i) => {
          const count = Math.max(0, Math.min(7, done - i * 7));
          const here = fruit === current && done < 63;
          return (
            <li key={fruit} aria-current={here ? "step" : undefined} className={`rounded-xl p-2 text-sm ${here ? "bg-[var(--blue-50)] font-semibold" : ""}`}>
              {i + 1}. {capital(fruit)}: {count === 7 ? "done" : `${count} of 7 days`}{here ? " (current)" : ""}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function DayJournal({ uid, journey, content }) {
  const start = content.journal_prompt ? `${content.journal_prompt}\n` : "";
  const [text, setText] = useState(start);
  const [saved, setSaved] = useState(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    setError("");
    setMessage("");
    if (!text.trim() || text.trim() === content.journal_prompt) { setError("Write your own thoughts in the box first."); return; }
    setBusy(true);
    try {
      const link = { key: journey.key, name: journey.name, up_to: content.day };
      const entry = await changeJournal(uid, saved ? "edit" : "create", {
        text: text.trim(), title: content.title, date: saved?.date || "", journey_key: journey.key, journey_day: content.day, ...(saved ? { id: saved.id } : {}),
      }, { links: [link] });
      setSaved(entry);
      setMessage("Saved in My Journal. Only you can read it.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="space-y-2" onSubmit={submit}>
      <h3 className={H3}>Your journal (optional)</h3>
      <TextBox id="day-journal" label="Private journal entry" rows={5} value={text} onChange={(value) => { setText(value); setMessage(""); }} />
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn-secondary" aria-disabled={busy}>{busy ? "Saving..." : "Save to My Journal"}</button>
        <Link to="/devotion/journal" className="inline-flex min-h-11 items-center text-sm">Open My Journal</Link>
      </div>
      <p role="status" className="text-sm">{message}</p>
    </form>
  );
}

function DayView({ uid, journey, content, note, focusHeading, children }) {
  const heading = useHeading(focusHeading ? content.day : null);
  return (
    <article className="card space-y-4 p-4" aria-labelledby="journey-day">
      <header>
        <h2 id="journey-day" ref={heading} tabIndex={-1} className={H2}>Day {content.day} of {journey.total_days}: {content.title}</h2>
        {content.fruit && <p className="mt-1 font-medium">Fruit: {capital(content.fruit)}</p>}
        {note && <p className="mt-2 text-sm text-[var(--muted)]">{note}</p>}
      </header>
      <section aria-labelledby="day-verse">
        <h3 id="day-verse" className={H3}><LinkedText text={content.reference} /> (KJV)</h3>
        <blockquote className="mt-1 border-l-4 border-[var(--gold)] pl-3 text-lg leading-relaxed">{content.verse}</blockquote>
      </section>
      {[["Reflection", content.reflection], ["Prayer", content.prayer], ["Today's step", content.step]].map(([title, body]) => (
        <section key={title}>
          <h3 className={H3}>{title}</h3>
          <p className="mt-1 whitespace-pre-wrap break-words leading-relaxed"><LinkedText text={body} /></p>
        </section>
      ))}
      <DayJournal uid={uid} journey={journey} content={content} />
      {children}
      <ShareCard journeyKey={journey.key} day={content.day} total={journey.total_days} />
    </article>
  );
}

function JourneyDetail({ uid, journeyKey, kind }) {
  const fetcher = useCallback(() => loadJourney(uid, journeyKey), [uid, journeyKey]);
  const { data: journey, setData, error: loadError, reload } = useLoader(fetcher, uid);
  const [reading, setReading] = useState(null);
  const [moved, setMoved] = useState(false);
  const [justDone, setJustDone] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const heading = useHeading(journey ? "ready" : null);
  const after = useRef(null);

  useEffect(() => { if (journey) rememberJourney(uid, journey); }, [uid, journey]);
  useEffect(() => { if (justDone) after.current?.focus(); }, [justDone]);
  // Back from a past day, return focus to where the member was.
  const lastRead = useRef(null);
  const past = useRef(null);
  useEffect(() => {
    if (!reading && lastRead.current) {
      past.current?.querySelector(`[data-day="${lastRead.current}"]`)?.focus();
      lastRead.current = null;
    }
  }, [reading]);
  const midnight = journey?.next_midnight;
  useEffect(() => {
    const wait = Date.parse(midnight || "") - Date.now();
    if (!(wait > 0 && wait < 864e5 + 1)) return undefined;
    const timer = setTimeout(reload, wait + 2000);
    return () => clearTimeout(timer);
  }, [midnight, reload]);

  const back = kind === "prayer" ? <BackLink to={KINDS.prayer.path}>All Prayer Journeys</BackLink> : <BackLink />;
  if (!journey) return <div className={PAGE}>{back}<h1 className={H1}>{KINDS[kind].title}</h1><p role="status">{loadError || "Loading..."}</p></div>;

  const { status, total_days: total } = journey;
  const find = (day) => journey.days.find((item) => item.day === day);
  const act = async (action) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(err.message);
      if (err.status === 409) reload();
    } finally {
      setBusy(false);
    }
  };
  const finishDay = () => act(async () => {
    const next = await completeDay(uid, journey);
    setData(next);
    setJustDone(status.day);
  });
  const pastDays = journey.completed.map((item) => ({ ...item, content: find(item.day) })).filter((item) => item.content && (status.state !== "done_today" || item.day !== status.day)).reverse();
  const opened = reading && find(reading);

  // Keep today's day on screen after "Done for today" so unsaved journal words stay put.
  const shownDay = status.state === "open" || status.state === "done_today" || (status.state === "completed" && justDone === total) ? find(status.day) : null;
  const doneNote = status.state === "done_today" && <p ref={after} tabIndex={-1} className="rounded-xl bg-[var(--blue-50)] p-3 text-sm font-medium">Done for today. Day {status.next_day} opens after midnight.</p>;
  const errorNote = error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>;

  if (opened) {
    return (
      <div className={PAGE}>
        <button type="button" className="btn-secondary" onClick={() => setReading(null)}>Back to {journey.name}</button>
        <h1 className={H1}>{journey.name}</h1>
        <DayView key={`past-${opened.day}`} uid={uid} journey={journey} content={opened} note="You have completed this day." focusHeading />
        <button type="button" className="btn-secondary" onClick={() => setReading(null)}>Return to journey</button>
      </div>
    );
  }

  return (
    <div className={PAGE}>
      {back}
      <h1 ref={heading} tabIndex={-1} className={H1}>{journey.name}</h1>
      <SyncNotices uid={uid} />
      {status.welcome_back && <p className="rounded-xl bg-[var(--blue-50)] p-3 font-medium text-[var(--blue-900)]">{status.welcome_back}</p>}
      {status.state === "completed" && (
        <section className="card space-y-2 p-4" aria-labelledby="journey-finished">
          <h2 id="journey-finished" ref={after} tabIndex={-1} className={H2}>Thank you for walking these {total} days</h2>
          <p>You have finished {journey.name}. We are glad you made this time, and we hope what you gathered here stays with you.</p>
          <Link to="/devotion" className="inline-flex min-h-11 items-center underline">Begin another journey</Link>
        </section>
      )}
      {status.state === "paused" && (
        <section className="card space-y-3 p-4">
          <h2 className={H2}>Your place is saved</h2>
          <p>You have done {status.completed_count} of {total} days. Continuing here saves your place in the other journey.</p>
          {errorNote}
          <button type="button" className="btn-primary" onClick={() => act(async () => { setData(await startJourney(uid, journey.key)); setMoved(true); })}>Continue this journey</button>
        </section>
      )}
      {shownDay ? (
        <DayView key={`now-${shownDay.day}`} uid={uid} journey={journey} content={shownDay} focusHeading={moved}>
          {status.state === "open" && (
            <div className="space-y-2">
              {errorNote}
              <button type="button" className="btn-primary min-h-12 w-full" aria-disabled={busy} onClick={finishDay}>Done for today</button>
            </div>
          )}
          {doneNote}
        </DayView>
      ) : doneNote || (status.state === "open" && (
        <section className="card space-y-2 p-4">
          <h2 className={H2}>Day {status.day} of {total}</h2>
          <p>This day will be here shortly. Your progress is safe.</p>
        </section>
      ))}
      {journey.kind === "fruit" && <FruitOverview day={status.day} done={status.completed_count} />}
      {pastDays.length > 0 && (
        <section className="card p-4" aria-labelledby="past-days">
          <h2 id="past-days" className={H2}>Completed days</h2>
          <ul ref={past} role="list" className="mt-2">
            {pastDays.map(({ day, content }) => (
              <li key={day} className="border-t border-[var(--blue-100)] first:border-0">
                <button type="button" data-day={day} className="min-h-11 w-full py-2 text-left text-[var(--blue-700)] underline" onClick={() => { lastRead.current = day; setReading(day); }}>
                  Day {day}: {content.title}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {journey.active && <Link to="/settings" className="inline-flex min-h-11 items-center text-sm">Daily reminder settings</Link>}
    </div>
  );
}

function JourneyList({ uid, kind }) {
  const { title, path } = KINDS[kind];
  const fetcher = useCallback(() => loadJourneys(uid), [uid]);
  const { data, error: loadError } = useLoader(fetcher, uid);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const navigate = useNavigate();
  const journeys = (data?.journeys || []).filter((item) => item.kind === kind);
  const single = kind === "fruit" && journeys.length === 1 ? journeys[0] : null;
  const heading = useHeading(kind);

  if (single && single.status.state !== "new") return <JourneyDetail uid={uid} journeyKey={single.key} kind={kind} />;

  const begin = async (item) => {
    if (busy.current) return;
    busy.current = true;
    setError("");
    try {
      await startJourney(uid, item.key);
      navigate(`${path}?journey=${item.key}`);
    } catch (err) {
      setError(err.message);
    } finally {
      busy.current = false;
    }
  };
  const running = journeys.some((item) => item.active);

  return (
    <div className={PAGE}>
      <BackLink />
      <h1 ref={heading} tabIndex={-1} className={H1}>{title}</h1>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      {!data && <p role="status">{loadError || "Loading..."}</p>}
      {data && !journeys.length && <p>No journeys are available yet. Please check back soon.</p>}
      {journeys.length > 0 && (
        <p className="text-sm text-[var(--muted)]">
          One step each day. If you miss a day, carry on where you stopped.{kind === "prayer" && journeys.length > 1 ? " You follow one Prayer Journey at a time and can switch without losing your place." : ""}
        </p>
      )}
      <ul role="list" className="space-y-3">
        {journeys.map((item) => {
          const label = item.status.state === "paused" ? "Continue" : running ? "Switch to this journey" : "Start";
          return (
            <li key={item.key} className="card space-y-2 p-4">
              <h2 className="font-semibold text-[var(--blue-900)]">{item.name}</h2>
              <p className="text-sm text-[var(--muted)]">{single && item.status.state === "new" ? "63 days, seven for each of the nine fruits in Galatians 5:22-23." : describe(item)}</p>
              <div className="flex flex-wrap items-center gap-3">
                {(item.status.state === "new" || item.status.state === "paused") && (
                  <button type="button" className="btn-primary" aria-label={`${label}, ${item.name}`} onClick={() => begin(item)}>{label}</button>
                )}
                {item.status.state !== "new" && (
                  <Link to={`${path}?journey=${item.key}`} aria-label={`Open ${item.name}`} className={item.active ? "btn-primary inline-flex items-center" : "inline-flex min-h-11 items-center"}>Open</Link>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default function JourneyPage({ kind }) {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const key = params.get("journey");
  const uid = user?.uid;
  if (!uid) return null;
  return key ? <JourneyDetail key={`${uid}-${key}`} uid={uid} journeyKey={encodeURIComponent(key)} kind={kind} /> : <JourneyList key={`${uid}-${kind}`} uid={uid} kind={kind} />;
}
