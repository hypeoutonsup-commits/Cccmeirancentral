import React, { useEffect, useState } from "react";
import { isSaveControl, subscribeSaveNotice, watchSaveButton } from "../saveNotice.js";

export default function SaveNotice() {
  const [notice, setNotice] = useState(null);

  useEffect(() => subscribeSaveNotice((detail) => {
    setNotice(detail);
    window.clearTimeout(SaveNotice.timer);
    SaveNotice.timer = window.setTimeout(() => setNotice(null), 2000);
  }), []);

  useEffect(() => {
    const onClick = (event) => {
      const button = event.target.closest?.("button");
      if (!button || !isSaveControl(button.textContent)) return;
      watchSaveButton(button);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  return (
    <>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{notice?.text || ""}</div>
      {notice && (
        <p
          className={`save-toast ${notice.ok ? "save-toast-ok" : "save-toast-error"}`}
          role={notice.ok ? "status" : "alert"}
        >
          {notice.text}
        </p>
      )}
    </>
  );
}
