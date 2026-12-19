import { html, get, taka, ring, pill, date, label } from '../ui.js';

const SEV = { critical: 'bad', warning: 'warn', ok: 'ok', info: 'info' };

export async function render(el, { id }) {
  const r = await get(`/api/properties/${id}/report`);
  const p = r.property;
  el.innerHTML = String(html`
    <a href="#/property/${id}" class="small">← Back to listing</a>
    <div class="page-head mt">
      <div><div class="kicker">Dolil Report ${r.unlocked ? '' : '· Preview'}</div><h1>${p.title}</h1>
      <div class="muted">${p.area}, ${p.city} · ${label(p.property_type)} · ${p.size_sqft ? `${p.size_sqft.toLocaleString()} sft` : ''} · ${taka(p.price)}</div></div>
      <div style="display:flex;gap:12px;align-items:center">${ring(p.trust_score)}<div class="small muted">Trust Score<br>Verified ${date(p.verified_at)}</div></div>
    </div>
    ${!r.unlocked ? html`<div class="notice info">This is a preview. It shows which documents were checked and their outcome. Unlock the full report (${taka(r.price)}) on the listing page to see extracted details and the trust team's findings.</div>` : ''}
    ${r.unlocked && r.summary ? html`<div class="card"><h3>Trust team summary</h3><p class="mt" style="white-space:pre-wrap">${r.summary}</p></div>` : ''}

    <div class="card">
      <h3>Documents checked</h3>
      ${r.documents.map((d) => html`
        <div class="card" style="margin-top:12px;background:#fbfaf6">
          <div style="display:flex;justify-content:space-between;gap:10px"><div><h4>${d.name}</h4><span class="tiny muted">${d.category || ''}</span></div>${pill(d.status)}</div>
          ${r.unlocked && d.extracted && d.extracted.length ? html`<dl class="kv mt">${d.extracted.map((f) => html`<dt>${f.label}</dt><dd class="bn">${f.value}${f.corrected_by_reviewer ? html` <span class="tiny muted">(checked by reviewer)</span>` : ''}</dd>`)}</dl>` : ''}
          ${!r.unlocked && d.includes && d.includes.length ? html`<p class="tiny muted mt">Full report includes: ${d.includes.join(', ')}</p>` : ''}
        </div>`)}
    </div>

    <div class="card">
      <h3>Findings</h3>
      ${r.unlocked ? (r.findings.length ? r.findings.map((f) => html`
        <div class="finding sev-${f.severity}"><div style="display:flex;justify-content:space-between;gap:8px"><b>${f.title}</b><span class="pill ${SEV[f.severity]}">${f.severity}</span></div>
        ${f.document_type ? html`<div class="tiny muted">${f.document_type}</div>` : ''}${f.detail ? html`<p class="small mt" style="white-space:pre-wrap">${f.detail}</p>` : ''}</div>`)
        : html`<p class="small muted">No findings were recorded.</p>`)
        : html`<p class="small muted">${Object.keys(r.finding_counts).length ? Object.entries(r.finding_counts).map(([k, n]) => `${n} ${k}`).join(' · ') : 'No findings recorded'}. Details are in the full report.</p>`}
    </div>
    <p class="disclaimer">${r.disclaimer}</p>`);
}
