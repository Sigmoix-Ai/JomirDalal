// Flat details (workflow v2): the details buyers asked for, plus three actions:
// See documents · See AI report · Book an appointment.
import { html, get, taka, ring, pill, visitPill, visitWhen, fullAddress, label, date, sqft, yesNo, typeIcon } from '../ui.js';

export async function render(el, { id }, { state }) {
  const d = await get(`/api/properties/${id}`);
  const p = d.property;
  const user = state.user;
  const isBuyer = user && user.role === 'buyer';
  const isPlot = p.property_type === 'plot';
  const verified = d.verification.filter((v) => v.status === 'verified').length;
  const notarized = d.verification.filter((v) => v.notarized).length;
  const upcoming = (d.visits || []).filter((v) => ['requested', 'approved'].includes(v.status));

  el.innerHTML = String(html`
    <a href="#/" class="small">← All listings</a>
    ${!p.is_published ? html`<div class="notice warn mt">This listing is not public. You can see it because you own it or are on the JomirDalal team.</div>` : ''}
    <div class="page-head mt">
      <div><div class="kicker">${label(p.property_type)} · ${p.area}</div><h1>${p.title}</h1>
        <div class="muted">${fullAddress(p)}</div></div>
      <div style="text-align:right"><div class="price" style="font-size:28px">${taka(p.price)}</div>
        ${p.status === 'approved' ? html`<span class="pill ok">✓ Papers verified by an advocate</span>` : pill(p.status)}</div>
    </div>

    ${d.images.length ? html`<div class="gallery"><img src="${d.images[0].url}" alt="">
      <div class="side">${d.images.slice(1, 3).map((i) => html`<img src="${i.url}" alt="">`)}</div></div>` : html`<div class="listing"><div class="img" style="height:220px">${typeIcon(p.property_type)}</div></div>`}

    <div class="grid mt2" style="grid-template-columns:1.4fr 1fr">
      <div>
        <div class="card">
          <h3>Flat details</h3>
          <div class="facts mt">
            <div><span>Square feet</span><b>${sqft(p.size_sqft)}</b></div>
            <div><span>Price</span><b>${taka(p.price)}</b></div>
            ${isPlot ? '' : html`
              <div><span>Carpet area</span><b>${sqft(p.carpet_area_sqft)}</b></div>
              <div><span>Actual livable</span><b>${sqft(p.livable_area_sqft)}</b></div>
              <div><span>Parking</span><b>${yesNo(p.has_parking)}</b></div>`}
          </div>
          <dl class="kv mt">
            ${p.bedrooms != null ? html`<dt>Bedrooms</dt><dd>${p.bedrooms}</dd>` : ''}
            ${p.bathrooms != null ? html`<dt>Bathrooms</dt><dd>${p.bathrooms}</dd>` : ''}
            ${p.floor != null ? html`<dt>Floor</dt><dd>${p.floor}</dd>` : ''}
            <dt>Verified on</dt><dd>${date(p.decided_at) || '—'}</dd>
          </dl>
          ${p.description ? html`<p class="mt" style="white-space:pre-wrap">${p.description}</p>` : ''}
        </div>

        <div class="actions mt">
          <a class="action" href="#/property/${id}/documents">
            <span class="ic">📄</span><b>See documents</b>
            <span class="small muted">${verified} of ${d.verification.length} papers verified · ${notarized} notarized</span></a>
          <a class="action" href="#/report/${id}">
            <span class="ic">✨</span><b>See AI report</b>
            <span class="small muted">${d.ai_report_status === 'ready' ? 'Summary, cross-checks and red flags' : 'Being prepared'}</span></a>
          <a class="action" href="#/property/${id}/book">
            <span class="ic">📅</span><b>Book an appointment</b>
            <span class="small muted">Pick a realtor and a free time</span></a>
        </div>
      </div>
      <div>
        <div class="card" style="display:flex;gap:16px;align-items:center">
          ${ring(p.trust_score)}
          <div><h3>Trust Score</h3><p class="small muted">Set by the advocate from their check of each paper. Not a legal guarantee.</p></div>
        </div>
        ${isBuyer && upcoming.length ? html`<div class="card"><h3>Your appointment</h3>
          ${upcoming.map((v) => html`<div class="row"><span>${visitWhen(v)}<br><span class="tiny muted">with ${v.realtor_name || 'a realtor'}</span></span>${visitPill(v.status)}</div>`)}
          <a class="small" href="#/buyer">Manage in My appointments</a></div>` : ''}
        ${!user && p.is_published ? html`<div class="card"><p class="small">Log in as a buyer to open notarized documents, read the full AI report or book an appointment.</p>
          <a class="btn primary mt" href="#/login?next=${encodeURIComponent(`#/property/${id}`)}">Log in</a></div>` : ''}
      </div>
    </div>`);
}
