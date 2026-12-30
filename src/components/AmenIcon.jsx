import React from "react";

export default function AmenIcon({ size = 18, filled = false }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8.2 11.2c-.8-1.8-.5-3.8.8-5.2.7 1.6.6 3.3-.2 4.8" />
      <path d="M15.8 11.2c.8-1.8.5-3.8-.8-5.2-.7 1.6-.6 3.3.2 4.8" />
      <path d="M7.4 12.2c-.3 2.4.6 4.4 2.3 5.6 1 .7 2.2 1 3.3 1s2.3-.3 3.3-1c1.7-1.2 2.6-3.2 2.3-5.6" />
      <path d="M9.2 10.4c.4 1.6.3 3-.4 4.3" />
      <path d="M14.8 10.4c-.4 1.6-.3 3 .4 4.3" />
      <path d="M12 8.2v8.4" />
    </svg>
  );
}
