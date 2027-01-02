import { useEffect, useState } from "react";
import { DEFAULT_CUP_NAME, DEFAULT_TAGLINE, DEFAULT_TOUR } from "../brand.js";
import { useAuth } from "./context/AuthContext";

const fallback = { tagline: DEFAULT_TAGLINE, cup_name: DEFAULT_CUP_NAME, tour: DEFAULT_TOUR };

function fromConfig(data) {
  return {
    tagline: typeof data?.tagline === "string" ? data.tagline : DEFAULT_TAGLINE,
    cup_name: data?.cup_name || DEFAULT_CUP_NAME,
    tour: Array.isArray(data?.tour) && data.tour.length === 3 ? data.tour : DEFAULT_TOUR,
  };
}

export function useBrand() {
  const { config } = useAuth();
  const [brand, setBrand] = useState(() => fromConfig(config));
  useEffect(() => {
    if (config && Object.prototype.hasOwnProperty.call(config, "tagline")) setBrand(fromConfig(config));
  }, [config]);
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      fetch("/api/config").then((response) => response.json()).then((data) => {
        if (!cancelled) setBrand(fromConfig(data));
      }).catch(() => {});
    };
    window.addEventListener("parish-church-information", load);
    return () => {
      cancelled = true;
      window.removeEventListener("parish-church-information", load);
    };
  }, []);
  return brand;
}

export function firstName(name) {
  return String(name || "").trim().split(/\s+/)[0] || "";
}

export function lagosGreeting(name) {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: "Africa/Lagos" }).format(new Date()));
  const hello = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const first = firstName(name);
  return first ? `${hello}, ${first}` : hello;
}
