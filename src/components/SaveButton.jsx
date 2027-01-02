import React, { useState } from "react";
import { saveButtonLabel } from "../saveNotice.js";

export default function SaveButton({ idle, onSave, className = "btn-primary", disabled = false, type = "button" }) {
  const [phase, setPhase] = useState("idle");

  const run = async () => {
    if (phase === "saving" || disabled) return;
    setPhase("saving");
    try {
      await onSave();
      setPhase("saved");
      window.setTimeout(() => setPhase("idle"), 2000);
    } catch {
      setPhase("idle");
    }
  };

  return (
    <button type={type} className={className} disabled={disabled || phase === "saving"} onClick={type === "button" ? run : undefined}>
      {saveButtonLabel(phase, idle)}
    </button>
  );
}

export function useSavePhase() {
  const [phase, setPhase] = useState("idle");
  const start = () => setPhase("saving");
  const succeed = () => {
    setPhase("saved");
    window.setTimeout(() => setPhase("idle"), 2000);
  };
  const fail = () => {
    setPhase("idle");
  };
  return { phase, start, succeed, fail, label: (idle) => saveButtonLabel(phase, idle) };
}
