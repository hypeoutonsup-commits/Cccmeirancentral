import React, { useEffect, useRef, useState } from "react";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";
import { useBrand } from "../brandClient";

export default function WelcomeTour() {
  const { user, me, refreshMe } = useAuth();
  const brand = useBrand();
  const [step, setStep] = useState(0);
  const [open, setOpen] = useState(false);
  const heading = useRef(null);
  const dialog = useRef(null);

  useEffect(() => {
    setOpen(Boolean(user && me?.onboarding_completed && !me?.welcome_tour_seen));
  }, [user, me]);

  useEffect(() => {
    if (open) heading.current?.focus();
  }, [open, step]);

  const finish = async () => {
    setOpen(false);
    try {
      await api("/api/welcome-tour", { method: "POST", body: {} });
      await refreshMe();
    } catch {
      // The cards still close. The next visit can offer them again if the save did not land.
    }
  };

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === "Escape") finish();
      if (event.key !== "Tab" || !dialog.current) return;
      const items = [...dialog.current.querySelectorAll("button")];
      if (!items.length) return;
      const first = items[0];
      const lastItem = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && document.activeElement === lastItem) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) return null;

  const cards = brand.tour;
  const last = step >= cards.length - 1;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center">
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="welcome-tour-title" className="card card-raised w-full max-w-md space-y-4 p-5">
        <p className="text-sm text-[var(--muted)]">Welcome {step + 1} of {cards.length}</p>
        <h2 id="welcome-tour-title" ref={heading} tabIndex={-1} className="text-xl font-semibold text-[var(--blue-900)]">A short welcome</h2>
        <p>{cards[step]}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary" onClick={finish}>Skip</button>
          <button type="button" className="btn-primary" onClick={() => (last ? finish() : setStep((value) => value + 1))}>{last ? "Done" : "Next"}</button>
        </div>
      </div>
    </div>
  );
}
