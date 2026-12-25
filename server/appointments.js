// Realtor availability and bookable slots (Calendly-style). Times are planned in Asia/Dhaka (UTC+6,
// no daylight saving) and stored as UTC timestamps.
const { one, all } = require('./db');
const { HttpError, parseJSON } = require('./util');
const { DHAKA_OFFSET_MIN } = require('./services');

const OFF = DHAKA_OFFSET_MIN * 60000;
const DAYS_AHEAD = 14;
const MIN_NOTICE_MS = 2 * 3600e3;          // a slot must start at least 2 hours from now
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const ACTIVE = ['requested', 'approved'];  // statuses that hold a slot

const minutes = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

// Validates [{day, start, end}] from the realtor's profile form.
function cleanAvailability(list) {
  if (!Array.isArray(list)) throw new HttpError(400, 'Availability must be a list');
  if (list.length > 28) throw new HttpError(400, 'At most 28 time windows');
  const out = list.map((w, i) => {
    const day = Number(w && w.day);
    if (!Number.isInteger(day) || day < 0 || day > 6) throw new HttpError(400, `Window ${i + 1}: choose a day`);
    if (!HHMM.test(w.start) || !HHMM.test(w.end)) throw new HttpError(400, `Window ${i + 1}: times must be HH:MM`);
    if (minutes(w.start) >= minutes(w.end)) throw new HttpError(400, `Window ${i + 1}: the end time must be after the start time`);
    return { day, start: w.start, end: w.end };
  });
  for (let d = 0; d < 7; d++) {
    const ws = out.filter((w) => w.day === d).sort((a, b) => minutes(a.start) - minutes(b.start));
    for (let i = 1; i < ws.length; i++) if (minutes(ws[i].start) < minutes(ws[i - 1].end)) throw new HttpError(400, 'Two time windows on the same day overlap');
  }
  return out;
}

// The realtor's slot grid for the next DAYS_AHEAD days (ISO strings, UTC): `free` slots can be booked,
// `booked` slots are taken by another active appointment. Slots closer than MIN_NOTICE_MS are left out.
function slotGrid(profile, booked, now = Date.now()) {
  const len = profile.slot_minutes * 60000;
  const avail = parseJSON(profile.availability, []);
  const local = new Date(now + OFF);
  const free = [];
  const taken = [];
  for (let i = 0; i < DAYS_AHEAD; i++) {
    const dayUtcMidnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + i);
    const dow = new Date(dayUtcMidnight).getUTCDay();
    for (const w of avail.filter((a) => a.day === dow).sort((a, b) => minutes(a.start) - minutes(b.start))) {
      const end = dayUtcMidnight + minutes(w.end) * 60000 - OFF;
      for (let t = dayUtcMidnight + minutes(w.start) * 60000 - OFF; t + len <= end; t += len) {
        if (t < now + MIN_NOTICE_MS) continue;
        (booked.some((b) => t < b.end && b.start < t + len) ? taken : free).push(new Date(t).toISOString());
      }
    }
  }
  return { free, booked: taken };
}
const freeSlots = (profile, booked, now) => slotGrid(profile, booked, now).free;

async function bookedFor(realtorId) {
  const rows = await all(`SELECT scheduled_at, COALESCE(duration_minutes, 60) AS mins FROM visit_requests
                           WHERE realtor_id = ? AND status = ANY(?::text[]) AND scheduled_at > now() - interval '1 day'`, realtorId, ACTIVE);
  return rows.map((r) => { const s = new Date(r.scheduled_at).getTime(); return { start: s, end: s + r.mins * 60000 }; });
}

// Public realtor card: name, photo, bio and the two scores from the drawing ("showed" and "sale").
const CARD_SQL = `SELECT u.id, u.name, rp.bio, rp.slot_minutes, rp.availability, rp.photo_storage_key IS NOT NULL AS has_photo,
                         (SELECT COUNT(*) FROM visit_requests v WHERE v.realtor_id = u.id AND v.status = 'completed') AS showings,
                         (SELECT COUNT(*) FROM realtor_leads l WHERE l.realtor_id = u.id AND l.status = 'closed') AS sales
                    FROM users u JOIN realtor_profiles rp ON rp.user_id = u.id
                   WHERE u.role = 'realtor' AND u.is_active`;
const card = (r) => ({
  id: r.id, name: r.name, bio: r.bio, slot_minutes: r.slot_minutes, showings: r.showings, sales: r.sales,
  photo_url: r.has_photo ? `/api/realtors/${r.id}/photo` : null,
});

async function listedRealtors() {
  const rows = await all(`${CARD_SQL} AND rp.is_listed ORDER BY sales DESC, showings DESC, u.name`);
  return Promise.all(rows.map(async (r) => {
    const grid = slotGrid(r, await bookedFor(r.id));
    return { ...card(r), slots: grid.free, booked: grid.booked };
  }));
}

async function realtorCard(realtorId) {
  const r = await one(`${CARD_SQL} AND u.id = ?`, realtorId);
  return r && card(r);
}

// Checks (under the caller's per-realtor lock) that `startIso` is still a free slot. Returns the profile.
async function assertBookable(realtorId, startIso) {
  const profile = await one(`SELECT rp.* FROM realtor_profiles rp JOIN users u ON u.id = rp.user_id
                              WHERE rp.user_id = ? AND rp.is_listed AND u.role = 'realtor' AND u.is_active`, realtorId);
  if (!profile) throw new HttpError(400, 'This realtor is not taking appointments');
  const t = Date.parse(startIso);
  if (Number.isNaN(t)) throw new HttpError(400, 'Choose a time slot');
  const iso = new Date(t).toISOString();
  if (!freeSlots(profile, await bookedFor(realtorId)).includes(iso)) throw new HttpError(409, 'That slot is no longer available. Pick another time.');
  return { profile, iso };
}

// "2026-12-28" and "11:30" in Dhaka time, for display and the legacy preferred_date/time columns.
function dhakaParts(iso) {
  const d = new Date(Date.parse(iso) + OFF).toISOString();
  return { date: d.slice(0, 10), time: d.slice(11, 16) };
}

module.exports = { cleanAvailability, freeSlots, slotGrid, DAYS_AHEAD, listedRealtors, realtorCard, assertBookable, dhakaParts, ACTIVE };
