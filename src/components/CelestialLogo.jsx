import React from "react";

export default function CelestialLogo({ small = false, full = false }) {
  return (
    <img
      src={small ? "/celestial-church-logo-200.png" : "/celestial-church-logo.png"}
      alt="Celestial Church of Christ logo: a rainbow arch with an eye, a crown and a cross"
      width={small ? 200 : 800}
      height={small ? 160 : 640}
      className={`celestial-logo ${full ? "celestial-logo-full" : small ? "celestial-logo-small" : "celestial-logo-large"}`}
    />
  );
}
