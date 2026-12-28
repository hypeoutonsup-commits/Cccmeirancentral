import React, { useEffect, useState } from "react";
import { androidAppUrl } from "../../android-link.js";
import { useAuth } from "../context/AuthContext";
import { useInstalled } from "../hooks/useInstalled";
import { promptInstall } from "../offline/pwa";
import { useCanInstall } from "./InstallButton";

const DISMISSED = "ccc-android-card-dismissed";
const INSTALLED = "ccc-android-installed";
const WEEK = 7 * 24 * 60 * 60 * 1000;

function read(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // The card still works for this visit.
  }
}

function dismissedRecently() {
  const age = Date.now() - Number(read(DISMISSED) || 0);
  return age >= 0 && age < WEEK;
}

export function isAndroidBrowser() {
  const agent = navigator.userAgent || "";
  return /Android/i.test(agent) && !/iPhone|iPad|iPod|Windows/i.test(agent);
}

/** Invites Android browser users to install the app. It returns a week after it is dismissed. */
export default function AndroidInstallCard() {
  const { config } = useAuth();
  const installed = useInstalled();
  const canInstall = useCanInstall();
  const [hidden, setHidden] = useState(dismissedRecently);
  const [owned, setOwned] = useState(() => read(INSTALLED) === "1");
  const link = androidAppUrl(config?.android_app_url);

  useEffect(() => {
    if (installed) write(INSTALLED, "1");
  }, [installed]);

  useEffect(() => {
    // Android offers the prompt only while the app is not installed, so it also reveals a removed app.
    if (!canInstall) return;
    write(INSTALLED, null);
    setOwned(false);
  }, [canInstall]);

  useEffect(() => {
    const done = () => {
      write(INSTALLED, "1");
      setOwned(true);
    };
    window.addEventListener("appinstalled", done);
    return () => window.removeEventListener("appinstalled", done);
  }, []);

  if (installed || owned || hidden || !isAndroidBrowser() || (!link && !canInstall)) return null;

  const dismiss = () => {
    write(DISMISSED, String(Date.now()));
    setHidden(true);
  };

  return (
    <section className="mx-auto w-full max-w-[720px] px-4 pt-3" aria-labelledby="android-card-title">
      <div className="card space-y-3 p-4">
        <h2 id="android-card-title" className="font-semibold">Install our app for Android</h2>
        <p className="text-sm">Open the church app from your home screen.</p>
        <div className="flex flex-wrap gap-2">
          {link
            ? <a className="btn-primary" href={link} target="_blank" rel="noopener noreferrer">Install</a>
            : <button type="button" className="btn-primary" onClick={() => promptInstall().catch(() => {})}>Install</button>}
          <button type="button" className="btn-secondary" onClick={dismiss}>Not now</button>
        </div>
      </div>
    </section>
  );
}
