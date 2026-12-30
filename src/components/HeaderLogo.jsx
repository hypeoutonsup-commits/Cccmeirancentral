import React from "react";
import { useLocation } from "react-router-dom";
import CelestialLogo from "./CelestialLogo";

export default function HeaderLogo() {
  const { pathname } = useLocation();
  const home = pathname === "/";
  return (
    <div className={`wordmark header-logo${home ? " header-logo-home" : ""}`}>
      <CelestialLogo small={!home} full={home} />
    </div>
  );
}
