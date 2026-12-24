import assert from "node:assert/strict";
import test from "node:test";
import { cleanEnvValue, normalizeContentType, presignR2, sniffType, uploadMedia } from "../storage.js";

const saved = {
  STORAGE_PROVIDER: process.env.STORAGE_PROVIDER,
  R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID,
  R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
  R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
  R2_BUCKET: process.env.R2_BUCKET,
  R2_PUBLIC_BASE_URL: process.env.R2_PUBLIC_BASE_URL,
};

function restoreEnv() {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

test("R2 settings are trimmed and signed for path-style PUT", async () => {
  process.env.STORAGE_PROVIDER = "r2";
  process.env.R2_ACCOUNT_ID = "  'abc123account' \n";
  process.env.R2_ACCESS_KEY_ID = " AKIAEXAMPLEKEY ";
  process.env.R2_SECRET_ACCESS_KEY = "\"secretExampleKeyValue\"";
  process.env.R2_BUCKET = " parish-media ";
  process.env.R2_PUBLIC_BASE_URL = " https://media.example.test/ ";
  try {
    assert.equal(cleanEnvValue("  'abc' "), "abc");
    const signed = await uploadMedia({ kind: "photo", contentType: "image/jpeg", size: 1200 });
    const url = new URL(signed.uploadUrl);
    assert.equal(url.host, "abc123account.r2.cloudflarestorage.com");
    assert.match(url.pathname, /^\/parish-media\/photos\//);
    assert.equal(url.searchParams.get("X-Amz-SignedHeaders"), "content-type;host");
    assert.equal(url.searchParams.get("X-Amz-Content-Sha256"), "UNSIGNED-PAYLOAD");
    assert.match(url.searchParams.get("X-Amz-Credential"), /\/auto\/s3\/aws4_request$/);
    assert.equal(signed.headers["Content-Type"], "image/jpeg");
    assert.equal(Object.keys(signed.headers).join(","), "Content-Type");
    assert.match(signed.publicUrl, /^https:\/\/media\.example\.test\/photos\//);
    assert.equal(JSON.stringify(signed).includes("secretExampleKeyValue"), false);
    assert.equal(JSON.stringify(signed).includes("AKIAEXAMPLEKEY"), true);
  } finally {
    restoreEnv();
  }
});

test("photo and video limits and types are enforced", async () => {
  process.env.STORAGE_PROVIDER = "r2";
  process.env.R2_ACCOUNT_ID = "abc123account";
  process.env.R2_ACCESS_KEY_ID = "AKIAEXAMPLEKEY";
  process.env.R2_SECRET_ACCESS_KEY = "secretExampleKeyValue";
  process.env.R2_BUCKET = "parish-media";
  process.env.R2_PUBLIC_BASE_URL = "https://media.example.test";
  try {
    await assert.rejects(() => uploadMedia({ kind: "photo", contentType: "image/svg+xml", size: 100 }), /not allowed for safety/);
    const gif = await uploadMedia({ kind: "photo", contentType: "image/gif", size: 100 });
    assert.match(gif.key, /\.gif$/);
    await assert.rejects(() => uploadMedia({ kind: "photo", contentType: "image/jpeg", size: 6 * 1024 * 1024 }), /5 MB/);
    await assert.rejects(() => uploadMedia({ kind: "video", contentType: "video/mp4", size: 51 * 1024 * 1024 }), /50 MB/);
    const heic = await uploadMedia({ kind: "photo", contentType: "image/heif", size: 1200 });
    assert.equal(heic.headers["Content-Type"], "image/heic");
    const mov = await uploadMedia({ kind: "video", contentType: "video/quicktime", size: 1200 });
    assert.match(mov.key, /\.mov$/);
    assert.equal(normalizeContentType("image/jpg"), "image/jpeg");
  } finally {
    restoreEnv();
  }
});

test("sniff recognizes jpeg and heic", () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(sniffType(jpeg), "image/jpeg");
  const heic = Buffer.alloc(12);
  heic.write("ftyp", 4);
  heic.write("heic", 8);
  assert.equal(sniffType(heic), "image/heic");
});

test("presign keeps the bucket on the path", () => {
  process.env.R2_ACCOUNT_ID = "abc123account";
  process.env.R2_ACCESS_KEY_ID = "AKIAEXAMPLEKEY";
  process.env.R2_SECRET_ACCESS_KEY = "secretExampleKeyValue";
  process.env.R2_BUCKET = "parish-media";
  process.env.R2_PUBLIC_BASE_URL = "https://media.example.test";
  try {
    const signed = presignR2({ method: "PUT", key: "photos/demo.jpg", contentType: "image/jpeg", expires: 60 });
    assert.equal(new URL(signed.uploadUrl).pathname, "/parish-media/photos/demo.jpg");
  } finally {
    restoreEnv();
  }
});
