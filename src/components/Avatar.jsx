import React from "react";
import { initials } from "../apiClient";

export default function Avatar({ name, photo, size = 40, premium = false, birthday = false, label = "" }) {
  const ring = premium ? "avatar-premium" : birthday ? "avatar-birthday" : "";
  const image = photo ? (
    <img src={photo} alt={label} width={size} height={size} className="rounded-full object-cover" style={{ width: size, height: size }} />
  ) : (
    <div
      className="flex items-center justify-center rounded-full bg-[var(--blue-100)] text-xs font-semibold text-[var(--blue-900)]"
      style={{ width: size, height: size }}
      aria-hidden={label ? undefined : "true"}
      aria-label={label || undefined}
      role={label ? "img" : undefined}
    >
      {initials(name)}
    </div>
  );
  return <span className={`inline-flex rounded-full ${ring}`}>{image}</span>;
}
