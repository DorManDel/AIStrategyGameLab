// Two small site-wide dialogs:
//  - Report: a button on every page that sends a bug report or an idea to the collector (optional: the replay of
//    the current Playground game, so the case can be replayed turn by turn).
//  - Consent: shown once, asks whether finished games may be shared to train the models (the same setting as
//    "Share finished games" in the Playground and Autoplay; it can be changed there at any time).

import { icon, esc } from './dom.js';
import { sendFeedback, sharing, setSharing } from '../core/collect.js';

const CONSENT_SEEN = 'asgl.consent.seen.v1';

export function initFeedback(app) {
  const btn = document.createElement('button');
  btn.className = 'btn fb-fab'; btn.id = 'fb-open';
  btn.innerHTML = `${icon('flag')}<span>Report a bug / idea</span>`;
  btn.setAttribute('data-tip', 'Found a bug or have an idea? Send it in two lines.');
  document.body.appendChild(btn);

  const dlg = document.createElement('dialog');
  dlg.className = 'glass fb-dlg';
  document.body.appendChild(dlg);
  const page = () => (location.hash.slice(1) || 'playground').replace(/[^a-z0-9-]/g, '').slice(0, 30);

  function open() {
    const canReplay = typeof app.currentReplayCode === 'function' && page() === 'playground';
    dlg.innerHTML = `<form method="dialog" class="stack" id="fb-form">
      <h3 style="margin:0">${icon('flag')} Report a bug or suggest an idea</h3>
      <div class="row" style="gap:12px">
        <label class="small"><input type="radio" name="fb-type" value="bug" checked> Bug</label>
        <label class="small"><input type="radio" name="fb-type" value="idea"> Idea / addition</label>
        <label class="small"><input type="radio" name="fb-type" value="other"> Other</label>
      </div>
      <textarea class="input" id="fb-text" rows="5" maxlength="2000" placeholder="What happened, or what would you like? For a bug: what you did, what you expected, what you saw (and the turn number)." required></textarea>
      ${canReplay ? `<label class="small"><input type="checkbox" id="fb-replay" checked> Attach the current game (replay), so it can be replayed turn by turn</label>` : ''}
      <p class="tiny dim" style="margin:0">Sent to the project's server with the page name (${esc(page())}). No account, no e-mail.</p>
      <div class="row" style="gap:8px;justify-content:flex-end"><span class="small" id="fb-status"></span>
        <button class="btn" value="cancel" formnovalidate>Close</button><button class="btn primary" id="fb-send" value="send">Send</button></div>
    </form>`;
    dlg.showModal();
    dlg.querySelector('#fb-text').focus();
  }
  btn.addEventListener('click', open);
  dlg.addEventListener('click', async e => {
    if (e.target.id !== 'fb-send') return;
    e.preventDefault();
    const text = dlg.querySelector('#fb-text').value.trim(), status = dlg.querySelector('#fb-status');
    if (text.length < 3) { status.textContent = 'Please write a few words.'; return; }
    const type = dlg.querySelector('input[name="fb-type"]:checked').value;
    const replay = dlg.querySelector('#fb-replay')?.checked ? await app.currentReplayCode().catch(() => null) : null;
    e.target.disabled = true; status.textContent = 'Sending…';
    const r = await sendFeedback({ type, text, page: page(), replay });
    if (r.ok) { status.innerHTML = `<span style="color:var(--good)">Thanks! Sent as #${r.id}.</span>`; setTimeout(() => dlg.close(), 1400); }
    else { status.innerHTML = `<span style="color:var(--bad)">Not sent (${esc(r.error)}). Try again later.</span>`; e.target.disabled = false; }
  });

  // ---- one-time consent for sharing finished games
  let seen = false;
  try { seen = localStorage.getItem(CONSENT_SEEN) === '1'; } catch { seen = true; }
  if (!seen && !/[?&](replay|welcome)=?/.test(location.search)) {
    const c = document.createElement('dialog');
    c.className = 'glass fb-dlg';
    c.innerHTML = `<form method="dialog" class="stack">
      <h3 style="margin:0">${icon('cpu')} Help train the models?</h3>
      <p class="small" style="margin:0">With your permission, every game you finish here (against a bot, a model or friends) is sent to the project's server as a <b>replay</b>: the map seed and the moves, nothing else. The nightly training learns from these games, and the models also learn to play like the people who play here.</p>
      <p class="tiny dim" style="margin:0">No account, no e-mail, no IP address is stored; a random id made by this browser groups your games. You can turn this off any time ("Share finished games" in the Playground or Autoplay).</p>
      <div class="row" style="gap:8px;justify-content:flex-end">
        <button class="btn" value="no">No, thanks</button><button class="btn primary" value="yes">Yes, share my games</button></div>
    </form>`;
    document.body.appendChild(c);
    c.addEventListener('close', () => {
      try { localStorage.setItem(CONSENT_SEEN, '1'); } catch { /* storage unavailable */ }
      if (c.returnValue === 'yes') setSharing(true); else if (c.returnValue === 'no' && !sharing()) setSharing(false);
      app.bus?.emit?.('sharing');
      c.remove();
    });
    const tryShow = () => (document.querySelector('dialog[open], .welcome, .tut-card') ? setTimeout(tryShow, 2000) : c.showModal());
    setTimeout(tryShow, 1500);
  }
}
