import { verifyIdToken } from "./auth-verify.js";

const KEEP_MS = 15 * 60_000;
const MAX_ENTRIES = 2000;
const MAX_BYTES = 200_000;
const replies = new Map();

function prune(now) {
  for (const [key, entry] of replies) {
    if (now - entry.at <= KEEP_MS && replies.size < MAX_ENTRIES) break;
    replies.delete(key);
  }
}

/**
 * The app sends a changed request again when its reply is lost. The first reply is kept in memory
 * for a few minutes and repeated, so an action never happens twice. Returns true if it replied.
 */
export async function replayRequest(req, res, path) {
  const method = req.method || "GET";
  const id = String(req.headers["x-ccc-request-id"] || "");
  if (method === "GET" || method === "HEAD" || !/^[\w-]{16,64}$/.test(id)) return false;
  const header = String(req.headers.authorization || "");
  let owner = "guest";
  if (header.startsWith("Bearer ")) {
    try {
      owner = `member:${(await verifyIdToken(header.slice(7))).uid}`;
    } catch {
      return false;
    }
  }
  const key = `${owner}:${method}:${path}:${id}`;

  for (let earlier = replies.get(key); earlier; earlier = replies.get(key)) {
    const reply = await earlier.reply;
    if (reply) {
      req.resume();
      res.writeHead(reply.status, reply.headers);
      res.end(reply.body);
      return true;
    }
  }

  const now = Date.now();
  prune(now);
  let settle;
  replies.set(key, { at: now, reply: new Promise((resolve) => { settle = resolve; }) });
  req.once("close", () => {
    // The request never arrived in full, so there is nothing to repeat.
    if (req.complete) return;
    replies.delete(key);
    settle(null);
  });
  const writeHead = res.writeHead.bind(res);
  const end = res.end.bind(res);
  let status = 200;
  let headers = {};
  res.writeHead = (code, values = {}) => {
    status = code;
    headers = values;
    return writeHead(code, values);
  };
  res.end = (body, ...rest) => {
    const size = Buffer.byteLength(body || "");
    if (status < 500 && status !== 401 && status !== 429 && size <= MAX_BYTES) {
      settle({ status, headers, body });
    } else {
      replies.delete(key);
      settle(null);
    }
    return end(body, ...rest);
  };
  return false;
}
