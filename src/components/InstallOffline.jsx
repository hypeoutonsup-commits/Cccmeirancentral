import React, { useEffect, useState } from "react";
import { canInstall, promptInstall } from "../offline/pwa";
import { INSTALL_MESSAGE } from "../offline/installed";

export function useCanInstall() {
  const [available, setAvailable] = useState(() => canInstall());
  useEffect(() => {
    const update = () => setAvailable(canInstall());
    window.addEventListener("ccc-pwa", update);
    update();
    return () => window.removeEventListener("ccc-pwa", update);
  }, []);
  return available;
}

export function InstallButton() {
  if (!useCanInstall()) return null;
  return <button type="button" className="btn-primary w-full min-h-11" onClick={() => promptInstall().catch(() => {})}>Install app</button>;
}

export function InstallHint() {
  return useCanInstall() ? null : (
    <p className="text-sm text-[var(--muted)]">
      If CCC is already on your home screen, open it from there. If not, open your browser menu and choose Install app or Add to Home screen.
    </p>
  );
}

/** Shown at the top of every page when a normal browser tab loses its connection. */
export function InstallBanner() {
  return (
    <div className="mt-3 space-y-3 rounded-xl bg-[var(--blue-50)] p-3 text-[var(--blue-900)]">
      <p role="status" className="text-sm font-medium">You are offline. {INSTALL_MESSAGE}.</p>
      <InstallButton />
      <InstallHint />
    </div>
  );
}

/**
 * Takes the place of features that work only in the installed app. The banner above it carries the
 * install message, unless the page has no banner and `standalone` is set.
 */
export default function InstallOffline({ standalone = false }) {
  return (
    <section className="mx-auto w-full max-w-[720px] px-4 py-6">
      <div className="card space-y-3 p-5">
        <h1 className="text-xl font-semibold text-[var(--blue-900)]">You are offline</h1>
        {standalone ? (
          <>
            <p>{INSTALL_MESSAGE}.</p>
            <InstallButton />
            <InstallHint />
          </>
        ) : <p>This page needs the internet in a browser. In the installed app, it works offline.</p>}
      </div>
    </section>
  );
}
