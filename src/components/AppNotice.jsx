import React, { useEffect, useState } from "react";
import { setConfirmListener, setNoticeListener } from "../appNotice.js";

export default function AppNotice() {
  const [message, setMessage] = useState("");
  const [confirm, setConfirm] = useState(null);

  useEffect(() => {
    setNoticeListener((text) => setMessage(text));
    setConfirmListener((text, resolve) => setConfirm({ text, resolve }));
    return () => {
      setNoticeListener(null);
      setConfirmListener(null);
    };
  }, []);

  const finish = (ok) => {
    confirm?.resolve(ok);
    setConfirm(null);
  };

  return (
    <>
      {message && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div role="alertdialog" aria-modal="true" aria-labelledby="app-notice-title" className="card w-full max-w-md p-4">
            <h2 id="app-notice-title" className="text-lg font-semibold">Notice</h2>
            <p className="mt-2 text-sm">{message}</p>
            <button type="button" className="btn-primary mt-4" onClick={() => setMessage("")}>Close</button>
          </div>
        </div>
      )}
      {confirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div role="alertdialog" aria-modal="true" aria-labelledby="app-confirm-title" className="card w-full max-w-md p-4">
            <h2 id="app-confirm-title" className="text-lg font-semibold">Please confirm</h2>
            <p className="mt-2 text-sm">{confirm.text}</p>
            <div className="mt-4 flex gap-2">
              <button type="button" className="btn-secondary" onClick={() => finish(false)}>Cancel</button>
              <button type="button" className="btn-primary" onClick={() => finish(true)}>Continue</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
