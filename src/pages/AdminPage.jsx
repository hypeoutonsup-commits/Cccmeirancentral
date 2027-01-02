import React, { useEffect, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import { AuthContext, useAuth } from "../context/AuthContext";
import { api, apiImport, apiImportFile } from "../apiClient";
import AdminAnnouncements from "../components/AdminAnnouncements";
import AdminOfflineGame from "../components/AdminOfflineGame";
import AdminGames from "../components/AdminGames";
import AdminTeams from "../components/AdminTeams";
import AdminJourneys from "../components/AdminJourneys";
import AdminPrivatePrayer from "../components/AdminPrivatePrayer";
import { AdminBackups, AdminChurchInformation, AdminMostLovedSettings } from "../components/AdminDiscovery";
import { AdminInvites, AdminWelcomeGift } from "../components/AdminGifts";
import { uploadFile } from "../media";
import AdminPayments, { AdminPaymentSettings } from "../components/AdminPayments";
import AdminSponsors from "../components/AdminSponsors";
import AdminDailyCommits from "../components/AdminDailyCommits";
import AdminExplanationJob from "../components/AdminExplanationJob";
import AdminExplanations, { ExplanationLimitSettings } from "../components/AdminExplanations";
import AdminDailyReadings from "../components/AdminDailyReadings";
import AdminCrossReferences from "../components/AdminCrossReferences";
import { AdminSponsorshipPage } from "./BecomeSponsorPage";
import { BookOpen, CalendarDays, Gamepad2, Settings, Users, Wallet } from "lucide-react";

const PERMISSIONS = ["events", "announcements", "videos", "hymns", "needs", "contests", "reports", "home_content", "about", "sponsors", "birthdays", "suspend", "prayer", "payments"];

function Field({ id, label, children, error }) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      {children}
      {error && <p id={`${id}-error`} className="text-sm text-[var(--danger)]">{error}</p>}
    </div>
  );
}

function Confirm({ title, onCancel, onConfirm }) {
  const ref = useRef(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4">
      <div role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" className="card w-full max-w-md p-4">
        <h2 id="confirm-title" className="text-lg font-semibold">{title}</h2>
        <div className="mt-4 flex gap-2">
          <button ref={ref} type="button" className="btn-secondary" onClick={onCancel}>Cancel</button>
          <button type="button" className="btn-primary" onClick={onConfirm}>Delete</button>
        </div>
      </div>
    </div>
  );
}

function lagosToIso(value) {
  if (!value) return "";
  return new Date(`${value}:00+01:00`).toISOString();
}

