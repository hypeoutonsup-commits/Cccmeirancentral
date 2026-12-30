import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";

/** Numbers that begin with the typed digits, in order. */
export function matchingNumbers(count, typed) {
  const digits = String(typed || "").replace(/\D/g, "").replace(/^0+/, "");
  const all = Array.from({ length: count }, (_, index) => index + 1);
  if (!String(typed || "").trim()) return all;
  return digits ? all.filter((number) => String(number).startsWith(digits)) : [];
}

/**
 * A dropdown of numbered choices with a box at the top for typing a number.
 * Enter or a tap on a match chooses that number. `allLabel` adds a choice with the value 0.
 */
export default function NumberPicker({ id, label, placeholder, count, value, display, allLabel, disabled = false, align = "left", onChange }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const root = useRef(null);
  const trigger = useRef(null);
  const input = useRef(null);
  const list = useRef(null);
  const matches = useMemo(() => matchingNumbers(count, typed), [count, typed]);
  const noun = label.toLowerCase();

  useEffect(() => {
    if (!open) return undefined;
    // On phones the keyboard opens when the member taps the box, so it does not cover the list at once.
    if (window.matchMedia?.("(hover: hover) and (pointer: fine)")?.matches) input.current?.focus?.({ preventScroll: true });
    const chosen = list.current?.querySelector?.('[aria-current="true"]');
    if (chosen && list.current) list.current.scrollTop = Math.max(0, chosen.offsetTop - list.current.clientHeight / 2);
    const outside = (event) => {
      if (root.current?.contains?.(event.target)) return;
      setOpen(false);
    };
    document.addEventListener?.("pointerdown", outside);
    return () => document.removeEventListener?.("pointerdown", outside);
  }, [open]);

  const close = () => {
    setOpen(false);
    setTyped("");
  };

  const choose = (number) => {
    // Closing the box also puts the phone keyboard away.
    input.current?.blur?.();
    close();
    trigger.current?.focus?.({ preventScroll: true });
    onChange(number);
  };

  // An exact number comes first in prefix order, so the first match is the one wanted.
  const submit = (event) => {
    event.preventDefault?.();
    if (typed.trim() && matches.length) choose(matches[0]);
  };

  const optionClass = (selected) => `min-h-11 rounded-lg border px-2 text-sm font-medium ${
    selected ? "border-[var(--blue-700)] bg-[var(--blue-100)] text-[var(--blue-900)]" : "border-[var(--blue-100)] bg-white hover:bg-[var(--blue-50)]"
  }`;

  return (
    <div
      ref={root}
      className="min-w-0 sm:relative"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault?.();
          close();
          trigger.current?.focus?.();
        }
      }}
    >
      <label id={`${id}-label`} htmlFor={id} className="mb-1 block text-sm font-medium">{label}</label>
      <button
        ref={trigger}
        id={id}
        type="button"
        disabled={disabled}
        aria-labelledby={`${id}-label ${id}-value`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? `${id}-panel` : undefined}
        onClick={() => { setTyped(""); setOpen((current) => !current); }}
        className="flex min-h-11 w-full items-center justify-between gap-1 rounded-lg border bg-white px-3 text-left text-sm disabled:opacity-65"
      >
        <span id={`${id}-value`} className="truncate">{display ?? String(value)}</span>
        <ChevronDown size={16} aria-hidden="true" className={`shrink-0 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div
          id={`${id}-panel`}
          role="dialog"
          aria-label={`Choose a ${noun}`}
          className={`card absolute left-0 top-full z-30 mt-1 w-full space-y-2 p-3 sm:w-72 ${align === "right" ? "sm:left-auto sm:right-0" : ""}`}
        >
          <form onSubmit={submit} className="flex gap-2">
            <input
              ref={input}
              id={`${id}-search`}
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              enterKeyHint="go"
              autoComplete="off"
              maxLength={3}
              value={typed}
              placeholder={placeholder}
              aria-label={`Type ${noun} number`}
              onChange={(event) => setTyped(event.target.value.replace(/\D/g, "").slice(0, 3))}
              className="min-h-11 min-w-0 flex-1 rounded-lg border border-[var(--blue-700)] bg-white px-3 text-base"
            />
            <button type="submit" className="btn-primary !px-4" disabled={!typed.trim() || !matches.length} aria-label={`Go to typed ${noun}`}>Go</button>
          </form>
          {allLabel && (
            <button
              type="button"
              className={`${optionClass(!value)} w-full`}
              aria-current={!value ? "true" : undefined}
              onClick={() => choose(0)}
            >
              {allLabel}
            </button>
          )}
          {matches.length > 0 ? (
            <ul id={`${id}-list`} ref={list} aria-label={`${label} numbers`} className="relative grid max-h-56 grid-cols-5 gap-2 overflow-y-auto overscroll-contain p-1">
              {matches.map((number) => (
                <li key={number}>
                  <button
                    type="button"
                    className={`${optionClass(number === value)} w-full !px-0`}
                    aria-label={`${label} ${number}`}
                    aria-current={number === value ? "true" : undefined}
                    onClick={() => choose(number)}
                  >
                    {number}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p role="status" className="text-sm text-[var(--muted)]">No {noun} {typed}. Choose a number from 1 to {count}.</p>
          )}
        </div>
      )}
    </div>
  );
}
