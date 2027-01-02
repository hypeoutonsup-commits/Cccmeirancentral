import React, { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../apiClient";
import TimeText, { DayText } from "../components/TimeText";
import { LinkedText } from "../components/VerseSheet";

export default function EventPage() {
  const { id } = useParams();
  const [event, setEvent] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api(`/api/events/${id}`)
      .then((data) => setEvent(data.event))
      .catch((err) => setError(err.message));
  }, [id]);

  if (error) return <p className="p-6 text-center text-sm text-[var(--muted)]">{error}</p>;
  if (!event) return <div className="skeleton mx-4 mt-4 h-40" />;

  return (
    <article className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8 pt-3">
      <Link to="/" className="inline-flex min-h-11 items-center text-sm">Back to Home</Link>
      <div className="card p-4">
        <p className="text-xs font-semibold text-[var(--blue-600)]">Event</p>
        <h1 className="mt-1 text-lg font-semibold text-[var(--blue-700)]">{event.title}</h1>
        <p className="mt-1 text-xs text-[var(--muted)]">{event.starts_at ? <DayText value={event.starts_at} /> : <TimeText value={event.created_at} />}</p>
        {event.body && <p className="mt-3 whitespace-pre-wrap text-sm"><LinkedText text={event.body} /></p>}
      </div>
    </article>
  );
}
