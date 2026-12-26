import crypto from "node:crypto";

const PROJECT_ID = "ccc-meiran-central-parish";
const CERT_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

let certs = null;
let certsExpire = 0;
let testVerifier = null;

export function setTestVerifier(fn) {
  testVerifier = fn;
}

function decodePart(part) {
  const padded = part.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(padded, "base64");
}

async function loadCerts() {
  if (certs && Date.now() < certsExpire) return certs;
  const response = await fetch(CERT_URL);
  if (!response.ok) throw new Error("Could not load token certificates");
  certs = await response.json();
  const cache = response.headers.get("cache-control") || "";
  const match = cache.match(/max-age=(\d+)/);
  certsExpire = Date.now() + (match ? Number(match[1]) : 3600) * 1000;
  return certs;
}

export async function verifyIdToken(token) {
  if (testVerifier) return testVerifier(token);
  if (!token || token.split(".").length !== 3) {
    const error = new Error("Invalid token");
    error.status = 401;
    throw error;
  }
  const [headerPart, payloadPart, signaturePart] = token.split(".");
  const header = JSON.parse(decodePart(headerPart).toString("utf8"));
  const payload = JSON.parse(decodePart(payloadPart).toString("utf8"));
  const certificates = await loadCerts();
  const cert = certificates[header.kid];
  if (!cert || header.alg !== "RS256") {
    const error = new Error("Invalid token");
    error.status = 401;
    throw error;
  }
  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(`${headerPart}.${payloadPart}`);
  const valid = verifier.verify(cert, decodePart(signaturePart));
  const now = Math.floor(Date.now() / 1000);
  if (
    !valid ||
    payload.exp <= now ||
    payload.aud !== PROJECT_ID ||
    payload.iss !== `https://securetoken.google.com/${PROJECT_ID}` ||
    !payload.sub
  ) {
    const error = new Error("Invalid token");
    error.status = 401;
    throw error;
  }
  return {
    uid: payload.sub,
    email: String(payload.email || "").trim().toLowerCase(),
    name: payload.name || "",
    picture: payload.picture || "",
  };
}
