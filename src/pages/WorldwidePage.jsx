import React, { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../apiClient";
import CelestialLogo from "../components/CelestialLogo";
import { publicShareUrl } from "../publicUrl";
import { openAuthFile, useAuthUrl } from "../components/AuthMedia";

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
      <header className="card space-y-2 p-3 text-center">
        <CelestialLogo />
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
      <div className="flex items-center gap-3"><CelestialLogo small /><h1 className="text-xl font-semibold text-[var(--blue-900)]">Documents</h1></div>
      <ShareRow path="/worldwide/documents" title="Celestial documents" />
      {documents.map((doc) => (
        <article key={doc.id} className="card space-y-2 p-4">
          <h2 className="font-semibold">{doc.title}</h2>
          <p className="text-sm">{doc.summary}</p>
          {doc.readable && doc.kind !== "pdf" ? (
            <div className="flex flex-wrap gap-2">
              <Link to={`/worldwide/documents/${doc.id}`} className="btn-primary">Read</Link>
            </div>
          ) : doc.readable && doc.download_path ? (
            <button type="button" className="btn-primary" onClick={() => openAuthFile(doc.download_path, `${doc.title}.pdf`).catch((error) => alert(error.message))}>Download</button>
          ) : (
            <a className="btn-primary" href={doc.source_url}>Open on celestialchurch.com</a>
          )}
          <p className="text-sm">{doc.source_credit}</p>
          <a href={doc.source_url}>Original page</a>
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
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8">
      <Link to="/worldwide/documents" className="btn-secondary">Back</Link>
      <div className="flex items-center gap-3"><CelestialLogo small /><h1 className="text-xl font-semibold">{doc.title}</h1></div>
      {doc.kind === "pdf" && doc.download_path && (
        <button type="button" className="btn-primary" onClick={() => openAuthFile(doc.download_path, `${doc.title}.pdf`).catch((error) => alert(error.message))}>Download</button>
      )}
      {doc.body_text && <div className="card whitespace-pre-wrap p-4 text-base leading-7">{doc.body_text}</div>}
      <p className="text-sm">{doc.source_credit}</p>
      <a href={doc.source_url}>Original page</a>
    </div>
  );
}

export function CelestialAbout() {
  const [about, setAbout] = useState(null);
  useEffect(() => {
    api("/api/worldwide/about").then(setAbout).catch(() => setAbout({ body: "" }));
  }, []);
  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8">
      <CelestialLogo />
      <h1 className="text-xl font-semibold text-[var(--blue-900)]">About Us</h1>
      <p className="text-sm text-[var(--muted)]">Celestial Church of Christ Worldwide</p>
      <ShareRow path="/worldwide/about" title="Celestial Church of Christ Worldwide" />
      <div className="card whitespace-pre-wrap p-4 leading-7">{about?.body || "Celestial Church of Christ Worldwide information will appear here."}</div>
      {about && (
        <>
          <p className="text-sm">{about.source_credit}</p>
          <a href={about.source_url}>Original page</a>
        </>
      )}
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
      <div className="flex items-center gap-3"><CelestialLogo small /><h1 className="text-xl font-semibold text-[var(--blue-900)]">Facts You Should Know</h1></div>
      <ShareRow path="/worldwide/facts" title="Facts You Should Know" />
      <div className="card whitespace-pre-wrap p-4 leading-7">{facts?.body || "Loading"}</div>
      {facts && (
        <>
          <p className="text-sm">{facts.source_credit}</p>
          <a href={facts.source_url}>Original page</a>
        </>
      )}
    </div>
  );
}
