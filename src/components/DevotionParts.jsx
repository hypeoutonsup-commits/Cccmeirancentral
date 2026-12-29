import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../apiClient";
import { dismissNotice, readNotices } from "../offline/devotion";
import { JOURNAL_MAX, lengthOf } from "../devotion";
import { PremiumNote } from "./JourneyExtras";

export const INPUT = "min-h-11 w-full rounded-xl border px-3";
export const AREA = "w-full rounded-xl border p-3";

export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function useHeading(when) {
  const ref = useRef(null);
  useEffect(() => {
    if (when === null) return;
    ref.current?.focus({ preventScroll: true });
    window.scrollTo?.(0, 0);
  }, [when]);
  return ref;
}

export function BackLink({ to = "/devotion", children = "Back to Devotion" }) {
  return <Link to={to} className="inline-flex min-h-11 items-center text-sm text-[var(--blue-700)]"><span aria-hidden="true" className="mr-1">←</span>{children}</Link>;
}

export function TextBox({ id, label, value, onChange, rows = 6 }) {
  const left = JOURNAL_MAX - lengthOf(value.trim());
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      <textarea id={id} rows={rows} maxLength={JOURNAL_MAX} className={AREA} value={value} aria-describedby={`${id}-left`} onChange={(event) => onChange(event.target.value)} />
      <p id={`${id}-left`} className="text-sm text-[var(--muted)]">{Math.max(0, left).toLocaleString("en")} of 2,000 characters left</p>
    </div>
  );
}

/** Shown only when a saved change was refused. Refused journal words stay here until the member dismisses them. */
export function SyncNotices({ uid, journal = false }) {
  const [list, setList] = useState([]);
  useEffect(() => {
    if (!uid) return undefined;
    let live = true;
    const load = () => readNotices(uid).then((next) => { if (live) setList(next.filter((item) => item.message.includes("journal") === journal)); });
    load();
    window.addEventListener("ccc-devotion-synced", load);
    return () => { live = false; window.removeEventListener("ccc-devotion-synced", load); };
  }, [uid, journal]);
  return list.map((item) => (
    <div key={item.id} className="card space-y-2 p-4">
      <p role="status" className="text-sm">{item.message}</p>
      {item.entry && <p className="whitespace-pre-wrap break-words text-sm">{[item.entry.title, item.entry.text].filter(Boolean).join("\n")}</p>}
      <button type="button" className="btn-secondary" onClick={() => dismissNotice(uid, item.id).then(() => setList((all) => all.filter((other) => other.id !== item.id)))}>Dismiss</button>
    </div>
  ));
}

function drawCard(card, name) {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1080;
  const pen = canvas.getContext("2d");
  pen.fillStyle = "#0f2a5c";
  pen.fillRect(0, 0, 1080, 1080);
  pen.strokeStyle = "#e0b83c";
  pen.lineWidth = 8;
  pen.strokeRect(60, 60, 960, 960);
  pen.textAlign = "center";
  const line = (text, y, font, color) => {
    pen.font = font;
    pen.fillStyle = color;
    pen.fillText(text, 540, y, 860);
  };
  line(card.journey, 330, "600 60px sans-serif", "#ffffff");
  line(`Day ${card.day} of ${card.total_days}`, 430, "48px sans-serif", "#dbe7ff");
  line(card.reference, 600, "bold 92px serif", "#f2cf5b");
  line("King James Version", 680, "36px sans-serif", "#dbe7ff");
  if (name) line(name, 880, "48px sans-serif", "#ffffff");
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The card could not be made. Please try again."))), "image/png"));
}

export function ShareCard({ journeyKey, day, total }) {
  const [card, setCard] = useState(null);
  const [locked, setLocked] = useState(false);
  const [name, setName] = useState("");
  const [image, setImage] = useState(null);
  const [error, setError] = useState("");
  const field = useRef(null);

  const open = async () => {
    setError("");
    try {
      setCard((await api("/api/devotion/share-card", { method: "POST", body: { key: journeyKey, day } })).card);
    } catch (err) {
      if (err.status === 403) setLocked(true);
      else setError(err.message);
    }
  };

  useEffect(() => { if (card) field.current?.focus(); }, [card]);
  useEffect(() => {
    if (!card) return undefined;
    let live = true;
    let url = "";
    setImage(null);
    drawCard(card, name.trim()).then((blob) => {
      if (!live) return;
      url = URL.createObjectURL(blob);
      setImage({ blob, url, file: new File([blob], `journey-day-${day}.png`, { type: "image/png" }) });
    }).catch((err) => live && setError(err.message));
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [card, name, day]);

  const canShare = Boolean(image && navigator.canShare?.({ files: [image.file] }));
  const share = () => navigator.share({ files: [image.file] }).catch((err) => { if (err.name !== "AbortError") setError("Sharing did not work. You can save the image instead."); });

  return (
    <div className="space-y-2">
      {!card && <button type="button" className="btn-secondary" onClick={open}>Create a share card</button>}
      {locked && <PremiumNote what="Share cards are" />}
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      {card && (
        <section className="space-y-3 rounded-xl border p-3" aria-labelledby="share-card-title">
          <h3 id="share-card-title" className="font-semibold">Share card</h3>
          <label htmlFor="share-card-name" className="block text-sm font-medium">Name on the card (optional)</label>
          <input id="share-card-name" ref={field} className={INPUT} maxLength={40} value={name} onChange={(event) => setName(event.target.value)} />
          {image && <img src={image.url} className="w-full max-w-sm rounded-xl" width="384" height="384" alt={`Share card: ${card.journey}, day ${card.day} of ${total}, ${card.reference}${name.trim() ? `, ${name.trim()}` : ""}`} />}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary" disabled={!image} onClick={() => saveBlob(image.blob, image.file.name)}>Save image</button>
            {canShare && <button type="button" className="btn-primary" onClick={share}>Share image</button>}
            <button type="button" className="btn-secondary" onClick={() => setCard(null)}>Close</button>
          </div>
        </section>
      )}
    </div>
  );
}
