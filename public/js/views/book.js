// Book an appointment: pick a realtor, then a day on the month calendar and a time.
// Green = free to book, red = already booked, grey = the realtor doesn't work then. Times are Bangladesh time.
import { html, get, post, modal, toast, dhaka, dhakaDay, dhakaTime } from '../ui.js';

const OFF = 6 * 3600e3; // Asia/Dhaka is UTC+6 all year
const initials = (n) => n.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
const dayKey = (ms) => new Date(ms + OFF).toISOString().slice(0, 10);          // YYYY-MM-DD in Dhaka
const keyMs = (key) => Date.parse(`${key}T00:00:00Z`);                          // the key's date as a UTC midnight
const addDays = (key, n) => new Date(keyMs(key) + n * 864e5).toISOString().slice(0, 10);
const monthOf = (key) => key.slice(0, 7);                                         // YYYY-MM
const shiftMonth = (ym, n) => { const d = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const monthName = (ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// { 'YYYY-MM-DD': [{ iso, free }] } for one realtor, sorted by time.
function slotsByDay(r) {
  const days = new Map();
  for (const [iso, free] of [...r.slots.map((s) => [s, true]), ...(r.booked || []).map((s) => [s, false])]) {
    const k = dayKey(Date.parse(iso));
    if (!days.has(k)) days.set(k, []);
    days.get(k).push({ iso, free });
  }
  for (const list of days.values()) list.sort((a, b) => a.iso.localeCompare(b.iso));
  return days;
}

export async function render(el, { id }, { state }) {
  const d = await get(`/api/properties/${id}/realtors`);
  const isBuyer = state.user && state.user.role === 'buyer';
  const today = dayKey(Date.now());
  const last = addDays(today, (d.days_ahead || 14) - 1);
  let chosen = d.realtors.find((r) => r.slots.length) || d.realtors[0];
  let days; let selected; let month;

  const pickRealtor = (r) => {
    chosen = r;
    days = r ? slotsByDay(r) : new Map();
    selected = [...days.keys()].sort().find((k) => days.get(k).some((s) => s.free)) || null;
    month = monthOf(selected || today);
  };
  pickRealtor(chosen);

  const dayState = (k) => {
    if (k < today || k > last || !days.has(k)) return 'off';
    return days.get(k).some((s) => s.free) ? 'free' : 'full';
  };

  const calendar = () => {
    const first = `${month}-01`;
    const lead = new Date(keyMs(first)).getUTCDay();
    const inMonth = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate();
    const cells = [...Array(lead).fill(null), ...Array.from({ length: inMonth }, (_, i) => addDays(first, i))];
    return html`<div class="cal">
      <div class="cal-head">
        <button class="btn ghost sm" data-month="-1" ${month <= monthOf(today) ? 'disabled' : ''} aria-label="Previous month">‹</button>
        <b>${monthName(month)}</b>
        <button class="btn ghost sm" data-month="1" ${month >= monthOf(last) ? 'disabled' : ''} aria-label="Next month">›</button>
      </div>
      <div class="cal-grid">
        ${WEEK.map((w) => html`<div class="cal-dow">${w}</div>`)}
        ${cells.map((k) => {
          if (!k) return html`<div></div>`;
          const st = dayState(k);
          const n = st === 'off' ? 0 : days.get(k).filter((s) => s.free).length;
          const tip = st === 'free' ? `${n} free time${n === 1 ? '' : 's'}` : st === 'full' ? 'Fully booked' : 'Not available';
          return html`<button class="cal-day ${st} ${k === selected ? 'sel' : ''} ${k === today ? 'today' : ''}" data-day="${k}"
            ${st === 'off' ? 'disabled' : ''} title="${tip}" aria-label="${k}: ${tip}">${Number(k.slice(8))}</button>`;
        })}
      </div>
      <div class="cal-legend tiny"><span><i class="dot free"></i>Available</span><span><i class="dot full"></i>Booked</span><span><i class="dot off"></i>Not available</span></div>
    </div>`;
  };

  const times = () => {
    if (!selected) return html`<p class="muted">${chosen.name} has no free time in the next ${d.days_ahead || 14} days. Try another realtor.</p>`;
    const list = days.get(selected) || [];
    const free = list.filter((s) => s.free).length;
    return html`<div class="small"><b>${dhakaDay(list[0].iso)}</b></div>
      <div class="tiny muted mb">${free ? `${free} of ${list.length} times free` : 'Every time on this day is booked'} · ${chosen.slot_minutes}-minute visits</div>
      <div class="slots">${list.map((s) => (s.free
        ? html`<button class="slot free" data-slot="${s.iso}" ${isBuyer ? '' : 'disabled'}>${dhakaTime(s.iso)}</button>`
        : html`<button class="slot booked" disabled title="Already booked">${dhakaTime(s.iso)}</button>`))}</div>`;
  };

  const draw = () => {
    el.innerHTML = String(html`
      <a href="#/property/${id}" class="small">← ${d.property.title}</a>
      <div class="page-head mt"><div><div class="kicker">Book an appointment</div><h1>Visit with a realtor</h1>
        <p class="lead">Choose a realtor, then a green day and a free time. The realtor confirms and shows you the flat. Your phone number is shared only with the realtor you book, after they confirm. Times are Bangladesh time.</p></div></div>
      ${!isBuyer ? html`<div class="notice info">Log in as a buyer to book. <a href="#/login?next=${encodeURIComponent(location.hash)}">Log in</a></div>` : ''}
      ${d.realtors.length ? html`
      <div class="realtors">${d.realtors.map((r) => html`
        <button class="realtor ${chosen && chosen.id === r.id ? 'sel' : ''}" data-r="${r.id}">
          ${r.photo_url ? html`<img src="${r.photo_url}" alt="">` : html`<span class="avatar">${initials(r.name)}</span>`}
          <span class="who"><b>${r.name}</b>
            <span class="scores"><span title="Visits shown">👁 ${r.showings} showed</span><span title="Deals closed">🤝 ${r.sales} sold</span></span>
            <span class="tiny muted">${r.slots.length ? `${r.slots.length} free times in the next 2 weeks` : 'No free times right now'}</span></span>
        </button>`)}</div>
      ${chosen ? html`<div class="card mt">
        <h3>${chosen.name}</h3>${chosen.bio ? html`<p class="small muted mb">${chosen.bio}</p>` : ''}
        <div class="cal-wrap">${calendar()}<div class="cal-times">${times()}</div></div>
      </div>` : ''}` : html`<div class="empty">No realtors are taking appointments right now.</div>`}`);

    el.querySelectorAll('[data-r]').forEach((b) => { b.onclick = () => { pickRealtor(d.realtors.find((r) => r.id === Number(b.dataset.r))); draw(); }; });
    el.querySelectorAll('[data-month]').forEach((b) => { b.onclick = () => { month = shiftMonth(month, Number(b.dataset.month)); draw(); }; });
    el.querySelectorAll('[data-day]').forEach((b) => { b.onclick = () => { selected = b.dataset.day; draw(); }; });
    el.querySelectorAll('[data-slot]').forEach((b) => { b.onclick = async () => {
      const ok = await modal({
        title: 'Confirm your appointment', submitLabel: 'Book',
        body: html`<p><b>${dhaka(b.dataset.slot, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}</b> with ${chosen.name}</p>
          <p class="small muted mb">${d.property.title}, ${d.property.area}</p>
          <div class="field"><label for="msg">Message for the realtor (optional)</label><textarea id="msg" name="message" maxlength="1000"></textarea></div>`,
        onSubmit: (v) => post(`/api/properties/${id}/appointments`, { realtor_id: chosen.id, start: b.dataset.slot, message: v.message }),
      });
      if (ok) { toast('Booked. The realtor will confirm it shortly.', 'success'); location.hash = '#/buyer'; }
    }; });
  };
  draw();
}
