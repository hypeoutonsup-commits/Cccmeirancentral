import React, { useState } from "react";
import { apiImport, apiImportFile } from "../apiClient";

export default function AdminCrossReferences() {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [needUpload, setNeedUpload] = useState(false);
  const [busy, setBusy] = useState(false);

  const run = async (work) => {
    setBusy(true);
    setError("");
    setMessage("Importing…");
    try {
      const result = await work((event) => {
        if (event.stage === "downloading") setMessage("Downloading cross references…");
        if (event.stage === "reading") setMessage("Reading the file…");
        if (event.checked != null) setMessage(`Checked ${event.checked} rows…`);
      });
      setNeedUpload(false);
      setMessage(`Imported ${result.count} cross references.`);
    } catch (err) {
      setMessage("");
      setError(err.message);
      if (/upload/i.test(err.message)) setNeedUpload(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card space-y-3 p-4" aria-labelledby="cross-ref-import">
      <h2 id="cross-ref-import" className="font-semibold">Import cross references</h2>
      <p className="text-sm text-[var(--muted)]">Downloads the free OpenBible.info cross-reference data, keeps the best 8 links for each verse, and can be run again safely.</p>
      <button type="button" className="btn-primary" disabled={busy} onClick={() => run((onProgress) => apiImport("/api/admin/cross-references/import", "", onProgress))}>
        Import cross references
      </button>
      {needUpload && (
        <label className="block text-sm">
          Upload the extracted data file
          <input
            className="mt-1 block"
            type="file"
            accept=".txt,.zip,text/plain"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) run((onProgress) => apiImportFile("/api/admin/cross-references/import", file, onProgress));
            }}
          />
        </label>
      )}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
    </section>
  );
}
