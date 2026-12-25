// "Unlock" box shared by the documents page and the AI report page: one payment unlocks both
// (notarized copies + full AI report). Uses the manual bKash / Nagad flow confirmed by an admin.
import { html, get, post, taka, pill, modal, busy, toast } from '../ui.js';

function payModal(purchase, instructions) {
  return modal({
    title: `Pay ${taka(purchase.amount)} to unlock this property's report`,
    body: html`${instructions
      ? html`<div class="notice info small mb"><b>How to pay ${taka(purchase.amount)}:</b><div style="white-space:pre-line">${instructions}</div></div>`
      : html`<div class="notice warn small mb">Payment details are not set up yet. Please contact JomirDalal before paying.</div>`}
      <p class="small muted mb">After paying, enter the transaction ID from your receipt. A JomirDalal admin checks it and unlocks the report and documents.</p>
      <div class="field"><label for="pm">Method</label><select id="pm" name="payment_method"><option value="bkash">bKash</option><option value="nagad">Nagad</option><option value="card">Card</option><option value="bank_transfer">Bank transfer</option></select></div>
      <div class="field"><label for="tx">Transaction ID</label><input id="tx" name="transaction_ref" required maxlength="100" placeholder="e.g. 9FX7Q2K1LM"></div>`,
    submitLabel: 'Submit payment',
    onSubmit: (v) => post(`/api/purchases/${purchase.id}/pay`, v),
  });
}

export async function unlockBox(box, id, { isBuyer, refresh, what }) {
  if (!box) return;
  if (!isBuyer) {
    box.innerHTML = String(html`<div class="notice info">Log in as a buyer to ${what}.
      <a href="#/login?next=${encodeURIComponent(location.hash)}">Log in</a></div>`);
    return;
  }
  const rep = await get(`/api/properties/${id}/report`).catch(() => null);
  if (!rep || rep.price == null) { box.innerHTML = String(html`<div class="notice info">The report for this property is being prepared.</div>`); return; }
  const pu = rep.purchase;
  box.innerHTML = String(html`<div class="notice gold">
    <div><b>Unlock for ${taka(rep.price)}</b> to ${what}.</div>
    <div class="btn-row mt">${!pu ? html`<button class="btn gold" data-buy>Unlock for ${taka(rep.price)}</button>`
      : pu.status === 'unpaid' ? html`<button class="btn gold" data-pay>Pay ${taka(pu.amount)}</button>`
        : html`${pill(pu.status)}<span class="small muted">We are confirming your payment. Everything unlocks as soon as it is confirmed.</span>`}</div></div>`);
  const buy = box.querySelector('[data-buy]');
  if (buy) buy.onclick = () => busy(buy, async () => {
    const { purchase } = await post(`/api/properties/${id}/report/purchase`);
    if (await payModal(purchase, rep.payment_instructions)) toast('Payment submitted. We will unlock it once it is confirmed.', 'success');
    refresh();
  });
  const pay = box.querySelector('[data-pay]');
  if (pay) pay.onclick = async () => { if (await payModal(pu, rep.payment_instructions)) { toast('Payment submitted', 'success'); refresh(); } };
}
