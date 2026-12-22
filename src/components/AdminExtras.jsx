import React, { useEffect, useState } from "react";
import { api } from "../apiClient";
import { useAuth } from "../context/AuthContext";

export default function AdminExtras() {
  const { can, isMaster } = useAuth();
  const [sponsors, setSponsors] = useState([]);
  const [members, setMembers] = useState([]);
  const [needs, setNeeds] = useState([]);
  const [home, setHome] = useState({ hymn_post_id: "", prayer_text: "", memory_reference: "", memory_text: "", watchword: "", address: "", service_times: "", directions_url: "" });
  const [about, setAbout] = useState({ sections: [], leaders: [] });
  const [birthdays, setBirthdays] = useState({ drafts: [], verses: [], wishes: [], themes: [] });
  const [sponsorForm, setSponsorForm] = useState({ title: "", kind: "banner", image_url: "", media_url: "", youtube_id: "", link_url: "", duration: "" });
  const [premiumEmail, setPremiumEmail] = useState("");
  const [aboutBody, setAboutBody] = useState({});
  const [leader, setLeader] = useState({ leader_name: "", leader_role: "", leader_photo: "" });

  const load = async () => {
    if (can("sponsors")) {
      const sponsorData = await api("/api/admin/sponsors");
      setSponsors(sponsorData.sponsors);
    }
    if (can("suspend")) {
      const memberData = await api("/api/admin/members");
      setMembers(memberData.members);
    }
    if (can("needs")) {
      const needData = await api("/api/needs");
      setNeeds(needData.needs);
    }
    if (can("home_content")) {
      const homeData = await api("/api/home");
      setHome((current) => ({ ...current, ...homeData.content, hymn_post_id: homeData.hymn?.id || "" }));
    }
    if (can("about")) {
      const aboutData = await api("/api/about");
      setAbout(aboutData);
    }
    if (can("birthdays")) {
      const birthdayData = await api("/api/admin/birthdays");
      setBirthdays(birthdayData);
    }
  };

  useEffect(() => {
    load().catch(() => {});
  }, []);

  const run = async (fn) => {
    try {
      await fn();
      await load();
    } catch (error) {
      alert(error.message);
    }
  };

  return (
    <div className="space-y-4">
      {can("sponsors") && (
      <section className="card space-y-2 p-4">
        <h2 className="font-medium">Sponsors</h2>
        <input value={sponsorForm.title} onChange={(e) => setSponsorForm({ ...sponsorForm, title: e.target.value })} placeholder="Title" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
        <select value={sponsorForm.kind} onChange={(e) => setSponsorForm({ ...sponsorForm, kind: e.target.value })} className="min-h-11 w-full rounded-xl border px-3 text-sm">
          <option value="banner">Banner</option>
          <option value="video">Video</option>
        </select>
        <input value={sponsorForm.image_url} onChange={(e) => setSponsorForm({ ...sponsorForm, image_url: e.target.value })} placeholder="Image URL" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
        <input value={sponsorForm.media_url} onChange={(e) => setSponsorForm({ ...sponsorForm, media_url: e.target.value })} placeholder="Video URL" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
        <input value={sponsorForm.link_url} onChange={(e) => setSponsorForm({ ...sponsorForm, link_url: e.target.value })} placeholder="Learn more link" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
        <input value={sponsorForm.duration} onChange={(e) => setSponsorForm({ ...sponsorForm, duration: e.target.value })} placeholder="Video seconds" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
        <button type="button" className="btn-primary" onClick={() => run(() => api("/api/admin/sponsors", { method: "POST", body: sponsorForm }))}>Save sponsor</button>
        {sponsors.map((sponsor) => (
          <div key={sponsor.id} className="border-t border-[var(--blue-100)] pt-2 text-sm">
            <p>{sponsor.title} · {sponsor.kind} · {sponsor.impressions} views · {sponsor.clicks} clicks</p>
            <div className="mt-1 flex gap-2">
              <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/sponsors", { method: "POST", body: { ...sponsor, active: !sponsor.active } }))}>{sponsor.active ? "Pause" : "Resume"}</button>
              <button type="button" className="text-[var(--danger)]" onClick={() => run(() => api(`/api/admin/sponsors/${sponsor.id}`, { method: "DELETE" }))}>Delete</button>
            </div>
          </div>
        ))}
      </section>
      )}

      {isMaster && (
      <section className="card space-y-2 p-4">
        <h2 className="font-medium">Premium</h2>
        <input value={premiumEmail} onChange={(e) => setPremiumEmail(e.target.value)} placeholder="Member email" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
        <div className="flex gap-2">
          <button type="button" className="btn-primary" onClick={() => run(() => api("/api/admin/premium", { method: "POST", body: { email: premiumEmail } }))}>Grant</button>
          <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/premium", { method: "POST", body: { email: premiumEmail, revoke: true } }))}>Revoke</button>
        </div>
      </section>
      )}

      {can("needs") && (
      <section className="card space-y-2 p-4">
        <h2 className="font-medium">Needs fund</h2>
        {needs.map((need) => (
          <div key={need.id} className="border-t border-[var(--blue-100)] pt-2 text-sm">
            <p>{need.title} · {need.percent}%</p>
            <button type="button" className="btn-secondary mt-1" onClick={() => {
              const raised = window.prompt("Raised amount", String(need.raised || 0));
              if (raised != null) run(() => api("/api/admin/needs", { method: "POST", body: { id: need.id, raised_amount: Number(raised) } }));
            }}>Edit raised amount</button>
            <button type="button" className="btn-secondary mt-1" onClick={() => run(() => api("/api/admin/needs", { method: "POST", body: { id: need.id, pin: true } }))}>Pin as Hosting and Media Fund</button>
          </div>
        ))}
      </section>
      )}

      {can("home_content") && (
      <section className="card space-y-2 p-4">
        <h2 className="font-medium">Home content</h2>
        {["hymn_post_id", "prayer_text", "memory_reference", "memory_text", "watchword", "address", "service_times", "directions_url"].map((key) => (
          <input key={key} value={home[key] || ""} onChange={(e) => setHome({ ...home, [key]: e.target.value })} placeholder={key.replaceAll("_", " ")} className="min-h-11 w-full rounded-xl border px-3 text-sm" />
        ))}
        <button type="button" className="btn-primary" onClick={() => run(() => api("/api/admin/home", { method: "POST", body: home }))}>Save home content</button>
      </section>
      )}

      {can("about") && (
      <section className="card space-y-2 p-4">
        <h2 className="font-medium">About Us</h2>
        {about.sections.map((section) => (
          <label key={section.id} className="block text-sm">
            {section.title}
            <textarea value={aboutBody[section.id] ?? section.body ?? ""} onChange={(e) => setAboutBody({ ...aboutBody, [section.id]: e.target.value })} className="mt-1 w-full rounded-xl border p-2" />
            <button type="button" className="btn-secondary mt-1" onClick={() => run(() => api("/api/admin/about", { method: "POST", body: { section_id: section.id, body: aboutBody[section.id] ?? section.body ?? "" } }))}>Save section</button>
          </label>
        ))}
        <input value={leader.leader_name} onChange={(e) => setLeader({ ...leader, leader_name: e.target.value })} placeholder="Leader name" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
        <input value={leader.leader_role} onChange={(e) => setLeader({ ...leader, leader_role: e.target.value })} placeholder="Role" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
        <input value={leader.leader_photo} onChange={(e) => setLeader({ ...leader, leader_photo: e.target.value })} placeholder="Photo URL" className="min-h-11 w-full rounded-xl border px-3 text-sm" />
        <button type="button" className="btn-primary" onClick={() => run(() => api("/api/admin/about", { method: "POST", body: leader }))}>Add leader</button>
      </section>
      )}

      {can("birthdays") && (
      <section className="card space-y-2 p-4">
        <h2 className="font-medium">Birthdays</h2>
        <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/birthdays/drafts", { method: "POST", body: {} }))}>Prepare today's drafts</button>
        {birthdays.drafts.filter((draft) => draft.status !== "published").map((draft) => (
          <div key={draft.id} className="border-t border-[var(--blue-100)] pt-2 text-sm">
            <p className="font-medium">{draft.first_name}</p>
            <p>{draft.wish_text}</p>
            <p className="scripture text-[var(--muted)]">{draft.verse_reference}: {draft.verse_text}</p>
            <button type="button" className="btn-primary mt-2" onClick={() => run(() => api("/api/admin/birthdays/publish", { method: "POST", body: { id: draft.id } }))}>Approve and publish</button>
          </div>
        ))}
        <p className="text-sm font-medium">Verse bank</p>
        {birthdays.verses.map((verse) => (
          <label key={verse.id} className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={Boolean(verse.approved)} onChange={(e) => run(() => api("/api/admin/verses", { method: "POST", body: { id: verse.id, approved: e.target.checked } }))} />
            <span>{verse.reference}: {verse.text}</span>
          </label>
        ))}
        <p className="text-sm font-medium">Wishes</p>
        {birthdays.wishes.map((wish) => (
          <label key={wish.id} className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={Boolean(wish.approved)} onChange={(e) => run(() => api("/api/admin/wishes", { method: "POST", body: { id: wish.id, text: wish.text, approved: e.target.checked } }))} />
            <span>{wish.text}</span>
          </label>
        ))}
        {birthdays.themes.map((theme) => (
          <label key={theme.month} className="block text-sm">
            Month {theme.month}
            <input defaultValue={theme.theme} onBlur={(e) => run(() => api("/api/admin/month-themes", { method: "POST", body: { month: theme.month, theme: e.target.value } }))} className="mt-1 min-h-11 w-full rounded-xl border px-3" />
          </label>
        ))}
      </section>
      )}

      {can("suspend") && (
      <section className="card space-y-2 p-4">
        <h2 className="font-medium">Members</h2>
        {members.filter((member) => !member.deleted).map((member) => (
          <div key={member.id} className="flex items-center justify-between gap-2 border-t border-[var(--blue-100)] pt-2 text-sm">
            <span>{member.display_name}{member.suspended ? " · suspended" : ""}</span>
            <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/suspend", { method: "POST", body: { user_id: member.id, suspend: !member.suspended } }))}>{member.suspended ? "Unsuspend" : "Suspend"}</button>
          </div>
        ))}
      </section>
      )}
    </div>
  );
}
