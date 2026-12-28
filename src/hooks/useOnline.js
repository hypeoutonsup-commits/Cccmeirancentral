import { useEffect, useState } from "react";
import { isOffline } from "../offline/state";

/** Follows only navigator.onLine. Use it to hide Admin tools, never to change what a member sees. */
export function useOnline() {
  const [online, setOnline] = useState(() => !isOffline());
  useEffect(() => {
    const update = () => setOnline(!isOffline());
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    update();
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}
