import React from "react";
import { initials } from "../apiClient";

export default function Avatar({ name, photo, size = 40, premium = false, birthday = false }) {
  const ring = birthday ? "avatar-birthday" : premium ? "avatar-premium" : "";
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
  return <span className={`inline-flex rounded-full ${ring}`}>{image}</span>;
}
