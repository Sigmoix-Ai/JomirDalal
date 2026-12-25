import { html, get, taka, ring, typeIcon, label } from '../ui.js';

export async function render(el, _p, { query }) {
  const types = ['flat', 'apartment', 'plot', 'house', 'duplex', 'commercial'];
  el.innerHTML = String(html`
    <section class="hero-mini">
      <div class="kicker">Document-verified flat marketplace · Bangladesh</div>
      <h1>Know the papers before you pay.</h1>
      <div class="bn-tag bn">দলিল বুঝে, তারপর কিনুন।</div>
      <p class="lead">Every listing here was checked paper by paper by a JomirDalal advocate before it went live. Each comes with notarized documents and an AI report.</p>
    </section>
    <form class="filters" id="filters">
      <input name="q" placeholder="Search area, e.g. Mirpur, Uttara, Dhanmondi" value="${query.get('q') || ''}">
      <select name="type"><option value="">All property types</option>${types.map((t) => html`<option value="${t}" ${query.get('type') === t ? 'selected' : ''}>${label(t)}</option>`)}</select>
      <input name="min_price" type="number" min="0" placeholder="Min price (Tk)" value="${query.get('min_price') || ''}">
      <input name="max_price" type="number" min="0" placeholder="Max price (Tk)" value="${query.get('max_price') || ''}">
      <button class="btn primary">Search</button>
    </form>
    <div id="results"><div class="loading">Loading listings…</div></div>`);

  el.querySelector('#filters').addEventListener('submit', (e) => {
    e.preventDefault();
    const qs = new URLSearchParams([...new FormData(e.target)].filter(([, v]) => v)).toString();
    location.hash = `#/${qs ? `?${qs}` : ''}`;
  });

  const qs = new URLSearchParams([...query].filter(([k, v]) => v && ['q', 'type', 'min_price', 'max_price'].includes(k))).toString();
  const { properties } = await get(`/api/properties${qs ? `?${qs}` : ''}`);
  el.querySelector('#results').innerHTML = String(properties.length ? html`
    <p class="small muted mb">${properties.length} verified ${properties.length === 1 ? 'listing' : 'listings'}</p>
    <div class="grid g3">${properties.map((p) => html`
      <a class="listing" href="#/property/${p.id}">
        <div class="img">${p.cover_url ? html`<img src="${p.cover_url}" alt="" loading="lazy">` : typeIcon(p.property_type)}</div>
        <div class="body">
          <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start">
            <div><h3>${p.title}</h3><div class="small muted">${p.area}, ${p.city}</div></div>
            ${ring(p.trust_score, 52)}
          </div>
          <div class="price">${taka(p.price)}</div>
          <div class="small muted">${label(p.property_type)} · ${p.size_sqft ? `${p.size_sqft.toLocaleString()} sq ft` : ''}${p.carpet_area_sqft ? ` (${p.carpet_area_sqft.toLocaleString()} carpet)` : ''}${p.bedrooms ? ` · ${p.bedrooms} bed` : ''}${p.has_parking ? ' · 🚗 parking' : ''}</div>
          <div><span class="pill ok">✓ ${p.verified_docs} papers verified</span></div>
        </div>
      </a>`)}</div>`
    : html`<div class="empty">No verified listings match your search yet.<br><span class="small">Listings appear here only after an advocate has verified their papers.</span></div>`);
}
