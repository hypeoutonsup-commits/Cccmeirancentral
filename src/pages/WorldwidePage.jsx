import React, { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { CELESTIAL_ABOUT_LINKS } from "../../celestial-about.js";
import { api } from "../apiClient";
import CelestialAboutContent from "../components/CelestialAboutContent";
import { publicShareUrl } from "../publicUrl";
import { openAuthFile, useAuthUrl } from "../components/AuthMedia";
import CourtesyLine from "../components/CourtesyLine";
import { polishLongText, titleCase } from "../../brand.js";
import { showAppNotice } from "../appNotice.js";

function ShareRow({ path, title }) {
  const [url, setUrl] = useState(`${window.location.origin}${path}`);
  useEffect(() => {
    publicShareUrl(path).then(setUrl).catch(() => {});
  }, [path]);
  const encoded = encodeURIComponent(url);
  const copy = async () => {
    await navigator.clipboard.writeText(url);
  };
  return (
    <div className="flex flex-wrap gap-2">
      <a className="btn-secondary" href={`https://wa.me/?text=${encodeURIComponent(`${title} ${url}`)}`}>WhatsApp</a>
      <a className="btn-secondary" href={`https://www.facebook.com/sharer/sharer.php?u=${encoded}`}>Facebook</a>
      <a className="btn-secondary" href={`https://pinterest.com/pin/create/button/?url=${encoded}&description=${encodeURIComponent(title)}`}>Pinterest</a>
      <button type="button" className="btn-secondary" onClick={copy}>Copy link</button>
    </div>
  );
}

export function WorldwideHome() {
  const [orderReady, setOrderReady] = useState(false);
  useEffect(() => {
    api("/api/courses").then((data) => setOrderReady(Boolean(data.order_of_service))).catch(() => setOrderReady(false));
  }, []);
  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8">
      <header className="card space-y-2 p-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-[var(--blue-900)]">Celestial</h1>
          <p className="text-sm text-[var(--muted)]">Celestial Church of Christ Worldwide</p>
        </div>
      </header>
      <Link to="/worldwide/documents" className="card block min-h-12 p-4">Documents</Link>
      <Link to="/worldwide/facts" className="card block min-h-12 p-4">Facts You Should Know</Link>
      <Link to="/worldwide/constitution" className="card block min-h-12 p-4">Constitution lessons</Link>
      {orderReady && <Link to="/worldwide/order-of-service" className="card block min-h-12 p-4">Order of Service lessons</Link>}
      <Link to="/worldwide/about" className="card block min-h-12 p-4">About Us</Link>
    </div>
  );
}

export function DocumentsPage() {
  const [documents, setDocuments] = useState([]);
  useEffect(() => {
    api("/api/worldwide/documents").then((data) => setDocuments(data.documents || [])).catch(() => setDocuments([]));
  }, []);
  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8">
      <h1 className="text-xl font-semibold text-[var(--blue-900)]">Documents</h1>
      <ShareRow path="/worldwide/documents" title="Celestial documents" />
      {documents.map((doc) => (
        <article key={doc.id} className="card space-y-2 p-4">
          <h2 className="font-semibold">{titleCase(doc.title)}</h2>
          <p className="text-sm">{doc.summary}</p>
          {doc.readable && doc.kind !== "pdf" ? (
            <div className="flex flex-wrap gap-2">
              <Link to={`/worldwide/documents/${doc.id}`} className="btn-primary">Read</Link>
            </div>
          ) : doc.readable && doc.download_path ? (
            <button type="button" className="btn-primary" onClick={() => openAuthFile(doc.download_path, `${doc.title}.pdf`).catch((error) => showAppNotice(error.message))}>Download</button>
          ) : (
            <a className="btn-primary" href={doc.source_url}>Open on celestialchurch.com</a>
          )}
          <CourtesyLine credit={doc.source_credit} href={doc.source_url} />
        </article>
      ))}
    </div>
  );
}

export function DocumentReader() {
  const { id } = useParams();
  const [doc, setDoc] = useState(null);
  const fileUrl = useAuthUrl(doc?.kind === "pdf" ? doc.download_path || "" : "");
  useEffect(() => {
    api(`/api/worldwide/documents/${id}`).then((data) => setDoc(data.document)).catch(() => setDoc(null));
  }, [id]);
  if (!doc) return <p className="p-6">Loading</p>;
  return (
    <div className="reading-page space-y-3 px-4 pb-8">
      <Link to="/worldwide/documents" className="btn-secondary">Back</Link>
      <h1 className="text-xl font-semibold">{titleCase(doc.title)}</h1>
      {doc.kind === "pdf" && doc.download_path && (
        <button type="button" className="btn-primary" onClick={() => openAuthFile(doc.download_path, `${doc.title}.pdf`).catch((error) => showAppNotice(error.message))}>Download</button>
      )}
      {doc.body_text && <div className="card whitespace-pre-wrap p-4 text-base leading-7">{polishLongText(doc.body_text).replace(/^Courtesy: .+$/m, "").trim()}</div>}
      <CourtesyLine credit={doc.source_credit} href={doc.source_url} />
    </div>
  );
}

export function CelestialAbout() {
  const [about, setAbout] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api("/api/worldwide/about").then(setAbout).catch(() => setError("Could not load About Us. Please try again."));
  }, []);
  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8 pt-3">
      <CelestialAboutContent
        about={about || (error ? { body: error } : null)}
        share={<ShareRow path="/worldwide/about" title="Celestial Church of Christ Worldwide" />}
      />
    </div>
  );
}

export function CelestialAboutSection() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const section = CELESTIAL_ABOUT_LINKS.find((item) => item.slug === slug);
  const [loaded, setLoaded] = useState(null);

  useEffect(() => {
    let cancelled = false;
    window.scrollTo(0, 0);
    if (section) {
      api(`/api/worldwide/about/${encodeURIComponent(slug)}`)
        .then((data) => { if (!cancelled) setLoaded({ slug, data }); })
        .catch(() => {
          if (!cancelled) setLoaded({ slug, data: { body: "Could not load this page. Please try again." } });
        });
    }
    return () => { cancelled = true; };
  }, [slug, section]);

  const back = () => {
    if (location.key !== "default" && window.history.state?.idx > 0) navigate(-1);
    else navigate("/worldwide/about");
  };

  if (!section) {
    return (
      <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8 pt-3">
        <h1 className="text-xl font-semibold">This page is not available</h1>
        <Link to="/worldwide/about" className="btn-secondary inline-flex min-h-11 items-center">Back to About Us</Link>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8 pt-3">
      <CelestialAboutContent
        key={slug}
        section
        title={section.title}
        sourceUrl={section.url}
        onBack={back}
        about={loaded?.slug === slug ? loaded.data : null}
      />
    </div>
  );
}

export function FactsPage() {
  const [facts, setFacts] = useState(null);
  useEffect(() => {
    api("/api/worldwide/facts").then(setFacts).catch(() => setFacts({ body: "" }));
  }, []);
  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8">
      <h1 className="text-xl font-semibold text-[var(--blue-900)]">Facts You Should Know</h1>
      <ShareRow path="/worldwide/facts" title="Facts You Should Know" />
      <div className="reading-page card whitespace-pre-wrap p-4 leading-7">{facts?.body ? polishLongText(facts.body) : "Loading"}</div>
      {facts && <CourtesyLine credit={facts.source_credit} href={facts.source_url} />}
    </div>
  );
}
