import { useEffect, useState } from "react";
import { isOffline } from "../offline/state";

export function useOnline() {
  const [online, setOnline] = useState(() => !isOffline());
  useEffect(() => {
    const update = () => setOnline(!isOffline());
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    window.addEventListener("ccc-connectivity", update);
    update();
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      window.removeEventListener("ccc-connectivity", update);
    };
  }, []);
  return online;
}
