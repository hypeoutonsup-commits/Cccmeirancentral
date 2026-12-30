import React, { useEffect, useId, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { INTERRUPTED_MESSAGE, ListenController, MAX_RATE, MIN_RATE, currentVoice, voiceMessage } from "../listen";

export function useListen({ mode, bible = null, reading = null }) {
  const { user } = useAuth();
  const uid = user?.uid || "";
  const readingKey = mode === "daily"
    ? JSON.stringify([reading?.date || "", reading?.reference || "", reading?.text || "", reading?.explanation || ""])
    : "";
  const [controller, setController] = useState(null);
  const [state, setState] = useState(null);

  useEffect(() => {
    if ((mode === "bible" && !bible) || (mode === "daily" && !reading)) {
      setController(null);
      setState(null);
      return undefined;
    }
    const instance = new ListenController({ mode, uid, bible, reading });
    const unsubscribe = instance.subscribe(setState);
    setController(instance);
    setState(instance.getSnapshot());
    instance.attach();
    return () => {
      unsubscribe();
      instance.detach();
    };
    // The reading key changes only when the spoken content changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, uid, bible, readingKey]);

  return { controller, state };
}

/** `resumeAllowed` lets a page limit Resume to the passage it is showing. */
export default function ListenControls({ controller, state, onPlay, disabled = false, resumeAllowed = true, restartWhilePlaying = true, title = "Listen", playDescribedBy = "", warmStatus = false }) {
  const [voiceWarning, setVoiceWarning] = useState("");
  const id = useId();

  useEffect(() => {
    const synth = typeof window !== "undefined" ? window.speechSynthesis : null;
    let timer;
    const check = () => {
      if (!synth || typeof window.SpeechSynthesisUtterance === "undefined") {
        setVoiceWarning(voiceMessage());
        return;
      }
      let voices = [];
      try {
        voices = synth.getVoices() || [];
      } catch {
        voices = [];
      }
      setVoiceWarning(currentVoice(voices) ? "" : voiceMessage());
    };
    timer = setTimeout(check, 1200);
    synth?.addEventListener?.("voiceschanged", check);
    return () => {
      clearTimeout(timer);
      synth?.removeEventListener?.("voiceschanged", check);
    };
  }, []);

  if (!controller || !state) return null;

  const playing = state.status === "playing";
  const active = playing || state.status === "paused";
  const canResume = !playing && state.hasSaved && !state.finished && resumeAllowed;
  const playLocked = disabled || (playing && !(state.single && restartWhilePlaying));
  const warning = state.error || voiceWarning;
  const unavailable = "aria-disabled:cursor-default aria-disabled:opacity-65";

  return (
    <section className="card p-4" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="font-semibold">{title}</h2>
      {((state.hasSaved && resumeAllowed) || playing) && (
        <p className="mt-1 text-sm text-[var(--muted)]">
          {playing ? "Reading: " : warmStatus ? `You stopped at ${controller.label()}. Continue?` : "Stopped at: "}
          {!warmStatus || playing ? controller.label() : ""}
        </p>
      )}
      {state.interrupted && (
        <button
          type="button"
          className="btn-primary mt-3 w-full"
          onClick={(event) => {
            const section = event.currentTarget.closest("section");
            controller.resume();
            section?.querySelector('[aria-label="Pause reading"]')?.focus({ preventScroll: true });
          }}
        >
          {INTERRUPTED_MESSAGE}
        </button>
      )}
      <div className="listen-actions mt-3" role="group" aria-label={`${title} controls`}>
        <button
          type="button"
          className={`btn-primary ${unavailable}`}
          aria-label="Play reading"
          aria-describedby={playDescribedBy || undefined}
          aria-disabled={playLocked}
          onClick={() => {
            if (playLocked) return;
            if (onPlay) onPlay();
            else controller.play();
          }}
        >
          Play
        </button>
        <button type="button" className={`btn-secondary ${unavailable}`} aria-label="Pause reading" aria-disabled={!playing} onClick={() => controller.pause()}>
          Pause
        </button>
        <button type="button" className={`btn-secondary ${unavailable}`} aria-label="Resume reading" aria-disabled={!canResume} onClick={() => { if (canResume) controller.resume(); }}>
          Resume
        </button>
        <button type="button" className={`btn-secondary ${unavailable}`} aria-label="Stop reading" aria-disabled={!active} onClick={() => { if (active) controller.stop(); }}>
          Stop
        </button>
      </div>
      {state.wakeSupported && (
        <label className="mt-3 flex min-h-11 items-center gap-3 text-sm">
          <input
            type="checkbox"
            className="h-5 w-5"
            checked={state.keepScreenOn}
            onChange={(event) => controller.setKeepScreenOn(event.target.checked)}
          />
          Keep screen on while listening
        </label>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label htmlFor={`${id}-speed`} className="text-sm font-medium">Reading speed</label>
        <select
          id={`${id}-speed`}
          value={state.rate}
          onChange={(event) => controller.setRate(Number(event.target.value))}
          className="min-h-11 rounded-lg border bg-white px-2 text-sm"
        >
          {[MIN_RATE, 0.9, 1, 1.1, 1.25, MAX_RATE].map((rate) => <option key={rate} value={rate}>{rate}x</option>)}
        </select>
      </div>
      {warning && <p role="status" className="mt-2 text-sm text-[var(--danger)]">{warning}</p>}
      {state.wakeError && <p role="status" className="mt-2 text-sm text-[var(--muted)]">{state.wakeError}</p>}
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{state.announcement}</p>
    </section>
  );
}

export function DailyListen({ reading }) {
  const { controller, state } = useListen({ mode: "daily", reading });
  return (
    <div className="mt-4">
      <ListenControls
        controller={controller}
        state={state}
        title="Listen to today's reading"
        onPlay={() => {
          if (!controller) return;
          if (state?.status === "paused") controller.resume();
          else controller.play();
        }}
      />
    </div>
  );
}
