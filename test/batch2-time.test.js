import assert from "node:assert/strict";
import test from "node:test";
import { exactTimeLabel, friendlyDay, friendlyTime } from "../src/relativeTime.js";

const lagos = (iso) => new Date(iso);

test("friendly time covers every relative rule with a fixed clock", () => {
  const now = lagos("2026-12-28T16:31:00+01:00");
  assert.equal(friendlyTime("2026-12-28T16:30:30+01:00", now), "Just now");
  assert.equal(friendlyTime("2026-12-28T16:30:00+01:00", now), "1 minute ago");
  assert.equal(friendlyTime("2026-12-28T16:21:00+01:00", now), "10 minutes ago");
  assert.equal(friendlyTime("2026-12-28T15:31:00+01:00", now), "1 hour ago");
  assert.equal(friendlyTime("2026-12-28T11:31:00+01:00", now), "5 hours ago");
  assert.equal(friendlyTime("2026-12-27T10:00:00+01:00", now), "Yesterday");
  assert.equal(friendlyTime("2026-12-20T16:31:00+01:00", now), "20 Dec");
  assert.equal(friendlyTime("2025-12-28T16:31:00+01:00", now), "28 Dec 2025");
  assert.equal(friendlyTime("", now), "");
  assert.equal(friendlyTime(null, now), "");
  assert.equal(friendlyTime("not a date", now), "");
  assert.equal(friendlyTime("Invalid Date", now), "");
});

test("yesterday and the year follow the Lagos calendar, including midnight and new year", () => {
  const justAfterMidnight = lagos("2027-01-01T00:10:00+01:00");
  assert.equal(friendlyTime("2026-12-31T20:00:00+01:00", justAfterMidnight), "4 hours ago");
  assert.equal(friendlyTime("2026-12-31T00:05:00+01:00", justAfterMidnight), "Yesterday");
  assert.equal(friendlyTime("2026-12-30T23:00:00+01:00", justAfterMidnight), "30 Dec 2026");

  const beforeMidnight = lagos("2026-12-31T23:50:00+01:00");
  assert.equal(friendlyTime("2026-12-30T23:40:00+01:00", beforeMidnight), "Yesterday");
  assert.equal(friendlyTime("2026-12-31T23:49:30+01:00", beforeMidnight), "Just now");

  const newYearMorning = lagos("2027-01-02T09:00:00+01:00");
  assert.equal(friendlyTime("2026-12-28T16:31:00+01:00", newYearMorning), "28 Dec 2026");
  assert.equal(friendlyTime("2027-01-01T08:00:00+01:00", newYearMorning), "Yesterday");
});

test("a future time and a calendar day stay readable", () => {
  const now = lagos("2026-12-28T16:31:00+01:00");
  assert.equal(friendlyTime("2026-12-30T16:31:00+01:00", now), "30 Dec");
  assert.equal(friendlyDay("2026-12-28", now), "28 Dec");
  assert.equal(friendlyDay("2025-12-28", now), "28 Dec 2025");
  assert.equal(friendlyDay("nope", now), "");
});

test("the exact label uses Lagos time and never says Invalid Date", () => {
  assert.equal(
    exactTimeLabel("2026-12-28T16:31:00+01:00"),
    "Posted 28 December 2026 at 4:31 PM"
  );
  assert.equal(exactTimeLabel("bad"), "");
  assert.equal(exactTimeLabel(null), "");
});
