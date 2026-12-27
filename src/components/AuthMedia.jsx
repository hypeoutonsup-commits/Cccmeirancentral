import React, { useEffect, useState } from "react";
import { auth } from "../firebase/config";
import { offlineHeaders } from "../offline/state";

export function useAuthUrl(src) {
  const direct = src && !src.startsWith("/media/") && !src.startsWith("/api/") ? src : "";
  const [url, setUrl] = useState(direct);

  useEffect(() => {
    if (!src) {
      setUrl("");
      return undefined;
    }
    if (!src.startsWith("/media/") && !src.startsWith("/api/")) {
      setUrl(src);
      return undefined;
    }
    let cancelled = false;
    let objectUrl = "";
    (async () => {
      const headers = {};
      const user = auth.currentUser;
      if (user) {
      headers.authorization = `Bearer ${await user.getIdToken()}`;
      Object.assign(headers, offlineHeaders(user.uid));
    }
      if (src.startsWith("/media/") && (src.endsWith("/view") || src.endsWith("/thumb"))) {
        const ticket = await fetch(`${src.replace(/\/(view|thumb)$/, "/play")}${src.endsWith("/thumb") ? "?field=thumb" : ""}`, { headers });
        if (!ticket.ok) return;
        const data = await ticket.json();
        if (!cancelled) setUrl(data.url || "");
        return;
      }
      const response = await fetch(src, { headers });
      if (!response.ok) return;
      const blob = await response.blob();
      objectUrl = URL.createObjectURL(blob);
      if (!cancelled) setUrl(objectUrl);
    })().catch(() => {});
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src]);

  return url;
}

export default function AuthMedia({ as = "img", src, poster, mediaRef, ...props }) {
  const resolved = useAuthUrl(src);
  const resolvedPoster = useAuthUrl(poster);
  if (!resolved) return null;
  const Tag = as;
  return <Tag ref={mediaRef} src={resolved} poster={resolvedPoster || undefined} {...props} />;
}

export async function openAuthFile(path, fileName) {
  const headers = {};
  const user = auth.currentUser;
  if (user) {
      headers.authorization = `Bearer ${await user.getIdToken()}`;
      Object.assign(headers, offlineHeaders(user.uid));
    }
  const response = await fetch(path, { headers });
  if (!response.ok) throw new Error("Could not open this file");
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName || "parish-file";
  link.click();
  URL.revokeObjectURL(url);
}
