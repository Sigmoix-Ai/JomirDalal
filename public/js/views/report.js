// AI report: preview for everyone, full report once unlocked (or when the paywall is off).
import { html, get, taka, ring, pill, date, label, sqft, yesNo } from '../ui.js';
import { unlockBox } from './unlock.js';

const SEV = { high: 'bad', medium: 'warn', low: 'info' };
const CHECK = { match: ['ok', '✓ Match'], mismatch: ['bad', '✗ Mismatch'], unclear: ['warn', '? Unclear'] };
const FSEV = { critical: 'bad', warning: 'warn', ok: 'ok', info: 'info' };

export async function render(el, { id }, { state, refresh }) {
  const r = await get(`/api/properties/${id}/report`);
  const p = r.property;
  const a = r.ai;
  const rep = r.report;
  const isBuyer = state.user && state.user.role === 'buyer';
  el.innerHTML = String(html`
    <a href="#/property/${id}" class="small">← Back to listing</a>
    <div class="page-head mt">
      <div><div class="kicker">AI report ${r.unlocked ? '' : '· Preview'}</div><h1>${p.title}</h1>
      <div class="muted">${p.area}, ${p.city} · ${label(p.property_type)} · ${sqft(p.size_sqft)} · ${taka(p.price)}</div></div>
      <div style="display:flex;gap:12px;align-items:center">${ring(p.trust_score)}<div class="small muted">Trust Score<br>Verified ${date(p.verified_at)}</div></div>
    </div>

    ${a.status !== 'ready' ? html`<div class="notice info">${a.status === 'generating' ? 'The AI report is being generated. Check back in a minute.' : 'The AI report for this property is not ready yet.'}</div>`
      : html`<div class="card hero-card">
        <div class="kicker">${a.source === 'ai' ? '✨ AI summary' : 'Summary (generated without AI)'}</div>
        <h2 style="margin:4px 0 8px">${a.headline}</h2>
        ${!r.unlocked ? html`<div class="btn-row">${a.counts.red_flags ? html`<span class="pill bad">${a.counts.red_flags} red flag(s)</span>` : html`<span class="pill ok">No red flags</span>`}
          ${a.counts.mismatches ? html`<span class="pill bad">${a.counts.mismatches} mismatch(es) between papers</span>` : ''}
          <span class="pill info">${a.counts.key_facts} key facts</span></div>` : ''}
        ${rep ? html`<p class="mt" style="white-space:pre-wrap">${rep.summary_en}</p><p class="mt bn" style="white-space:pre-wrap">${rep.summary_bn}</p>` : ''}
        <p class="tiny muted mt">Generated ${date(a.generated_at, true)}${a.model ? ` · ${a.model}` : ''}${a.error ? html` · <span style="color:var(--amber)">${a.error}</span>` : ''}</p>
      </div>`}

    ${!r.unlocked ? html`<div id="unlock"></div>` : ''}

    ${rep ? html`
      <div class="grid g2 mt">
        <div class="card"><h3>Key facts</h3>
          ${rep.key_facts.length ? html`<dl class="kv mt">${rep.key_facts.map((f) => html`<dt>${f.label}</dt><dd class="bn">${f.value}<div class="tiny muted">${f.source}</div></dd>`)}</dl>` : html`<p class="small muted">None found.</p>`}
          <dl class="kv mt small"><dt>Carpet area</dt><dd>${sqft(p.carpet_area_sqft)}</dd><dt>Actual livable</dt><dd>${sqft(p.livable_area_sqft)}</dd><dt>Parking</dt><dd>${yesNo(p.has_parking)}</dd></dl>
        </div>
        <div class="card"><h3>Cross-checks between papers</h3>
          ${rep.cross_checks.length ? rep.cross_checks.map((c) => html`<div class="row" style="align-items:flex-start"><span><b>${c.item}</b><br><span class="small muted bn">${c.detail}</span></span><span class="pill ${CHECK[c.status][0]}">${CHECK[c.status][1]}</span></div>`)
            : html`<p class="small muted">There were not enough repeated details to compare.</p>`}
        </div>
      </div>
      <div class="card"><h3>Red flags</h3>
        ${rep.red_flags.length ? rep.red_flags.map((f) => html`<div class="finding sev-${f.severity === 'high' ? 'critical' : f.severity === 'medium' ? 'warning' : 'info'}">
          <div style="display:flex;justify-content:space-between;gap:8px"><b>${f.title}</b><span class="pill ${SEV[f.severity]}">${f.severity}</span></div>
          ${f.detail ? html`<p class="small mt bn">${f.detail}</p>` : ''}</div>`) : html`<p class="small muted">None.</p>`}
      </div>
      <div class="grid g2">
        <div class="card"><h3>Missing or unclear</h3>${rep.missing_or_unclear.length ? html`<ul class="list mt">${rep.missing_or_unclear.map((m) => html`<li>${m}</li>`)}</ul>` : html`<p class="small muted">Nothing.</p>`}</div>
        <div class="card"><h3>Ask before paying bayna</h3>${rep.buyer_questions.length ? html`<ul class="list mt">${rep.buyer_questions.map((q) => html`<li>${q}</li>`)}</ul>` : ''}</div>
      </div>` : ''}

    <div class="card">
      <h3>Papers and the advocate's decision</h3>
      ${r.documents.map((d) => html`<div class="row"><span>${d.name} <span class="tiny muted">${d.category || ''}</span></span>
        <span class="btn-row">${pill(d.status)}${d.notarized ? html`<span class="pill ok">Notarized</span>` : ''}</span></div>`)}
      <p class="small mt"><a href="#/property/${id}/documents">Open the notarized documents →</a></p>
    </div>

    ${r.unlocked && r.findings && r.findings.length ? html`<div class="card"><h3>Advocate's findings</h3>
      ${r.findings.map((f) => html`<div class="finding sev-${f.severity}"><div style="display:flex;justify-content:space-between;gap:8px"><b>${f.title}</b><span class="pill ${FSEV[f.severity]}">${f.severity}</span></div>
        ${f.document_type ? html`<div class="tiny muted">${f.document_type}</div>` : ''}${f.detail ? html`<p class="small mt" style="white-space:pre-wrap">${f.detail}</p>` : ''}</div>`)}</div>` : ''}
    ${r.unlocked && r.summary ? html`<div class="card"><h3>Advocate's note</h3><p class="mt" style="white-space:pre-wrap">${r.summary}</p></div>` : ''}
    <p class="disclaimer">${r.disclaimer}</p>`);
  if (!r.unlocked) unlockBox(el.querySelector('#unlock'), id, { isBuyer, refresh, what: 'read the full AI report and open the notarized documents' });
}
