import assert from "node:assert/strict";
import test from "node:test";
import { parseIcsCalendar } from "./ics-import.ts";

const wrap = (body: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body}END:VCALENDAR\r\n`;
const ev = (lines: string[]) => `BEGIN:VEVENT\r\n${lines.join("\r\n")}\r\nEND:VEVENT\r\n`;
const RANGE = ["2027-01-01", "2027-01-31"] as const;

test("EXDATE in UTC excludes a TZID series occurrence at the same instant", () => {
  const items = parseIcsCalendar(wrap(ev([
    "UID:a", "SUMMARY:Standup",
    "DTSTART;TZID=Europe/Tallinn:20270104T090000",
    "DTEND;TZID=Europe/Tallinn:20270104T093000",
    "RRULE:FREQ=DAILY;COUNT=3",
    "EXDATE:20270105T070000Z", // 09:00 Europe/Tallinn in January
  ])), ...RANGE);
  assert.deepEqual(items.map((item) => item.date), ["2027-01-04", "2027-01-06"]);
});

test("RECURRENCE-ID in UTC replaces the TZID occurrence instead of duplicating it", () => {
  const items = parseIcsCalendar(wrap(
    ev([
      "UID:a", "SUMMARY:Standup",
      "DTSTART;TZID=Europe/Tallinn:20270104T090000",
      "DTEND;TZID=Europe/Tallinn:20270104T093000",
      "RRULE:FREQ=DAILY;COUNT=3",
    ]) + ev([
      "UID:a", "SUMMARY:Standup moved",
      "RECURRENCE-ID:20270105T070000Z",
      "DTSTART;TZID=Europe/Tallinn:20270105T110000",
      "DTEND;TZID=Europe/Tallinn:20270105T113000",
    ]),
  ), ...RANGE);
  assert.equal(items.length, 3);
  assert.deepEqual(
    items.filter((item) => item.date === "2027-01-05").map((item) => item.title),
    ["Standup moved"],
  );
});

test("date-only EXDATE still excludes an all-day series occurrence", () => {
  const items = parseIcsCalendar(wrap(ev([
    "UID:f", "SUMMARY:Holiday",
    "DTSTART;VALUE=DATE:20270104", "DTEND;VALUE=DATE:20270105",
    "RRULE:FREQ=DAILY;COUNT=3", "EXDATE;VALUE=DATE:20270105",
  ])), ...RANGE);
  assert.deepEqual(items.map((item) => item.date), ["2027-01-04", "2027-01-06"]);
});

test("TRANSP:TRANSPARENT imports as free time, opaque stays blocking", () => {
  const items = parseIcsCalendar(wrap(
    ev(["UID:b", "SUMMARY:OOO marker", "TRANSP:TRANSPARENT",
      "DTSTART:20270104T090000Z", "DTEND:20270104T170000Z"]) +
    ev(["UID:c", "SUMMARY:Real meeting", "TRANSP:OPAQUE",
      "DTSTART:20270105T090000Z", "DTEND:20270105T100000Z"]),
  ), ...RANGE);
  assert.equal(items.find((item) => item.title === "OOO marker")?.availability, "free");
  assert.equal(items.find((item) => item.title === "Real meeting")?.availability, undefined);
});

// ---------------------------------------------------------------------------
// Lane F2 regression tests: ICS bricking/dedupe/all-day + Google sync planning
// (lib/calendar-sync.ts is pure; no live Google calls).
// ---------------------------------------------------------------------------
import { markIcsImportSelection, parseIcsCalendarDetailed, partitionAlreadyImported, type IcsImportItem } from "./ics-import.ts";
import {
  deterministicGoogleEventId,
  googleEventTime,
  isLocallyDirty,
  mergeSyncResult,
  partitionValidSyncEvents,
  planGoogleSync,
  selectSyncPayload,
  syncHash,
  tombstoneCandidates,
  type RemoteSyncEvent,
  type SyncEventInput,
} from "./calendar-sync.ts";
import { calendarEventInterval } from "./calendar-conflicts.ts";

test("Outlook FLE Standard Time (Tallinn) and leading-slash TZIDs import", () => {
  const items = parseIcsCalendar(wrap(
    ev(["UID:fle", "SUMMARY:Tallinn meeting",
      "DTSTART;TZID=FLE Standard Time:20270104T090000",
      "DTEND;TZID=FLE Standard Time:20270104T100000"]) +
    ev(["UID:slash", "SUMMARY:Slash zone",
      "DTSTART;TZID=/Europe/Tallinn:20270105T090000",
      "DTEND;TZID=/Europe/Tallinn:20270105T100000"]) +
    ev(["UID:east", "SUMMARY:Eastern",
      "DTSTART;TZID=Eastern Standard Time:20270106T090000",
      "DTEND;TZID=Eastern Standard Time:20270106T100000"]),
  ), ...RANGE);
  assert.equal(items.length, 3);
  assert.deepEqual(items.map((i) => i.durationMinutes), [60, 60, 60]);
});

test("one bad ICS event is skipped and reported, the rest import", () => {
  const result = parseIcsCalendarDetailed(wrap(
    ev(["UID:good", "SUMMARY:Good", "DTSTART:20270104T090000Z", "DTEND:20270104T100000Z"]) +
    ev(["UID:bad-tz", "SUMMARY:Bad zone", "DTSTART;TZID=Customized Time Zone:20270104T090000", "DTEND;TZID=Customized Time Zone:20270104T100000"]) +
    ev(["UID:complex", "SUMMARY:First Monday", "DTSTART:20270104T090000Z", "DTEND:20270104T100000Z", "RRULE:FREQ=MONTHLY;BYDAY=1MO"]) +
    ev(["UID:backwards", "SUMMARY:Backwards", "DTSTART:20270105T100000Z", "DTEND:20270105T090000Z"]),
  ), ...RANGE);
  assert.deepEqual(result.items.map((i) => i.title), ["Good"]);
  assert.equal(result.skipped.length, 3);
  assert.match(result.skipped.map((s) => s.title).join(","), /Bad zone/);
});

test("VTIMEZONE-defined Customized Time Zone resolves with DST offsets", () => {
  const text = [
    "BEGIN:VCALENDAR", "VERSION:2.0",
    "BEGIN:VTIMEZONE", "TZID:Customized Time Zone",
    "BEGIN:STANDARD", "DTSTART:16011104T030000", "RRULE:FREQ=YEARLY;BYDAY=1SU;BYMONTH=11",
    "TZOFFSETFROM:+0300", "TZOFFSETTO:+0200", "END:STANDARD",
    "BEGIN:DAYLIGHT", "DTSTART:16010325T030000", "RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3",
    "TZOFFSETFROM:+0200", "TZOFFSETTO:+0300", "END:DAYLIGHT",
    "END:VTIMEZONE",
    "BEGIN:VEVENT", "UID:custom", "SUMMARY:Custom zone",
    "DTSTART;TZID=Customized Time Zone:20270104T090000",
    "DTEND;TZID=Customized Time Zone:20270104T100000",
    "END:VEVENT", "END:VCALENDAR", "",
  ].join("\r\n");
  const items = parseIcsCalendar(text, ...RANGE);
  assert.equal(items.length, 1);
  assert.equal(items[0].durationMinutes, 60);
});

test("re-import dedupe: stable icsUid, second import is all already-imported", () => {
  const file = wrap(
    ev(["UID:series", "SUMMARY:Standup", "DTSTART;TZID=Europe/Tallinn:20270104T090000",
      "DTEND;TZID=Europe/Tallinn:20270104T093000", "RRULE:FREQ=DAILY;COUNT=3"]) +
    ev(["SUMMARY:No uid event", "DTSTART:20270105T120000Z", "DTEND:20270105T130000Z"]) +
    ev(["UID:allday", "SUMMARY:Holiday", "DTSTART;VALUE=DATE:20270106", "DTEND;VALUE=DATE:20270108"]),
  );
  const first = parseIcsCalendar(file, ...RANGE);
  assert.ok(first.every((i) => i.icsUid));
  assert.equal(new Set(first.map((i) => i.icsUid)).size, first.length);
  const existing = first.map((i) => ({
    icsUid: i.icsUid, title: i.title,
    start: new Date(`${i.date}T${i.startTime}:00`).toISOString(),
    durationMinutes: i.durationMinutes, allDay: i.allDay, allDayDate: i.allDayDate,
  }));
  const second = parseIcsCalendar(file, ...RANGE);
  const { fresh, alreadyImported } = partitionAlreadyImported(second, existing);
  assert.equal(fresh.length, 0);
  assert.equal(alreadyImported.length, second.length);
  // Legacy events without icsUid still dedupe by content.
  const legacy = existing.map((event) => ({ ...event, icsUid: undefined }));
  assert.equal(partitionAlreadyImported(second, legacy).fresh.length, 0);
});

test("multi-day all-day ICS spans each day with date-only identity", () => {
  const items = parseIcsCalendar(wrap(ev([
    "UID:trip", "SUMMARY:Trip", "DTSTART;VALUE=DATE:20270104", "DTEND;VALUE=DATE:20270107",
  ])), ...RANGE);
  assert.deepEqual(items.map((i) => i.allDayDate), ["2027-01-04", "2027-01-05", "2027-01-06"]);
  assert.ok(items.every((i) => i.allDay && i.durationMinutes === 1440));
});

test("ICS UNTIL date-form is inclusive, RDATE adds, DTSTART always occurs", () => {
  const until = parseIcsCalendar(wrap(ev([
    "UID:u", "SUMMARY:Until", "DTSTART:20270128T090000Z", "DTEND:20270128T100000Z",
    "RRULE:FREQ=DAILY;UNTIL=20270131",
  ])), "2027-01-01", "2027-02-28");
  assert.equal(until.length, 4); // 28,29,30,31
  const rdate = parseIcsCalendar(wrap(ev([
    "UID:r", "SUMMARY:Rdate", "DTSTART:20270104T090000Z", "DTEND:20270104T100000Z",
    "RDATE:20270110T090000Z,20270112T090000Z",
  ])), ...RANGE);
  assert.equal(rdate.length, 3);
  const dtstart = parseIcsCalendar(wrap(ev([
    "UID:d", "SUMMARY:Dtstart", "DTSTART:20270104T090000Z", "DTEND:20270104T100000Z",
    "RRULE:FREQ=WEEKLY;BYDAY=WE;COUNT=2",
  ])), ...RANGE);
  assert.equal(dtstart.length, 2);
  assert.equal(dtstart[0].date, "2027-01-04"); // Monday DTSTART kept (UTC date)
});

test("THISANDFUTURE override replaces the master series from the split", () => {
  const items = parseIcsCalendar(wrap(
    ev(["UID:s", "SUMMARY:Weekly", "DTSTART:20270104T090000Z", "DTEND:20270104T100000Z",
      "RRULE:FREQ=WEEKLY;COUNT=4"]) +
    ev(["UID:s", "SUMMARY:Weekly moved", "RECURRENCE-ID;RANGE=THISANDFUTURE:20270118T090000Z",
      "DTSTART:20270118T110000Z", "DTEND:20270118T120000Z", "RRULE:FREQ=WEEKLY;COUNT=2"]),
  ), ...RANGE);
  assert.deepEqual(items.map((i) => i.title), ["Weekly", "Weekly", "Weekly moved", "Weekly moved"]);
});

const NOW = new Date("2027-01-15T12:00:00.000Z");
const localEvent = (overrides: Partial<SyncEventInput>): SyncEventInput => ({
  id: "e1", title: "Meeting", start: "2027-01-20T09:00:00.000Z",
  durationMinutes: 60, kind: "meeting", ...overrides,
});
const remoteEvent = (overrides: Partial<RemoteSyncEvent>): RemoteSyncEvent => ({
  googleEventId: "g1", title: "Meeting", start: "2027-01-20T09:00:00.000Z",
  durationMinutes: 60, allDay: false, cancelled: false, ...overrides,
});
const plan = (local: SyncEventInput[], remote: RemoteSyncEvent[], extra = {}) =>
  planGoogleSync(local, remote, { accountEmail: "a@example.com", now: NOW, ...extra });

test("Google-side edit is pulled, never reverted by a stale local copy", () => {
  const synced = localEvent({ googleEventId: "g1", googleAccountEmail: "a@example.com" });
  synced.googleSyncedHash = syncHash(synced);
  const editedInGoogle = remoteEvent({ title: "Renamed in Google", start: "2027-01-20T11:00:00.000Z", updated: "2027-01-15T10:00:00Z" });
  const result = plan([synced], [editedInGoogle]);
  assert.equal(result.pushUpdate.length, 0);
  assert.equal(result.pull.length, 1);
  assert.equal(result.pull[0].title, "Renamed in Google");
});

test("locally dirty event pushes; clean event is not PATCHed", () => {
  const clean = localEvent({ id: "clean", googleEventId: "g1" });
  clean.googleSyncedHash = syncHash(clean);
  const dirtyBase = localEvent({ id: "dirty", googleEventId: "g2", title: "Old title" });
  const dirty = { ...dirtyBase, title: "New title", googleSyncedHash: syncHash(dirtyBase) };
  const result = plan([clean, dirty], [
    remoteEvent({ googleEventId: "g1" }),
    remoteEvent({ googleEventId: "g2", title: "Old title" }),
  ]);
  assert.deepEqual(result.pushUpdate.map((p) => p.local.id), ["dirty"]);
  assert.equal(result.pull.length, 0);
  assert.equal(result.stamps.length, 1);
});

test("both sides changed: Google wins and a conflict is reported", () => {
  const base = localEvent({ googleEventId: "g1", title: "Base" });
  const local = { ...base, title: "Local edit", googleSyncedHash: syncHash(base) };
  const result = plan([local], [remoteEvent({ title: "Google edit" })]);
  assert.equal(result.pushUpdate.length, 0);
  assert.equal(result.pull[0].title, "Google edit");
  assert.equal(result.conflicts[0].reason, "both-changed-google-wins");
});

test("deleted in Google: local marked cancelled, never recreated", () => {
  const synced = localEvent({ googleEventId: "g1" });
  synced.googleSyncedHash = syncHash(synced);
  const absent = plan([synced], []);
  assert.equal(absent.pushCreate.length, 0);
  assert.equal(absent.pull[0].cancelled, true);
  const cancelledRemote = plan([synced], [remoteEvent({ cancelled: true })]);
  assert.equal(cancelledRemote.pull[0].cancelled, true);
  // Truncated pull must not infer deletions from absence.
  assert.equal(plan([synced], [], { pullComplete: false }).pull.length, 0);
});

test("local deletion tombstone deletes in Google and blocks re-import", () => {
  const result = plan([], [remoteEvent({})], { tombstoneGoogleIds: ["g1"] });
  assert.deepEqual(result.tombstoneDeletes, ["g1"]);
  assert.equal(result.pull.length, 0);
  assert.deepEqual(tombstoneCandidates(["g1", "g2"], [{ googleEventId: "g2" }]), ["g1"]);
});

test("partial-sync orphan is adopted by aeviaEventId, not duplicated", () => {
  const local = localEvent({ id: "e-orphan" }); // created in Google, link lost
  const result = plan([local], [remoteEvent({ googleEventId: "g-orphan", aeviaEventId: "e-orphan" })]);
  assert.equal(result.pushCreate.length, 0);
  assert.equal(result.pull.length, 0);
  assert.equal(result.stamps[0].googleEventId, "g-orphan");
  // Deterministic ids make a re-create collide (409 -> adopt) instead of dup.
  assert.equal(deterministicGoogleEventId("e-orphan"), deterministicGoogleEventId("e-orphan"));
  assert.match(deterministicGoogleEventId("e-orphan"), /^[a-v0-9]{5,1024}$/);
  assert.notEqual(deterministicGoogleEventId("e-orphan"), deterministicGoogleEventId("e-other"));
});

test("account switch: old-account events are skipped, never copied", () => {
  const old = localEvent({ googleEventId: "g-old", googleAccountEmail: "old@example.com" });
  const result = plan([old], []);
  assert.equal(result.pushCreate.length, 0);
  assert.equal(result.pushUpdate.length, 0);
  assert.equal(result.skipped[0].reason, "account-mismatch");
  const payload = selectSyncPayload([old], { now: NOW, accountEmail: "a@example.com" });
  assert.equal(payload.events.length, 0);
  assert.equal(payload.accountMismatch, 1);
});

test("1000-event lifetime brick: payload windows, prunes, dedupes", () => {
  const many: SyncEventInput[] = [];
  for (let i = 0; i < 1500; i += 1) {
    const day = new Date(NOW.getTime() - (i + 40) * 86_400_000); // all past
    const event = localEvent({
      id: `past-${i}`, googleEventId: `g-past-${i}`,
      start: day.toISOString(), cancelled: i % 2 === 0,
    });
    event.googleSyncedHash = syncHash(event);
    many.push(event);
  }
  many.push(localEvent({ id: "soon" }), localEvent({ id: "soon" })); // duplicate id
  const payload = selectSyncPayload(many, { now: NOW, accountEmail: "a@example.com" });
  assert.equal(payload.events.length, 1);
  assert.equal(payload.duplicates, 1);
  assert.ok(payload.pruned >= 1500);
});

test("per-event validation skips poison instead of rejecting the batch", () => {
  const { valid, skipped } = partitionValidSyncEvents([
    localEvent({ id: "ok", durationMinutes: 2880, title: "x".repeat(400) }),
    { id: "bad", title: "", start: "2027-01-20T09:00:00Z", durationMinutes: 60, kind: "meeting" },
    { id: "bad2", title: "T", start: "nope", durationMinutes: 60, kind: "meeting" },
    "garbage",
  ]);
  assert.deepEqual(valid.map((e) => e.id), ["ok"]); // >24h + long title no longer brick
  assert.equal(skipped.length, 3);
});

test("all-day Google time uses the date-only day (Tallinn one-day-early fix)", () => {
  // ICS all-day 2027-01-04 stored as Tallinn local midnight = 2027-01-03T22:00Z.
  const event = localEvent({
    allDay: true, allDayDate: "2027-01-04",
    start: "2027-01-03T22:00:00.000Z", durationMinutes: 1440,
  });
  assert.deepEqual(googleEventTime(event), {
    start: { date: "2027-01-04" }, end: { date: "2027-01-05" },
  });
  const multiDay = { ...event, durationMinutes: 3 * 1440 };
  assert.deepEqual(googleEventTime(multiDay).end, { date: "2027-01-07" });
  // Shrunk all-day duration still yields end > start.
  assert.deepEqual(googleEventTime({ ...event, durationMinutes: 60 }).end, { date: "2027-01-05" });
});

test("multi-day all-day interval spans every day, not just day one", () => {
  const interval = calendarEventInterval({
    id: "trip", title: "Trip", start: "2027-01-04T00:00:00.000Z",
    durationMinutes: 3 * 1440, kind: "meeting", allDay: true, allDayDate: "2027-01-04",
  });
  assert.ok(interval);
  const days = Math.round((interval.end - interval.start) / 86_400_000);
  assert.ok(days >= 3 && days <= 4, `expected ~3 days, got ${days}`); // DST-safe bound
  assert.equal(new Date(interval.start).getDate(), 4);
});

test("merge preserves edits made during sync and dedupes exact copies", () => {
  const sent = [localEvent({ id: "e1", googleEventId: "g1" })];
  const editedDuringSync = [{ ...sent[0], title: "Edited while syncing" }];
  const merged = mergeSyncResult(editedDuringSync, sent, {
    accountEmail: "a@example.com",
    linked: [],
    pull: [{
      googleEventId: "g1", localId: "e1", title: "Google title",
      start: sent[0].start, durationMinutes: 60, allDay: false,
      cancelled: false, googleSyncedHash: "abc",
    }],
  }, () => "new-id");
  assert.equal(merged.events[0].title, "Edited while syncing");
  assert.equal(merged.keptLocalEdits, 1);

  const dupes = [
    localEvent({ id: "a", googleEventId: "g1" }),
    localEvent({ id: "b", googleEventId: "g1" }),
  ];
  const deduped = mergeSyncResult(dupes, dupes, { accountEmail: "a@example.com", linked: [], pull: [] }, () => "x");
  assert.equal(deduped.events.length, 1);
});

test("push budget defers excess dirty pushes instead of timing out", () => {
  const locals = Array.from({ length: 10 }, (_, i) => localEvent({ id: `new-${i}` }));
  const result = plan(locals, [], { maxPushOps: 3 });
  assert.equal(result.pushCreate.length, 3);
  assert.equal(result.deferredPush.length, 7);
});

test("adopted orphan cancelled locally pushes cancellation, not resurrection", () => {
  const local = localEvent({ id: "e-orphan", cancelled: true });
  const result = plan([local], [remoteEvent({ googleEventId: "g-orphan", aeviaEventId: "e-orphan" })]);
  assert.equal(result.pull.length, 0);
  assert.equal(result.pushUpdate.length, 1);
});

test("legacy local cancellation wins over live remote on first new sync", () => {
  const local = localEvent({ googleEventId: "g1", cancelled: true }); // no hash yet
  const result = plan([local], [remoteEvent({})]);
  assert.equal(result.pull.length, 0);
  assert.equal(result.pushUpdate.length, 1);
});

test("dirty cancellation outside the window stamps clean instead of retrying", () => {
  const base = localEvent({ googleEventId: "g1", start: "2026-10-01T09:00:00.000Z" });
  const local = { ...base, cancelled: true, googleSyncedHash: syncHash(base) };
  const result = plan([local], []);
  assert.equal(result.pull.length, 1);
  assert.equal(result.pull[0].cancelled, true);
  assert.equal(result.pull[0].googleSyncedHash, syncHash(local));
});

// ---------------------------------------------------------------------------
// Wave-3 lane B regressions (wave-2 QA P1 #4 + ICS/GCal cluster).
// ---------------------------------------------------------------------------

test("two-sync: edit kept during sync pushes on the NEXT sync (P1 #4)", () => {
  const base = localEvent({ googleEventId: "g1", googleAccountEmail: "a@example.com" });
  base.googleSyncedHash = syncHash(base);
  const remoteNow = remoteEvent({ title: "Google rename", updated: "2027-01-15T10:00:00Z" });
  // Sync 1: the user edits the event while the pull is in flight.
  const edited = [{ ...base, title: "Edited while syncing" }];
  const merged = mergeSyncResult(edited, [base], {
    accountEmail: "a@example.com",
    linked: [],
    pull: [{
      googleEventId: "g1", localId: "e1", title: remoteNow.title,
      start: remoteNow.start, durationMinutes: 60, allDay: false,
      cancelled: false, googleSyncedHash: syncHash(remoteNow),
      googleUpdatedAt: remoteNow.updated,
    }],
  }, () => "new-id");
  assert.equal(merged.keptLocalEdits, 1);
  assert.equal(merged.events[0].title, "Edited while syncing");
  // The merge advanced the baseline to the pulled remote hash, so the kept
  // edit is local-only dirty...
  assert.equal(merged.events[0].googleSyncedHash, syncHash(remoteNow));
  assert.equal(isLocallyDirty(merged.events[0]), true);
  // ...and sync 2 pushes it instead of seeing both-changed and letting
  // Google silently overwrite the "kept" edit.
  const second = plan(merged.events, [remoteNow]);
  assert.deepEqual(second.pushUpdate.map((entry) => entry.local.id), ["e1"]);
  assert.equal(second.pull.length, 0);
  assert.equal(second.conflicts.length, 0);
});

test("cancelled remote without start/summary keeps local title and start", () => {
  const synced = localEvent({ googleEventId: "g1", title: "Dentist", start: "2027-01-20T09:00:00.000Z" });
  synced.googleSyncedHash = syncHash(synced);
  // The route's placeholder for a start-less cancelled instance (its real
  // start lives in originalStartTime): start = now, title "Untitled event".
  const cancelledRemote = remoteEvent({
    cancelled: true, title: "Untitled event",
    start: "2027-01-15T12:00:00.000Z", durationMinutes: 60,
    updated: "2027-01-15T11:00:00Z",
  });
  const result = plan([synced], [cancelledRemote]);
  assert.equal(result.pull.length, 1);
  assert.equal(result.pull[0].cancelled, true);
  assert.equal(result.pull[0].title, "Dentist");
  assert.equal(result.pull[0].start, "2027-01-20T09:00:00.000Z");
  const merged = mergeSyncResult([synced], [synced], {
    accountEmail: "a@example.com", linked: [], pull: result.pull,
  }, () => "new-id");
  assert.equal(merged.events[0].title, "Dentist");
  assert.equal(merged.events[0].start, "2027-01-20T09:00:00.000Z");
  assert.equal(merged.events[0].cancelled, true);
  assert.equal(merged.cancelledCount, 1);
  assert.equal(isLocallyDirty(merged.events[0]), false); // lands clean, no phantom push
});

test("cancelled-local absent from a TRUNCATED pull is not stamped clean", () => {
  const base = localEvent({ googleEventId: "g1", start: "2026-10-01T09:00:00.000Z" });
  const local = { ...base, cancelled: true, googleSyncedHash: syncHash(base) };
  // Absence in a truncated pull proves nothing: no stamp, stays dirty, and
  // the still-live remote event cannot resurrect via a later re-import.
  assert.equal(plan([local], [], { pullComplete: false }).pull.length, 0);
  assert.equal(isLocallyDirty(local), true);
  // A complete pull still settles it.
  assert.equal(plan([local], [], { pullComplete: true }).pull.length, 1);
});

test("push budget spends on cancellation updates before creates", () => {
  const creates = Array.from({ length: 3 }, (_, i) =>
    localEvent({ id: `new-${i}`, start: `2027-01-2${i}T09:00:00.000Z` }));
  const cancelBase = localEvent({ id: "cancel-me", googleEventId: "g-cancel", start: "2027-01-25T09:00:00.000Z" });
  const cancellation = { ...cancelBase, cancelled: true, googleSyncedHash: syncHash(cancelBase) };
  const result = plan(
    [...creates, cancellation],
    [remoteEvent({ googleEventId: "g-cancel", start: "2027-01-25T09:00:00.000Z" })],
    { maxPushOps: 1 },
  );
  assert.equal(result.pushCreate.length, 0);
  assert.deepEqual(result.pushUpdate.map((entry) => entry.local.id), ["cancel-me"]);
  assert.equal(result.deferredPush.length, 3);
});

const dedupeItem = (icsUid: string): IcsImportItem => ({
  title: "Standup", date: "2027-01-04", startTime: "09:00",
  durationMinutes: 30, kind: "meeting", confidence: 1, needsReview: false, icsUid,
});

test("modal selection: in-file duplicate keeps exactly one copy selected", () => {
  const marked = markIcsImportSelection(
    [dedupeItem("uid-1|at:2027-01-04T09:00"), dedupeItem("uid-1|at:2027-01-04T09:00")],
    [],
  );
  assert.deepEqual(marked.map((entry) => entry.alreadyImported), [false, true]);
  assert.deepEqual(marked.map((entry) => entry.selected), [true, false]);
});

test("content-key dedupe does not suppress distinct events with different UIDs", () => {
  const existing = [{
    icsUid: "uid-a|at:2027-01-04T09:00", title: "Standup",
    start: new Date("2027-01-04T09:00:00").toISOString(), durationMinutes: 30,
  }];
  // Same title/date/time/duration, different UID: a distinct event.
  const distinct = partitionAlreadyImported([dedupeItem("uid-b|at:2027-01-04T09:00")], existing);
  assert.equal(distinct.fresh.length, 1);
  assert.equal(distinct.alreadyImported.length, 0);
  // The same UID still dedupes by identity.
  assert.equal(partitionAlreadyImported([dedupeItem("uid-a|at:2027-01-04T09:00")], existing).fresh.length, 0);
});
