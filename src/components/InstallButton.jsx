import React, { useEffect, useState } from "react";
import { canInstall, promptInstall } from "../offline/pwa";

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

export default function InstallButton() {
  if (!useCanInstall()) return null;
  return <button type="button" className="btn-primary w-full min-h-11" onClick={() => promptInstall().catch(() => {})}>Install app</button>;
}
