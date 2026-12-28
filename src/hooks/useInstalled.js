import { useEffect, useState } from "react";
import { isInstalled, onInstalledChange } from "../offline/installed";

export function useInstalled() {
  const [installed, setInstalled] = useState(() => isInstalled());
  useEffect(() => onInstalledChange(() => setInstalled(isInstalled())), []);
  return installed;
}
