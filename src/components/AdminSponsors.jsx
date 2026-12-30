import React, { useState } from "react";
import { api } from "../apiClient";
import { uploadFile } from "../media";

export const SPONSOR_CONFIRMATION = "This sponsor is not in a banned category (alcohol, betting and gambling, adult content, or anything against church teaching)";

const empty = {
  title: "",
  kind: "banner",
  image_url: "",
  media_url: "",
  youtube_id: "",
  link_url: "",
  duration: "",
  start_at: "",
  end_at: "",
  active: true,
  category_confirmed: false,
};

const input = "min-h-11 w-full rounded-xl border bg-white px-3";

function dateInput(value) {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return "";
  return new Date(time + 60 * 60 * 1000).toISOString().slice(0, 10);
}

export default function AdminSponsors({ sponsors, run, setConfirm }) {
  const [form, setForm] = useState(empty);
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  const save = async (event) => {
    event.preventDefault();
    setError("");
    if (!form.category_confirmed) {
      setError("Tick the confirmation that this sponsor is not in a banned category.");
      return;
    }
    let saved = false;
    await run(async () => {
      await api("/api/admin/sponsors", { method: "POST", body: form });
      saved = true;
      window.dispatchEvent(new Event("parish-sponsors"));
    });
    if (saved) setForm(empty);
  };

  const edit = (sponsor) => {
    setError("");
    setForm({
      ...empty,
      id: sponsor.id,
      title: sponsor.title || "",
      kind: sponsor.kind || "banner",
      image_url: sponsor.image_url || "",
      media_url: sponsor.media_url || "",
      youtube_id: sponsor.youtube_id || "",
      link_url: sponsor.link_url || "",
      start_at: dateInput(sponsor.start_at),
      end_at: dateInput(sponsor.end_at),
      active: Boolean(sponsor.active),
      category_confirmed: Boolean(sponsor.category_confirmed),
    });
    window.setTimeout(() => document.getElementById("sponsor-title")?.focus(), 0);
  };

  const upload = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    setUploading(true);
    try {
      set("image_url", await uploadFile(file, "photo"));
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  };

  const actions = (sponsor) => (
    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn-secondary" aria-label={`Edit ${sponsor.title}`} onClick={() => edit(sponsor)}>Edit</button>
      <button
        type="button"
        className="btn-secondary"
        aria-label={`${sponsor.active ? "Pause" : "Resume"} ${sponsor.title}`}
        onClick={() => {
          if (sponsor.active) {
            run(async () => {
              await api(`/api/admin/sponsors/${encodeURIComponent(sponsor.id)}/pause`, { method: "POST", body: {} });
              window.dispatchEvent(new Event("parish-sponsors"));
            });
          } else {
            edit(sponsor);
            setForm((current) => ({ ...current, active: true }));
          }
        }}
      >
        {sponsor.active ? "Pause" : "Resume"}
      </button>
      <button
        type="button"
        className="btn-secondary"
        aria-label={`Delete ${sponsor.title}`}
        onClick={() => setConfirm({
          title: "Delete this sponsor?",
          action: () => run(async () => {
            await api(`/api/admin/sponsors/${encodeURIComponent(sponsor.id)}`, { method: "DELETE" });
            window.dispatchEvent(new Event("parish-sponsors"));
          }),
        })}
      >
        Delete
      </button>
    </div>
  );

  return (
    <div className="space-y-3">
      <form className="card space-y-3 p-4" onSubmit={save}>
        <h2 className="font-medium">{form.id ? "Edit sponsor" : "Add sponsor"}</h2>
        <div className="space-y-1">
          <label htmlFor="sponsor-title" className="block text-sm font-medium">Sponsor name</label>
          <input id="sponsor-title" required maxLength={120} className={input} value={form.title} onChange={(e) => set("title", e.target.value)} />
        </div>
        <div className="space-y-1">
          <label htmlFor="sponsor-kind" className="block text-sm font-medium">Kind</label>
          <select id="sponsor-kind" className={input} value={form.kind} onChange={(e) => set("kind", e.target.value)}>
            <option value="banner">Banner</option>
            <option value="video">Video</option>
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="sponsor-image" className="block text-sm font-medium">Logo link</label>
          <input id="sponsor-image" maxLength={2000} className={input} value={form.image_url} onChange={(e) => set("image_url", e.target.value)} />
          {form.image_url && <img src={form.image_url} alt="Sponsor logo preview" className="mt-2 h-12 w-12 rounded object-contain" />}
        </div>
        <div className="space-y-1">
          <label htmlFor="sponsor-logo-upload" className="block text-sm font-medium">Upload logo (optional)</label>
          <input id="sponsor-logo-upload" type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading} className="block w-full text-sm" onChange={upload} />
          {uploading && <p role="status" className="text-sm">Uploading logo…</p>}
        </div>
        <div className="space-y-1">
          <label htmlFor="sponsor-link" className="block text-sm font-medium">Sponsor link</label>
          <input id="sponsor-link" type="url" maxLength={2000} className={input} value={form.link_url} onChange={(e) => set("link_url", e.target.value)} />
        </div>
        {form.kind === "video" && (
          <>
            <div className="space-y-1">
              <label htmlFor="sponsor-media" className="block text-sm font-medium">Video URL</label>
              <input id="sponsor-media" className={input} value={form.media_url} onChange={(e) => set("media_url", e.target.value)} />
            </div>
            <div className="space-y-1">
              <label htmlFor="sponsor-youtube" className="block text-sm font-medium">YouTube video ID (optional)</label>
              <input id="sponsor-youtube" className={input} value={form.youtube_id} onChange={(e) => set("youtube_id", e.target.value)} />
            </div>
            <div className="space-y-1">
              <label htmlFor="sponsor-duration" className="block text-sm font-medium">Video seconds</label>
              <input id="sponsor-duration" type="number" min="0" max="60" className={input} value={form.duration} onChange={(e) => set("duration", e.target.value)} />
            </div>
          </>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="sponsor-start" className="block text-sm font-medium">Start date</label>
            <input id="sponsor-start" type="date" className={input} value={form.start_at} onChange={(e) => set("start_at", e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="sponsor-end" className="block text-sm font-medium">End date</label>
            <input id="sponsor-end" type="date" className={input} value={form.end_at} onChange={(e) => set("end_at", e.target.value)} />
          </div>
        </div>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={form.active} onChange={(e) => set("active", e.target.checked)} />
          Active
        </label>
        <label className="flex min-h-11 items-start gap-2 py-2 text-sm">
          <input type="checkbox" required className="mt-1 shrink-0" checked={form.category_confirmed} onChange={(e) => set("category_confirmed", e.target.checked)} />
          <span>{SPONSOR_CONFIRMATION}</span>
        </label>
        {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="btn-primary" disabled={!form.category_confirmed || uploading}>Save sponsor</button>
          {form.id && <button type="button" className="btn-secondary" onClick={() => { setForm(empty); setError(""); }}>Cancel</button>}
        </div>
      </form>

      <div className="admin-sponsor-cards space-y-3">
        {sponsors.map((sponsor) => (
          <article key={sponsor.id} className="card space-y-2 p-4">
            <h2 className="font-medium">{sponsor.title}</h2>
            <p className="text-sm">{sponsor.kind}. {sponsor.active ? "Active" : "Inactive"}. {sponsor.impressions} views. {sponsor.clicks} clicks.</p>
            {(sponsor.start_at || sponsor.end_at) && <p className="text-sm">{dateInput(sponsor.start_at) || "No start date"} to {dateInput(sponsor.end_at) || "No end date"}</p>}
            {!sponsor.category_confirmed && <p className="text-sm text-[var(--muted)]">Edit this sponsor to confirm its category.</p>}
            {actions(sponsor)}
          </article>
        ))}
      </div>

      {sponsors.length > 0 && (
        <div className="admin-sponsor-table card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Sponsors</caption>
            <thead>
              <tr>
                <th scope="col">Logo</th>
                <th scope="col">Sponsor name</th>
                <th scope="col">Kind</th>
                <th scope="col">Start date</th>
                <th scope="col">End date</th>
                <th scope="col">Status</th>
                <th scope="col">Views</th>
                <th scope="col">Clicks</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {sponsors.map((sponsor) => (
                <tr key={sponsor.id}>
                  <td>{sponsor.image_url ? <img src={sponsor.image_url} alt="" className="h-10 w-10 object-contain" /> : "—"}</td>
                  <th scope="row">{sponsor.title}</th>
                  <td>{sponsor.kind}</td>
                  <td>{dateInput(sponsor.start_at) || "—"}</td>
                  <td>{dateInput(sponsor.end_at) || "—"}</td>
                  <td>{sponsor.active ? "Active" : "Inactive"}</td>
                  <td>{sponsor.impressions}</td>
                  <td>{sponsor.clicks}</td>
                  <td>{actions(sponsor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