function AdminPanel() {
  const { user, isAdmin, isMaster, can } = useAuth();
  const [open, setOpen] = useState("");
  const [live, setLive] = useState("");
  const [confirm, setConfirm] = useState(null);
  const headingRef = useRef(null);
  const [reported, setReported] = useState([]);
  const [messages, setMessages] = useState([]);
  const [admins, setAdmins] = useState([]);
  const [audit, setAudit] = useState([]);
  const [adminEmail, setAdminEmail] = useState("");
  const [ticks, setTicks] = useState({});
  const [eventForm, setEventForm] = useState({ title: "", body: "", starts_at: "" });
  const [needForm, setNeedForm] = useState({ title: "", description: "", goal: "" });
  const [needs, setNeeds] = useState([]);
  const [sponsors, setSponsors] = useState([]);
  const [home, setHome] = useState({});
  const [birthdays, setBirthdays] = useState({ drafts: [], templates: [] });
  const [editDraft, setEditDraft] = useState({});
  const [templateForm, setTemplateForm] = useState({ text: "", verse_ref: "", verse_text: "" });
  const [contests, setContests] = useState([]);
  const [games, setGames] = useState([]);
  const [contestForm, setContestForm] = useState({ title: "", description: "", starts_at: "", max_participants: "", prize_first: "", prize_second: "", prize_third: "", bible: "", constitution: "", hymns: "", order_of_service: "" });
  const [practiceMix, setPracticeMix] = useState({ bible: 100, ccc_hymns: 0, ccc_constitution: 0, ccc_history: 0 });
  const [groupMix, setGroupMix] = useState({ bible: 70, constitution: 13, hymns: 12, order_of_service: 5 });
  const [allowance, setAllowance] = useState("6");
  const [questionTopic, setQuestionTopic] = useState("");
  const [questionClause, setQuestionClause] = useState("");
  const [orderLessons, setOrderLessons] = useState([]);
  const [orderForm, setOrderForm] = useState({ title: "", body: "", clause_from: "", clause_to: "" });
  const [attachForm, setAttachForm] = useState({ question_id: "", day: "" });
  const [questions, setQuestions] = useState([]);
  const [questionTotals, setQuestionTotals] = useState([]);
  const [questionSearch, setQuestionSearch] = useState("");
  const [questionLesson, setQuestionLesson] = useState("");
  const [editingQuestion, setEditingQuestion] = useState(null);
  const [importText, setImportText] = useState("");
  const [importFile, setImportFile] = useState(null);
  const [importPreview, setImportPreview] = useState(null);
  const [importProgress, setImportProgress] = useState("");
  const [importResult, setImportResult] = useState("");
  const [importTotals, setImportTotals] = useState([]);
  const importFileRef = useRef(null);
  const [flags, setFlags] = useState([]);
  const [hall, setHall] = useState([]);
  const [worldwide, setWorldwide] = useState({ documents: [], facts: { body: "" }, lessons: [] });
  const [docForm, setDocForm] = useState({ title: "", summary: "", source_url: "", sort_order: 0 });
  const [members, setMembers] = useState([]);
  const [premiumEmail, setPremiumEmail] = useState("");
  const [storageCheck, setStorageCheck] = useState(null);
  const [replyDrafts, setReplyDrafts] = useState({});
  const [fieldError, setFieldError] = useState("");

  const say = (text) => setLive(text);

  const run = async (fn, ok = "Saved") => {
    setFieldError("");
    try {
      await fn();
      say(ok);
      await load();
    } catch (error) {
      setFieldError(error.message);
      say(`Could not save: ${error.message}`);
    }
  };

  const load = async () => {
    if (!isAdmin) return;
    if (can("reports")) setReported((await api("/api/admin/reported")).items || []);
    if (can("needs")) setNeeds((await api("/api/needs")).needs || []);
    if (can("sponsors")) setSponsors((await api("/api/admin/sponsors")).sponsors || []);
    if (can("home_content")) {
      const homeData = await api("/api/home");
      setHome({ ...homeData.content, hymn_post_id: homeData.hymn?.id || "" });
    }
    if (can("about")) {
      setWorldwide(await api("/api/admin/worldwide"));
      setOrderLessons((await api("/api/admin/courses/order_of_service")).lessons || []);
    }
    if (can("birthdays")) {
      const birthdayData = await api("/api/admin/birthdays");
      const templates = await api("/api/admin/birthday-templates");
      setBirthdays({ drafts: birthdayData.drafts || [], templates: templates.templates || [] });
    }
    if (can("contests")) {
      const data = await api("/api/admin/contests");
      setContests(data.contests || []);
      setPracticeMix({ bible: 100, ccc_hymns: 0, ccc_constitution: 0, ccc_history: 0, ...(data.practice_mix || {}) });
      setGroupMix(data.group_mix || { bible: 70, constitution: 13, hymns: 12, order_of_service: 5 });
      setAllowance(String(data.contest_allowance_seconds ?? 6));
      setFlags(data.flags || []);
      setHall(data.hall || []);
      const bank = await api("/api/admin/questions");
      setQuestionTotals(bank.totals || []);
      setQuestions([]);
    }
    if (can("suspend")) setMembers((await api("/api/admin/members")).members || []);
    if (isMaster) {
      setMessages((await api("/api/admin/contact")).messages || []);
      setAdmins((await api("/api/admin/admins")).admins || []);
      setAudit((await api("/api/admin/audit")).items || []);
    }
  };

  useEffect(() => { load().catch(() => {}); }, [isAdmin, isMaster]);
  useEffect(() => { if (open) headingRef.current?.focus(); }, [open]);

  if (!user) return <div className="p-8 text-center"><h1>Admin Panel</h1><p>Log in or sign up with your Google account to view this page</p></div>;
  if (!isAdmin) return <div className="p-8 text-center"><h1>Admin Panel</h1><p>Admin access only</p></div>;

  const sections = [
    can("events") && ["events", "Events"],
    can("announcements") && ["announcements", "Announcements"],
    can("videos") && ["videos", "Message"],
    can("hymns") && ["hymns", "Hymns"],
    can("needs") && ["needs", "Needs"],
    can("contests") && ["contests", "Hallelujah Cup (contests)"],
    can("contests") && ["devotion", "Devotion"],
    can("reports") && ["reports", "Reports"],
    (isMaster || can("suspend")) && ["members", "Members"],
    can("home_content") && ["home", "Home content"],
    can("about") && ["worldwide", "Celestial"],
    can("sponsors") && ["sponsors", "Sponsors"],
    can("birthdays") && ["birthdays", "Birthdays"],
    can("prayer") && ["prayer", "Private prayer"],
    can("payments") && ["payments", "Payments and Premium"],
    isAdmin && ["invites", "Invites"],
    can("payments") && ["payment-settings", "Payments settings"],
    (isMaster || can("about") || can("home_content")) && ["church-information", "Church information"],
    isMaster && ["settings", "Settings"],
    isMaster && ["admins", "Admins"],
    isMaster && ["audit", "Audit log"],
  ].filter(Boolean);

  const toggle = (id) => setOpen((current) => (current === id ? "" : id));

  return (
    <div className="admin-panel mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8">
      <div aria-live="polite" className="sr-only">{live}</div>
      {live && <p className="text-sm">{live}</p>}
      {!open && <h1 className="text-2xl font-semibold text-[var(--blue-900)]">Admin Panel</h1>}
      {!open && (
        <div className="space-y-4">
          {[
            ["Content", CalendarDays, ["events", "announcements", "videos", "hymns", "needs"]],
            ["Members", Users, ["reports", "members", "prayer", "birthdays", "invites"]],
            ["Money", Wallet, ["payments", "payment-settings", "sponsors"]],
            ["Game", Gamepad2, ["contests"]],
            ["Devotion", BookOpen, ["devotion", "home"]],
            ["System", Settings, ["worldwide", "church-information", "settings", "admins", "audit"]],
          ].map(([heading, Icon, ids]) => {
            const items = sections.filter(([id]) => ids.includes(id));
            if (!items.length) return null;
            return (
              <section key={heading} className="space-y-2" aria-labelledby={`admin-group-${heading}`}>
                <h2 id={`admin-group-${heading}`} className="flex items-center gap-2 font-semibold text-[var(--blue-900)]">
                  <Icon size={18} aria-hidden="true" />
                  {heading}
                </h2>
                {items.map(([id, label]) => (
                  <button key={id} type="button" className="admin-section-btn card flex items-center gap-3" aria-expanded={open === id} aria-controls={`section-${id}`} onClick={() => toggle(id)}>
                    <Icon size={18} aria-hidden="true" className="text-[var(--blue-700)]" />
                    {label}
                  </button>
                ))}
              </section>
            );
          })}
        </div>
      )}

      {open && (
        <section id={`section-${open}`} className="space-y-3">
          <button type="button" className="btn-secondary" onClick={() => setOpen("")}>Back to Admin Panel</button>
          <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-semibold text-[var(--blue-900)]">{sections.find(([id]) => id === open)?.[1]}</h1>
          {fieldError && <p className="text-sm text-[var(--danger)]">{fieldError}</p>}

          {open === "events" && (
            <form className="card space-y-3 p-4" onSubmit={(event) => { event.preventDefault(); run(() => api("/api/events", { method: "POST", body: eventForm })); }}>
              <Field id="event-title" label="Event title"><input id="event-title" className="min-h-11 w-full rounded-xl border px-3" value={eventForm.title} onChange={(e) => setEventForm({ ...eventForm, title: e.target.value })} /></Field>
              <Field id="event-body" label="Details"><textarea id="event-body" className="w-full rounded-xl border p-3" value={eventForm.body} onChange={(e) => setEventForm({ ...eventForm, body: e.target.value })} /></Field>
              <Field id="event-date" label="Date"><input id="event-date" className="min-h-11 w-full rounded-xl border px-3" value={eventForm.starts_at} onChange={(e) => setEventForm({ ...eventForm, starts_at: e.target.value })} /></Field>
              <button type="submit" className="btn-primary">Save event</button>
            </form>
          )}

          {open === "payments" && can("payments") && <><AdminWelcomeGift /><AdminPayments /></>}
          {open === "invites" && isAdmin && <AdminInvites />}
          {open === "payment-settings" && can("payments") && <AdminPaymentSettings />}
          {open === "church-information" && <><AdminChurchInformation />{isMaster && <AdminCrossReferences />}{isMaster && <AdminBackups />}<AdminExplanations /><AdminExplanationJob /><AdminDailyReadings /><AdminSponsorshipPage /></>}
          {open === "settings" && isMaster && <><AdminMostLovedSettings /><div className="card p-4"><ExplanationLimitSettings /></div></>}
          {open === "announcements" && <AdminAnnouncements isMaster={isMaster} />}
          {open === "prayer" && <AdminPrivatePrayer say={say} />}
          {open === "videos" && <p className="card p-4">Add a Message from the Community Message tab.</p>}
          {open === "hymns" && <p className="card p-4">Add hymns from the Community Hymns tab.</p>}

          {open === "needs" && (
            <div className="space-y-3">
              <form className="card space-y-3 p-4" onSubmit={(event) => { event.preventDefault(); run(() => api("/api/needs", { method: "POST", body: needForm })); }}>
                <Field id="need-title" label="Need title"><input id="need-title" className="min-h-11 w-full rounded-xl border px-3" value={needForm.title} onChange={(e) => setNeedForm({ ...needForm, title: e.target.value })} /></Field>
                <Field id="need-description" label="Description"><textarea id="need-description" className="w-full rounded-xl border p-3" value={needForm.description} onChange={(e) => setNeedForm({ ...needForm, description: e.target.value })} /></Field>
                <Field id="need-goal" label="Goal amount"><input id="need-goal" className="min-h-11 w-full rounded-xl border px-3" value={needForm.goal} onChange={(e) => setNeedForm({ ...needForm, goal: e.target.value })} /></Field>
                <button type="submit" className="btn-primary">Save need</button>
              </form>
              {needs.map((need) => (
                <article key={need.id} className="card space-y-2 p-4">
                  <h2 className="font-medium">{need.title}</h2>
                  <p className="text-sm">{need.percent}% raised</p>
                  <Field id={`raised-${need.id}`} label="Raised amount">
                    <input id={`raised-${need.id}`} className="min-h-11 w-full rounded-xl border px-3" defaultValue={need.raised || 0} onBlur={(e) => run(() => api("/api/admin/needs", { method: "POST", body: { id: need.id, raised_amount: Number(e.target.value) } }))} />
                  </Field>
                  <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/needs", { method: "POST", body: { id: need.id, pin: true } }))}>Pin as Hosting and Media Fund</button>
                </article>
              ))}
            </div>
          )}

          {open === "members" && isMaster && (
            <section className="card space-y-1 p-4" aria-labelledby="cup-organisers-heading">
              <h2 id="cup-organisers-heading" className="font-semibold">Cup organisers</h2>
              {members.filter((member) => member.cup_organiser && !member.deleted).length === 0 && <p className="text-sm text-[var(--muted)]">No cup organisers yet.</p>}
              {members.filter((member) => member.cup_organiser && !member.deleted).map((member) => (
                <p key={`list-${member.id}`} className="text-sm">{member.display_name}</p>
              ))}
            </section>
          )}
          {open === "members" && members.filter((member) => !member.deleted).map((member) => (
            <article key={member.id} className="card flex flex-wrap items-center justify-between gap-2 p-4">
              <p>{member.display_name}{member.suspended ? " · suspended" : ""}{member.cup_organiser ? " · Cup organiser" : ""}</p>
              <span className="flex flex-wrap gap-2">
                {isMaster && (
                  <button type="button" className="btn-secondary" aria-pressed={Boolean(member.cup_organiser)} onClick={() => run(() => api("/api/admin/cup-organisers", { method: "POST", body: { user_id: member.id, enabled: !member.cup_organiser } }))}>
                    {member.cup_organiser ? "Remove Cup organiser" : "Make Cup organiser"}
                  </button>
                )}
                <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/suspend", { method: "POST", body: { user_id: member.id, suspend: !member.suspended } }))}>{member.suspended ? "Unsuspend" : "Suspend"}</button>
              </span>
            </article>
          ))}
          {open === "members" && members.some((member) => member.deleted) && (
            <section className="space-y-2" aria-labelledby="deleted-members-heading">
              <h2 id="deleted-members-heading" className="font-semibold">Deleted members</h2>
              {members.filter((member) => member.deleted).map((member) => (
                <article key={member.id} className="card flex items-center justify-between gap-2 p-4">
                  <p>{member.display_name} · deleted {member.deleted_at ? new Date(member.deleted_at).toLocaleString() : ""}</p>
                  {isMaster && <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/members/restore", { method: "POST", body: { user_id: member.id } }))}>Restore now</button>}
                </article>
              ))}
            </section>
          )}

          {open === "reports" && reported.map((item) => (
            <article key={`${item.target_type}-${item.target_id}`} className="card space-y-2 p-4">
              <h2 className="font-medium">Reported item</h2>
              <p className="text-sm">{item.body || item.target_id}</p>
              <p className="text-sm">{item.report_count} reports. Status: {item.status}</p>
              <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/restore", { method: "POST", body: { target_type: item.target_type, target_id: item.target_id } }))}>Restore</button>
              {isMaster && <button type="button" className="btn-secondary" onClick={() => setConfirm({ title: "Delete this reported item?", action: () => run(() => api("/api/admin/delete", { method: "POST", body: { target_type: item.target_type, target_id: item.target_id } })) })}>Delete</button>}
            </article>
          ))}

          {open === "home" && (
            <form className="card space-y-3 p-4" onSubmit={(event) => { event.preventDefault(); run(() => api("/api/admin/home", { method: "POST", body: home })); }}>
              {["hymn_post_id", "prayer_text", "memory_reference", "memory_text", "watchword", "address", "service_times", "directions_url"].map((key) => (
                <Field key={key} id={key} label={key.replaceAll("_", " ")}>
                  <input id={key} className="min-h-11 w-full rounded-xl border px-3" value={home[key] || ""} onChange={(e) => setHome({ ...home, [key]: e.target.value })} />
                </Field>
              ))}
              <button type="submit" className="btn-primary">Save home content</button>
            </form>
          )}

          {open === "worldwide" && (
            <div className="space-y-3">
              <form className="card space-y-3 p-4" onSubmit={(event) => { event.preventDefault(); run(() => api("/api/admin/worldwide/document", { method: "POST", body: docForm })); }}>
                <h2 className="font-medium">Add a document card</h2>
                <Field id="doc-title" label="Title"><input id="doc-title" className="min-h-11 w-full rounded-xl border px-3" value={docForm.title} onChange={(e) => setDocForm({ ...docForm, title: e.target.value })} /></Field>
                <Field id="doc-summary" label="Summary"><textarea id="doc-summary" className="w-full rounded-xl border p-3" value={docForm.summary} onChange={(e) => setDocForm({ ...docForm, summary: e.target.value })} /></Field>
                <Field id="doc-source" label="Original page"><input id="doc-source" className="min-h-11 w-full rounded-xl border px-3" value={docForm.source_url} onChange={(e) => setDocForm({ ...docForm, source_url: e.target.value })} /></Field>
                <Field id="doc-order" label="Order"><input id="doc-order" className="min-h-11 w-full rounded-xl border px-3" value={docForm.sort_order} onChange={(e) => setDocForm({ ...docForm, sort_order: e.target.value })} /></Field>
                <button type="submit" className="btn-primary">Save document</button>
              </form>
              {worldwide.documents.map((doc) => (
                <article key={doc.id} className="card space-y-2 p-4">
                  <h2 className="font-medium">{doc.title}</h2>
                  <p className="text-sm">{doc.summary}</p>
                  <p className="text-sm">{doc.hidden ? "Hidden" : "Visible"} · order {doc.sort_order}</p>
                  <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/worldwide/document", { method: "POST", body: { ...doc, hidden: !doc.hidden } }))}>{doc.hidden ? "Show" : "Hide"}</button>
                  <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/worldwide/document", { method: "POST", body: { ...doc, sort_order: Number(doc.sort_order) - 1 } }))}>Move up</button>
                  <label className="btn-secondary inline-flex cursor-pointer">
                    Replace file
                    <input
                      type="file"
                      accept=".pdf,application/pdf"
                      className="hidden"
                      onChange={async (event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (!file) return;
                        await run(async () => {
                          const fileUrl = await uploadFile(file, "document");
                          await api("/api/admin/worldwide/document-file", { method: "POST", body: { id: doc.id, file_url: fileUrl, filename: file.name, content_type: "application/pdf" } });
                        }, "File replaced");
                      }}
                    />
                  </label>
                </article>
              ))}
              <form className="card space-y-3 p-4" onSubmit={(event) => { event.preventDefault(); run(() => api("/api/admin/worldwide/about", { method: "POST", body: { body: worldwide.about?.body || "" } })); }}>
                <Field id="celestial-about" label="Celestial About Us">
                  <textarea id="celestial-about" aria-describedby="celestial-about-help" className="min-h-40 w-full rounded-xl border p-3" value={worldwide.about?.body || ""} onChange={(e) => setWorldwide({ ...worldwide, about: { ...worldwide.about, body: e.target.value } })} />
                </Field>
                <p id="celestial-about-help" className="text-sm text-[var(--muted)]">Start a line with ## to make it a heading. The courtesy notice always appears at the top of the page.</p>
                <button type="submit" className="btn-primary">Save About Us</button>
              </form>
              {(worldwide.about_sections || []).map((section) => (
                <form key={section.slug} className="card space-y-3 p-4" onSubmit={(event) => {
                  event.preventDefault();
                  run(() => api(`/api/admin/worldwide/about/${encodeURIComponent(section.slug)}`, { method: "POST", body: { body: section.body } }));
                }}>
                  <Field id={`celestial-section-${section.slug}`} label={`Celestial ${section.title}`}>
                    <textarea
                      id={`celestial-section-${section.slug}`}
                      aria-describedby={`celestial-section-${section.slug}-help`}
                      className="min-h-40 w-full rounded-xl border p-3"
                      value={section.body}
                      onChange={(e) => {
                        const body = e.target.value;
                        setWorldwide((current) => ({
                          ...current,
                          about_sections: current.about_sections.map((item) => item.slug === section.slug ? { ...item, body } : item),
                        }));
                      }}
                    />
                  </Field>
                  <p id={`celestial-section-${section.slug}-help`} className="text-sm text-[var(--muted)]">
                    Start a line with ## to make it a heading. Start a line with - or a number followed by a period to make a list item. Separate table columns with |. The courtesy notice always appears at the top of the page.
                  </p>
                  <button type="submit" className="btn-primary">Save {section.title}</button>
                </form>
              ))}
              <form className="card space-y-3 p-4" onSubmit={(event) => { event.preventDefault(); run(() => api("/api/admin/worldwide/facts", { method: "POST", body: { body: worldwide.facts?.body || "" } })); }}>
                <Field id="facts-body" label="Facts You Should Know">
                  <textarea id="facts-body" className="min-h-40 w-full rounded-xl border p-3" value={worldwide.facts?.body || ""} onChange={(e) => setWorldwide({ ...worldwide, facts: { ...worldwide.facts, body: e.target.value } })} />
                </Field>
                <button type="submit" className="btn-primary">Save facts</button>
              </form>
              {worldwide.lessons.map((lesson) => (
                <form key={lesson.day} className="card space-y-2 p-4" onSubmit={(event) => { event.preventDefault(); run(() => api("/api/admin/worldwide/lesson", { method: "POST", body: { day: lesson.day, key_points: lesson.key_points } })); }}>
                  <Field id={`lesson-${lesson.day}`} label={`Day ${lesson.day} key points`}>
                    <textarea id={`lesson-${lesson.day}`} className="w-full rounded-xl border p-3" value={lesson.key_points || ""} onChange={(e) => setWorldwide({ ...worldwide, lessons: worldwide.lessons.map((item) => item.day === lesson.day ? { ...item, key_points: e.target.value } : item) })} />
                  </Field>
                  <button type="submit" className="btn-primary">Save key points</button>
                </form>
              ))}
              <h2 className="font-medium">Order of Service lessons</h2>
              <form className="card space-y-2 p-4" onSubmit={(event) => {
                event.preventDefault();
                run(() => api("/api/admin/courses/order_of_service/lesson", { method: "POST", body: orderForm }), "Saved").then(() => api("/api/admin/courses/order_of_service").then((data) => setOrderLessons(data.lessons || [])));
              }}>
                <Field id="order-title" label="Title"><input id="order-title" className="min-h-11 w-full rounded-xl border px-3" value={orderForm.title} onChange={(e) => setOrderForm({ ...orderForm, title: e.target.value })} /></Field>
                <Field id="order-body" label="Text"><textarea id="order-body" className="min-h-28 w-full rounded-xl border p-3" value={orderForm.body} onChange={(e) => setOrderForm({ ...orderForm, body: e.target.value })} /></Field>
                <Field id="order-from" label="First section number, optional"><input id="order-from" className="min-h-11 w-full rounded-xl border px-3" value={orderForm.clause_from} onChange={(e) => setOrderForm({ ...orderForm, clause_from: e.target.value })} inputMode="numeric" /></Field>
                <Field id="order-to" label="Last section number, optional"><input id="order-to" className="min-h-11 w-full rounded-xl border px-3" value={orderForm.clause_to} onChange={(e) => setOrderForm({ ...orderForm, clause_to: e.target.value })} inputMode="numeric" /></Field>
                <button type="submit" className="btn-primary">Add lesson</button>
              </form>
              {orderLessons.map((lesson, index) => (
                <article key={lesson.day} className="card space-y-2 p-4">
                  <p className="font-medium">Day {lesson.day}: {lesson.title}</p>
                  <button type="button" className="btn-secondary" disabled={index === 0} onClick={() => {
                    const order = orderLessons.map((item) => item.day);
                    [order[index - 1], order[index]] = [order[index], order[index - 1]];
                    run(() => api("/api/admin/courses/order_of_service/reorder", { method: "POST", body: { order } })).then(() => api("/api/admin/courses/order_of_service").then((data) => setOrderLessons(data.lessons || [])));
                  }}>Move up</button>
                  <button type="button" className="btn-secondary" onClick={() => setOrderForm({ day: lesson.day, title: lesson.title, body: lesson.body, clause_from: lesson.clause_from || "", clause_to: lesson.clause_to || "" })}>Edit</button>
                </article>
              ))}
              <form className="card space-y-2 p-4" onSubmit={(event) => {
                event.preventDefault();
                run(() => api("/api/admin/courses/order_of_service/attach", { method: "POST", body: attachForm }), "Question attached");
              }}>
                <Field id="attach-question" label="Question id"><input id="attach-question" className="min-h-11 w-full rounded-xl border px-3" value={attachForm.question_id} onChange={(e) => setAttachForm({ ...attachForm, question_id: e.target.value })} /></Field>
                <Field id="attach-day" label="Lesson day"><input id="attach-day" className="min-h-11 w-full rounded-xl border px-3" value={attachForm.day} onChange={(e) => setAttachForm({ ...attachForm, day: e.target.value })} inputMode="numeric" /></Field>
                <button type="submit" className="btn-primary">Attach question</button>
              </form>
            </div>
          )}

          {open === "sponsors" && <AdminSponsors sponsors={sponsors} run={run} setConfirm={setConfirm} />}

          {open === "birthdays" && (
            <div className="space-y-3">
              <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/birthdays/drafts", { method: "POST", body: {} }))}>Prepare today's drafts</button>
              {birthdays.drafts.filter((draft) => draft.status === "draft").map((draft) => (
                <article key={draft.id} className="card space-y-2 p-4">
                  <h2 className="font-medium">{draft.first_name}</h2>
                  <p className="text-sm">Birthday greeting</p>
                  <p>{draft.wish_text}</p>
                  <p className="scripture">{draft.verse_reference}: {draft.verse_text}</p>
                  <Field id={`draft-${draft.id}`} label="Edit greeting">
                    <textarea id={`draft-${draft.id}`} className="w-full rounded-xl border p-3" value={editDraft[draft.id] ?? draft.wish_text} onChange={(e) => setEditDraft({ ...editDraft, [draft.id]: e.target.value })} />
                  </Field>
                  <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/birthdays/edit", { method: "POST", body: { id: draft.id, text: editDraft[draft.id] ?? draft.wish_text } }))}>Save</button>
                  <button type="button" className="btn-primary" onClick={() => run(() => api("/api/admin/birthdays/publish", { method: "POST", body: { id: draft.id, text: editDraft[draft.id] ?? draft.wish_text } }))}>Approve</button>
                  <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/birthdays/reject", { method: "POST", body: { id: draft.id } }))}>Reject</button>
                </article>
              ))}
              <h2 className="font-medium">Birthday templates</h2>
              <form className="card space-y-3 p-4" onSubmit={(event) => { event.preventDefault(); run(() => api("/api/admin/birthday-templates", { method: "POST", body: templateForm })); }}>
                <Field id="template-text" label="Template text with {name}"><textarea id="template-text" className="w-full rounded-xl border p-3" value={templateForm.text} onChange={(e) => setTemplateForm({ ...templateForm, text: e.target.value })} /></Field>
                <Field id="template-ref" label="Verse reference"><input id="template-ref" className="min-h-11 w-full rounded-xl border px-3" value={templateForm.verse_ref} onChange={(e) => setTemplateForm({ ...templateForm, verse_ref: e.target.value })} /></Field>
                <Field id="template-verse" label="Verse text"><textarea id="template-verse" className="w-full rounded-xl border p-3" value={templateForm.verse_text} onChange={(e) => setTemplateForm({ ...templateForm, verse_text: e.target.value })} /></Field>
                <button type="submit" className="btn-primary">Add template</button>
              </form>
              {birthdays.templates.map((template) => (
                <article key={template.id} className="card space-y-2 p-4">
                  <p>{template.text}</p>
                  <p className="text-sm">{template.verse_ref}: {template.verse_text}</p>
                  <p className="text-sm">{template.note}{template.active ? "" : " · inactive"}</p>
                  <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/birthday-templates", { method: "POST", body: { ...template, active: !template.active } }))}>{template.active ? "Deactivate" : "Activate"}</button>
                </article>
              ))}
            </div>
          )}

          {open === "devotion" && <AdminJourneys />}

          {open === "contests" && (
            <div className="space-y-3">
              <AdminGames games={games} setGames={setGames} />
              <AdminTeams />
              <form className="card space-y-3 p-4" onSubmit={(event) => {
                event.preventDefault();
                const filled = ["bible", "constitution", "hymns", "order_of_service"].every((key) => String(contestForm[key] ?? "").trim() !== "");
                run(() => api("/api/admin/contests", { method: "POST", body: { ...contestForm, starts_at: lagosToIso(contestForm.starts_at), game_type: contestForm.game_type || "trivia", group_mix: filled && (contestForm.game_type || "trivia") === "trivia" ? { bible: Number(contestForm.bible), constitution: Number(contestForm.constitution), hymns: Number(contestForm.hymns), order_of_service: Number(contestForm.order_of_service) } : undefined } }));
              }}>
                <h2 className="font-medium">Create contest</h2>
                <Field id="contest-game" label="Game type">
                  <select id="contest-game" className="min-h-11 w-full rounded-xl border px-3" value={contestForm.game_type || "trivia"} onChange={(e) => setContestForm({ ...contestForm, game_type: e.target.value })}>
                    <option value="trivia">Trivia</option>
                    {games.filter((game) => game.flags?.contest_eligible).map((game) => (
                      <option key={game.key} value={game.key} disabled={!game.live || !game.server_items}>{game.name}{game.live && game.server_items ? "" : " (not ready)"}</option>
                    ))}
                  </select>
                </Field>
                <Field id="contest-title" label="Title"><input id="contest-title" className="min-h-11 w-full rounded-xl border px-3" value={contestForm.title} onChange={(e) => setContestForm({ ...contestForm, title: e.target.value })} /></Field>
                <Field id="contest-description" label="Description"><textarea id="contest-description" className="w-full rounded-xl border p-3" value={contestForm.description} onChange={(e) => setContestForm({ ...contestForm, description: e.target.value })} /></Field>
                <Field id="contest-start" label="Start date and time, Africa/Lagos"><input id="contest-start" type="datetime-local" className="min-h-11 w-full rounded-xl border px-3" value={contestForm.starts_at} onChange={(e) => setContestForm({ ...contestForm, starts_at: e.target.value })} /></Field>
                <Field id="contest-max" label="Maximum participants, blank for unlimited"><input id="contest-max" className="min-h-11 w-full rounded-xl border px-3" value={contestForm.max_participants} onChange={(e) => setContestForm({ ...contestForm, max_participants: e.target.value })} /></Field>
                <Field id="prize-1" label="Prize for 1st"><input id="prize-1" className="min-h-11 w-full rounded-xl border px-3" value={contestForm.prize_first} onChange={(e) => setContestForm({ ...contestForm, prize_first: e.target.value })} /></Field>
                <Field id="prize-2" label="Prize for 2nd"><input id="prize-2" className="min-h-11 w-full rounded-xl border px-3" value={contestForm.prize_second} onChange={(e) => setContestForm({ ...contestForm, prize_second: e.target.value })} /></Field>
                <Field id="prize-3" label="Prize for 3rd"><input id="prize-3" className="min-h-11 w-full rounded-xl border px-3" value={contestForm.prize_third} onChange={(e) => setContestForm({ ...contestForm, prize_third: e.target.value })} /></Field>
                {(contestForm.game_type || "trivia") === "trivia" && <>
                <p className="text-sm">Leave the override blank to use the Game settings mix.</p>
                {[["bible", "Bible"], ["constitution", "Constitution"], ["hymns", "Hymns"], ["order_of_service", "Order of Service"]].map(([key, label]) => (
                  <Field key={key} id={`mix-${key}`} label={`${label} percent override`}>
                    <input id={`mix-${key}`} className="min-h-11 w-full rounded-xl border px-3" value={contestForm[key] ?? ""} onChange={(e) => setContestForm({ ...contestForm, [key]: e.target.value })} inputMode="numeric" />
                  </Field>
                ))}
                </>}
                <button type="submit" className="btn-primary">Save contest</button>
              </form>
              <form className="card space-y-3 p-4" onSubmit={(event) => { event.preventDefault(); run(() => api("/api/admin/game-mix", { method: "POST", body: { group_mix: { bible: Number(groupMix.bible), constitution: Number(groupMix.constitution), hymns: Number(groupMix.hymns), order_of_service: Number(groupMix.order_of_service) }, contest_allowance_seconds: allowance === "" ? null : Number(allowance) } })); }}>
                <h2 className="font-medium">Settings</h2>
                {[["bible", "Bible percent"], ["constitution", "Constitution percent"], ["hymns", "Hymns percent"], ["order_of_service", "Order of Service percent"]].map(([key, label]) => (
                  <Field key={key} id={`setting-${key}`} label={label}>
                    <input id={`setting-${key}`} className="min-h-11 w-full rounded-xl border px-3" value={groupMix[key]} onChange={(e) => setGroupMix({ ...groupMix, [key]: e.target.value })} inputMode="numeric" />
                  </Field>
                ))}
                <p className="text-sm">The four numbers must add up to 100. Constitution includes Constitution and history questions.</p>
                <Field id="setting-allowance" label="Extra seconds for slow networks">
                  <input id="setting-allowance" className="min-h-11 w-full rounded-xl border px-3" value={allowance} onChange={(e) => setAllowance(e.target.value)} inputMode="numeric" aria-describedby="setting-allowance-help" />
                </Field>
                <p id="setting-allowance-help" className="text-sm">An answer still counts if it reaches the server this many seconds after a question's timer ends. Use a whole number from 0 to 30. The default is 6. Members do not see extra time.</p>
                <button type="submit" className="btn-primary">Save settings</button>
                <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/game-mix", { method: "POST", body: { reset: true } }).then(() => { setGroupMix({ bible: 70, constitution: 13, hymns: 12, order_of_service: 5 }); setAllowance("6"); }), "Reset to default")}>Reset to default</button>
              </form>
              <AdminOfflineGame />
              {contests.map((contest) => (
                <article key={contest.id} className="card space-y-2 p-4">
                  <h2 className="font-medium">{contest.title}</h2>
                  <p className="text-sm">Game: {games.find((game) => game.key === contest.game_type)?.name || (contest.game_type && contest.game_type !== "trivia" ? contest.game_type : "Trivia")}</p>
                  <p className="text-sm">Status: {contest.status}{contest.organiser_id ? " · organiser cup" : ""}{contest.organiser_hold === "suspended" ? " · suspended" : ""}</p>
                  <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/contests/force-end", { method: "POST", body: { id: contest.id } }))}>Force end</button>
                  {isMaster && contest.organiser_id && (
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/organiser-cups/suspend", { method: "POST", body: { id: contest.id } }))}>Suspend cup</button>
                      <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/organiser-cups/close", { method: "POST", body: { id: contest.id } }))}>Close cup</button>
                      <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/organiser-cups/approve-hall", { method: "POST", body: { id: contest.id } }))}>Approve for Hall of Fame</button>
                    </div>
                  )}
                </article>
              ))}
              {hall.map((row) => (
                <article key={`${row.contest_id}-${row.place}`} className="card space-y-2 p-4">
                  <p>{row.place}. {row.name} · {row.prize_text}{row.paid ? " · paid" : ""}</p>
                  <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/contests/paid", { method: "POST", body: { contest_id: row.contest_id, place: row.place } }))}>Mark as paid</button>
                  <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/contests/disqualify", { method: "POST", body: { contest_id: row.contest_id, user_id: row.user_id } }))}>Disqualify</button>
                </article>
              ))}
              <h2 className="font-medium">Question bank</h2>
              <div className="card space-y-2 p-4">
                {questionTotals.length === 0 && <p className="text-sm text-[var(--muted)]">No questions yet.</p>}
                {questionTotals.map((row) => (
                  <p key={row.topic} className="text-sm">{row.topic}: {row.count}</p>
                ))}
              </div>
              <form className="card space-y-3 p-4" onSubmit={(event) => event.preventDefault()}>
                <h2 className="font-medium">Bulk import</h2>
                <input ref={importFileRef} id="import-file" type="file" accept=".xlsx,.csv,.txt" className="sr-only" onChange={(event) => {
                  const file = event.target.files?.[0] || null;
                  setImportFile(file);
                  setImportPreview(null);
                  setImportResult("");
                  setImportTotals([]);
                }} />
                <button type="button" className="btn-secondary" onClick={() => importFileRef.current?.click()}>Choose file</button>
                {importFile && <p className="text-sm" aria-live="polite">{importFile.name}, {importFile.size < 1024 * 1024 ? `${(importFile.size / 1024).toFixed(1)} KB` : `${(importFile.size / (1024 * 1024)).toFixed(2)} MB`}</p>}
                <Field id="import-text" label="Paste questions">
                  <textarea
                    id="import-text"
                    className="min-h-40 w-full rounded-xl border p-3"
                    value={importText}
                    onPaste={(event) => {
                      const pasted = event.clipboardData?.getData("text");
                      if (pasted == null) return;
                      event.preventDefault();
                      const field = event.target;
                      const start = field.selectionStart ?? importText.length;
                      const end = field.selectionEnd ?? importText.length;
                      setImportText(`${importText.slice(0, start)}${pasted}${importText.slice(end)}`);
                      setImportFile(null);
                      setImportPreview(null);
                      setImportResult("");
                    }}
                    onChange={(e) => { setImportText(e.target.value); setImportFile(null); setImportPreview(null); setImportResult(""); }}
                  />
                </Field>
                <p className="text-sm">On a phone, use Choose file for a long list. The keyboard clipboard can stop a paste at 20,000 characters.</p>
                <p className="text-sm" aria-live="polite">{importText.length} characters, {importText.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean).length} questions found</p>
                {importProgress && <p className="text-sm" aria-live="polite">{importProgress}</p>}
                <button type="button" className="btn-secondary" onClick={() => {
                  setImportProgress("Checked 0 of 0");
                  const request = importFile
                    ? apiImportFile("/api/admin/questions/preview", importFile, (event) => {
                      if (event.total) setImportProgress(`Checked ${event.checked} of ${event.total}`);
                    })
                    : apiImport("/api/admin/questions/preview", importText, (event) => {
                      if (event.total) setImportProgress(`Checked ${event.checked} of ${event.total}`);
                    });
                  request.then((data) => {
                    setImportPreview(data);
                    setImportProgress("");
                  }).catch((error) => {
                    setImportProgress("");
                    say(`Could not save: ${error.message}`);
                  });
                }}>Preview</button>
                {importPreview && (
                  <div className="space-y-1">
                    <p>Rows read {importPreview.rows_read ?? importPreview.count}</p>
                    <p>{importPreview.count} questions found</p>
                    <p>{importPreview.created} new, {importPreview.updated} would be updated</p>
                    {Object.entries(importPreview.by_topic || {}).map(([topic, count]) => <p key={topic} className="text-sm">{topic}: {count}</p>)}
                    {Object.entries(importPreview.by_difficulty || {}).map(([difficulty, count]) => <p key={`d-${difficulty}`} className="text-sm">Difficulty {difficulty}: {count}</p>)}
                    <p>{importPreview.summary || `${importPreview.count} questions`}</p>
                    {(importPreview.errors || []).map((error) => <p key={`${error.row || error.line}-${error.error}`} className="text-sm text-[var(--danger)]">Row {error.row || error.line}: {error.error}</p>)}
                  </div>
                )}
                {importResult && <p className="text-sm" aria-live="polite">{importResult}</p>}
                {importTotals.map((row) => <p key={row.topic} className="text-sm">{row.topic}: {row.count}</p>)}
                <button type="button" className="btn-primary" disabled={!importPreview || (importPreview.errors || []).length > 0} onClick={() => run(async () => {
                  setImportProgress("Checked 0 of 0");
                  const onProgress = (event) => {
                    if (event.total) setImportProgress(`Checked ${event.checked} of ${event.total}`);
                  };
                  const data = importFile
                    ? await apiImportFile("/api/admin/questions/import", importFile, onProgress)
                    : await apiImport("/api/admin/questions/import", importText, onProgress);
                  setImportProgress("");
                  setImportResult(data.summary || `${data.created} new, ${data.updated} updated, 0 errors`);
                  setImportTotals(data.totals || []);
                }, "Imported")}>{importPreview && !(importPreview.errors || []).length ? `Import ${importPreview.count} questions` : "Import"}</button>
              </form>
              <form className="card space-y-3 p-4" onSubmit={async (event) => {
                event.preventDefault();
                const phrase = questionSearch.trim();
                const lesson = questionLesson.trim();
                const clause = questionClause.trim();
                const topic = questionTopic.trim();
                if (!phrase && !lesson && !clause && !topic) {
                  setQuestions([]);
                  return;
                }
                try {
                  const bank = await api(`/api/admin/questions?q=${encodeURIComponent(phrase)}${lesson ? `&lesson=${encodeURIComponent(lesson)}` : ""}${clause ? `&clause=${encodeURIComponent(clause)}` : ""}${topic ? `&topic=${encodeURIComponent(topic)}` : ""}`);
                  setQuestions(bank.questions || []);
                  setQuestionTotals(bank.totals || questionTotals);
                } catch (error) {
                  say(`Could not save: ${error.message}`);
                }
              }}>
                <Field id="question-search" label="Search">
                  <input id="question-search" className="min-h-11 w-full rounded-xl border px-3" value={questionSearch} onChange={(e) => setQuestionSearch(e.target.value)} />
                </Field>
                <Field id="question-lesson" label="Lesson number">
                  <input id="question-lesson" className="min-h-11 w-full rounded-xl border px-3" value={questionLesson} onChange={(e) => setQuestionLesson(e.target.value)} inputMode="numeric" />
                </Field>
                <Field id="question-clause" label="Clause number">
                  <input id="question-clause" className="min-h-11 w-full rounded-xl border px-3" value={questionClause} onChange={(e) => setQuestionClause(e.target.value)} inputMode="numeric" />
                </Field>
                <Field id="question-topic" label="Topic">
                  <select id="question-topic" className="min-h-11 w-full rounded-xl border px-3" value={questionTopic} onChange={(e) => setQuestionTopic(e.target.value)}>
                    <option value="">All topics</option>
                    {["bible", "ccc_constitution", "ccc_history", "ccc_hymns", "order_of_service"].map((topic) => <option key={topic} value={topic}>{topic}</option>)}
                  </select>
                </Field>
                <button type="submit" className="btn-secondary">Search</button>
              </form>
              {questions.map((question) => (
                <article key={question.id} className="card space-y-2 p-4">
                  {editingQuestion?.id === question.id ? (
                    <form className="space-y-2" onSubmit={(event) => {
                      event.preventDefault();
                      run(() => api("/api/admin/questions", { method: "POST", body: editingQuestion })).then(() => setEditingQuestion(null));
                    }}>
                      {["question", "option_a", "option_b", "option_c", "option_d"].map((key) => (
                        <Field key={key} id={`edit-${key}`} label={key.replaceAll("_", " ")}>
                          <input id={`edit-${key}`} className="min-h-11 w-full rounded-xl border px-3" value={editingQuestion[key]} onChange={(e) => setEditingQuestion({ ...editingQuestion, [key]: e.target.value })} />
                        </Field>
                      ))}
                      <Field id="edit-lesson" label="Lesson number">
                        <input id="edit-lesson" className="min-h-11 w-full rounded-xl border px-3" value={editingQuestion.lesson_day || ""} onChange={(e) => setEditingQuestion({ ...editingQuestion, lesson_day: e.target.value })} inputMode="numeric" />
                      </Field>
                      <Field id="edit-clause" label="Clause number">
                        <input id="edit-clause" className="min-h-11 w-full rounded-xl border px-3" value={editingQuestion.clause_number || ""} onChange={(e) => setEditingQuestion({ ...editingQuestion, clause_number: e.target.value })} inputMode="numeric" />
                      </Field>
                      <Field id="edit-topic" label="Topic">
                        <select id="edit-topic" className="min-h-11 w-full rounded-xl border px-3" value={editingQuestion.topic || "bible"} onChange={(e) => setEditingQuestion({ ...editingQuestion, topic: e.target.value })}>
                          {["bible", "ccc_constitution", "ccc_history", "ccc_hymns", "order_of_service"].map((topic) => <option key={topic} value={topic}>{topic}</option>)}
                        </select>
                      </Field>
                      <button type="submit" className="btn-primary">Save</button>
                    </form>
                  ) : (
                    <>
                      <p className="font-medium">{question.question}</p>
                      <p className="text-sm">{question.topic} · difficulty {question.difficulty}{question.lesson_day ? ` · lesson ${question.lesson_day}` : ""}{question.clause_number ? ` · clause ${question.clause_number}` : ""}{question.hidden_at ? " · hidden" : ""}</p>
                      <p className="text-sm">A. {question.option_a}</p>
                      <p className="text-sm">B. {question.option_b}</p>
                      <p className="text-sm">C. {question.option_c}</p>
                      <p className="text-sm">D. {question.option_d}</p>
                      <button type="button" className="btn-secondary" onClick={() => setEditingQuestion(question)}>Edit</button>
                      {question.hidden_at ? (
                        <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/questions/restore", { method: "POST", body: { id: question.id } }))}>Restore</button>
                      ) : (
                        <button type="button" className="btn-secondary" onClick={() => setConfirm({ title: "Hide this question? You can restore it for 30 days.", action: () => run(() => api("/api/admin/questions/hide", { method: "POST", body: { id: question.id } })) })}>Delete</button>
                      )}
                      {isMaster && (
                        <button type="button" className="btn-secondary" onClick={() => setConfirm({ title: "Permanently delete this question?", action: () => run(() => api("/api/admin/questions/delete", { method: "POST", body: { id: question.id } })) })}>Delete permanently</button>
                      )}
                    </>
                  )}
                </article>
              ))}
              <h2 className="font-medium">Game flags</h2>
              {flags.map((flag) => <p key={flag.id} className="card p-3 text-sm">{flag.reason}: {flag.detail}</p>)}
            </div>
          )}

          {open === "admins" && (
            <div className="space-y-3">
              <form className="card space-y-3 p-4" onSubmit={(event) => { event.preventDefault(); run(() => api("/api/admin/admins", { method: "POST", body: { email: adminEmail, permissions: PERMISSIONS.filter((key) => ticks[key]) } })); }}>
                <Field id="admin-email" label="Admin email"><input id="admin-email" className="min-h-11 w-full rounded-xl border px-3" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} /></Field>
                {PERMISSIONS.map((key) => (
                  <label key={key} className="flex min-h-11 items-center gap-2 text-sm">
                    <input type="checkbox" checked={Boolean(ticks[key])} onChange={(e) => setTicks({ ...ticks, [key]: e.target.checked })} />
                    {key === "videos" ? "Message" : key === "payments" ? "Can manage payments" : key.replaceAll("_", " ")}
                  </label>
                ))}
                <button type="submit" className="btn-primary">Save admin</button>
              </form>
              {admins.map((admin) => (
                <article key={admin.email} className="card space-y-2 p-4">
                  <h2 className="font-medium">{admin.email}</h2>
                  <p className="text-sm">{admin.permissions.map((key) => (key === "videos" ? "Message" : key === "payments" ? "Can manage payments" : key)).join(", ") || "No permissions yet"}</p>
                  <button type="button" className="btn-secondary" onClick={() => { setAdminEmail(admin.email); const next = {}; for (const key of PERMISSIONS) next[key] = admin.permissions.includes(key); setTicks(next); }}>Edit</button>
                  <button type="button" className="btn-secondary" onClick={() => setConfirm({ title: "Remove this admin?", action: () => run(() => api("/api/admin/admins", { method: "DELETE", body: { email: admin.email } })) })}>Remove</button>
                </article>
              ))}
              <form className="card space-y-3 p-4" onSubmit={(event) => event.preventDefault()}>
                <h2 className="font-medium">Premium</h2>
                <Field id="premium-email" label="Member email"><input id="premium-email" className="min-h-11 w-full rounded-xl border px-3" value={premiumEmail} onChange={(e) => setPremiumEmail(e.target.value)} /></Field>
                <button type="button" className="btn-primary" onClick={() => run(() => api("/api/admin/premium", { method: "POST", body: { email: premiumEmail } }))}>Grant Premium</button>
                <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/premium", { method: "POST", body: { email: premiumEmail, revoke: true } }))}>Revoke Premium</button>
              </form>
              <div className="card space-y-2 p-4">
                <h2 className="font-medium">Storage check</h2>
                <button type="button" className="btn-secondary" onClick={() => api("/api/admin/storage-check", { method: "POST", body: {} }).then(setStorageCheck).catch((error) => say(`Could not save: ${error.message}`))}>Storage check</button>
                {storageCheck?.steps?.map((step) => <p key={step.step} className="text-sm">{step.step}: {step.ok ? "ok" : step.detail}</p>)}
              </div>
              {(isMaster || can("suspend")) && <AdminDailyCommits />}
              <div className="card space-y-2 p-4">
                <h2 className="font-medium">Members</h2>
                {isMaster && (
                  <div className="space-y-1 border-b pb-2">
                    <h3 className="font-medium">Cup organisers</h3>
                    {members.filter((member) => member.cup_organiser && !member.deleted).length === 0 && <p className="text-sm text-[var(--muted)]">No cup organisers yet.</p>}
                    {members.filter((member) => member.cup_organiser && !member.deleted).map((member) => (
                      <p key={`organiser-${member.id}`} className="text-sm">{member.display_name}</p>
                    ))}
                  </div>
                )}
                {members.filter((member) => !member.deleted).map((member) => (
                  <div key={member.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span>{member.display_name}{member.suspended ? " · suspended" : ""}{member.cup_organiser ? " · Cup organiser" : ""}</span>
                    <span className="flex flex-wrap gap-2">
                      {isMaster && (
                        <button
                          type="button"
                          className="btn-secondary"
                          aria-pressed={Boolean(member.cup_organiser)}
                          onClick={() => run(() => api("/api/admin/cup-organisers", { method: "POST", body: { user_id: member.id, enabled: !member.cup_organiser } }))}
                        >
                          {member.cup_organiser ? "Remove Cup organiser" : "Make Cup organiser"}
                        </button>
                      )}
                      <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/suspend", { method: "POST", body: { user_id: member.id, suspend: !member.suspended } }))}>{member.suspended ? "Unsuspend" : "Suspend"}</button>
                    </span>
                  </div>
                ))}
                {members.some((member) => member.deleted) && (
                  <div className="space-y-2 border-t pt-2">
                    <h3 className="font-medium">Deleted members</h3>
                    {members.filter((member) => member.deleted).map((member) => (
                      <div key={member.id} className="flex items-center justify-between gap-2">
                        <span>{member.display_name} · deleted {member.deleted_at ? new Date(member.deleted_at).toLocaleString() : ""}</span>
                        {isMaster && <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/members/restore", { method: "POST", body: { user_id: member.id } }))}>Restore now</button>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="card space-y-2 p-4">
                <h2 className="font-medium">Contact messages</h2>
                {messages.map((message) => (
                  <div key={message.id} className="space-y-2 border-t pt-2">
                    <p className="font-medium">{message.subject}</p>
                    <p className="text-sm">{message.message}</p>
                    <Field id={`reply-${message.id}`} label="Reply">
                      <textarea id={`reply-${message.id}`} className="w-full rounded-xl border p-2" value={replyDrafts[message.id] || ""} onChange={(e) => setReplyDrafts({ ...replyDrafts, [message.id]: e.target.value })} />
                    </Field>
                    <button type="button" className="btn-secondary" onClick={() => run(() => api("/api/admin/contact/reply", { method: "POST", body: { message_id: message.id, body: replyDrafts[message.id] || "" } }))}>Send reply</button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {open === "audit" && audit.map((item) => <p key={item.id} className="card p-3 text-sm">{item.action} · {item.target}</p>)}
        </section>
      )}
      {confirm && <Confirm title={confirm.title} onCancel={() => setConfirm(null)} onConfirm={() => { const action = confirm.action; setConfirm(null); action(); }} />}
    </div>
  );
}

/** An Admin page that is already open stays on screen when the connection drops. */
export default function AdminPage() {
  const auth = useAuth();
  const opened = useRef(auth.isAdmin);
  if (auth.isAdmin) opened.current = true;
  const offline = auth.online === false;
  if (offline && !opened.current) return <Navigate to="/more" replace />;
  return <AuthContext.Provider value={offline ? { ...auth, ...auth.account } : auth}><AdminPanel /></AuthContext.Provider>;
}
