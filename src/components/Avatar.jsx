import React, { useEffect, useState } from "react";
import { initials } from "../apiClient";

export default function Avatar({ name, photo, largePhoto, size = 40, premium = false, birthday = false, label = "" }) {
  const [open, setOpen] = useState(false);
  const ring = premium ? "avatar-premium" : birthday ? "avatar-birthday" : "";
  const picture = largePhoto || photo;

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onPop = () => setOpen(false);
    window.history?.pushState?.({ avatar: true }, "");
    window.addEventListener("keydown", onKey);
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("popstate", onPop);
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    if (window.history?.state?.avatar) window.history.back();
  };

  const image = photo ? (
    <img src={photo} alt="" width={size} height={size} className="rounded-full object-cover" style={{ width: size, height: size }} />
  ) : (
    <div
      className="flex items-center justify-center rounded-full bg-[var(--blue-100)] text-xs font-semibold text-[var(--blue-900)]"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {initials(name)}
    </div>
  );

  return (
    <>
      <button
        type="button"
        className={`inline-flex rounded-full ${ring}`}
        aria-label={label || `View picture of ${name || "member"}`}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOpen(true);
        }}
      >
        {image}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-label="Profile picture">
          {picture ? (
            <img src={picture} alt={label || `Picture of ${name || "member"}`} className="max-h-[80vh] max-w-full rounded-2xl object-contain" />
          ) : (
            <div className="flex h-40 w-40 items-center justify-center rounded-full bg-[var(--blue-100)] text-4xl font-semibold text-[var(--blue-900)]">{initials(name)}</div>
          )}
          <button type="button" className="btn-secondary absolute right-4 top-4" onClick={close}>Close</button>
        </div>
      )}
    </>
  );
}
