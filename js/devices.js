/** Personal device ecosystem: registration, naming, removal, short-lived pairing codes. */
import * as api from './api.js';
import * as cloud from './cloud.js';
import { isSignedIn, userId } from './auth.js';
import { getPref, setPref, getClientId } from './config.js';

function defaultDeviceName(type) {
  const ua = navigator.userAgent || '';
  const model = (ua.match(/\(([^;)]+)[;)]/) || [])[1] || '';
  const short = model.split(';').pop().trim().slice(0, 28);
  return short || (type === 'tablet' ? 'Educational Tablet' : 'My Phone');
}

export async function registerThisDevice(forcedName = null, forcedType = null) {
  if (!isSignedIn() || !await cloud.canSync()) return null;
  const clientId = getClientId();
  const type = forcedType || getPref('deviceType') || 'phone';
  const name = (forcedName || getPref('deviceName') || defaultDeviceName(type)).trim().slice(0, 60);
  if (!getPref('deviceName')) setPref('deviceName', name);
  const row = {
    id: clientId,
    user_id: userId(),
    device_name: name,
    device_type: type,
    last_seen: new Date().toISOString()
  };
  await api.dbUpsert('devices', row, 'id');
  return row;
}

export async function listDevices() {
  if (!isSignedIn() || !await cloud.canSync()) return [];
  return api.dbSelect('devices', 'select=*&order=last_seen.desc');
}

export async function renameDevice(id, name) {
  const clean = String(name || '').trim().slice(0, 60);
  if (!clean) throw new Error('Empty name');
  await api.dbUpdate('devices', `id=eq.${encodeURIComponent(id)}`, { device_name: clean, last_seen: new Date().toISOString() });
  if (id === getClientId()) setPref('deviceName', clean);
}

export async function removeDevice(id) {
  await api.dbDelete('devices', `id=eq.${encodeURIComponent(id)}`);
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function randomCode(len = 6) {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

export async function generatePairingCode() {
  if (!isSignedIn() || !await cloud.canSync()) throw new Error('Sign in and connect first');
  const code = randomCode(6);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  await api.dbInsert('pairing_codes', {
    code, user_id: userId(), device_type: getPref('deviceType') || 'phone',
    expires_at: expiresAt, used_at: null, created_at: new Date().toISOString()
  });
  return { code, expiresAt };
}

/** Enforces same-account ownership server-side via SECURITY DEFINER RPC. */
export async function redeemPairingCode(code, deviceName, deviceType) {
  const clean = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length < 6) throw new Error('Invalid code');
  const rows = await api.rpc('redeem_pairing_code', {
    p_code: clean,
    p_device_name: String(deviceName || '').trim().slice(0, 60) || defaultDeviceName(deviceType),
    p_device_type: deviceType === 'tablet' ? 'tablet' : 'phone',
    p_client_id: getClientId()
  });
  if (!rows || !rows.length) throw new Error('Invalid, expired or already used code');
  if (deviceName) setPref('deviceName', deviceName);
  return rows[0];
}

/* ---------------- Devices screen ---------------- */
export async function renderDevices(root, ctx) {
  const { t } = await import('./i18n.js');
  const { esc, ico, toast, showModal, closeModal, confirmDialog, renderEmpty, relativeTime } = await import('./ui.js');
  const devices = await listDevices();
  const myId = getClientId();
  const myType = getPref('deviceType') || 'phone';

  root.innerHTML = `
    <section class="view">
      <h1 class="view-title">${esc(t('devicesTitle'))}</h1>
      <p class="view-sub">${esc(t('devicesSub'))}</p>

      <div class="card mb-2">
        <div class="row-between wrap mb-2">
          <div><strong>${esc(t('thisDevice'))}</strong><div class="small muted">${esc(getPref('deviceName') || '')}</div></div>
          <span class="badge synced">${esc(myType === 'tablet' ? t('tablet') : t('phone'))}</span>
        </div>
        <div class="grid-2">
          <div class="field"><label>${esc(t('deviceName'))}</label><input class="input" id="d-my-name" value="${esc(getPref('deviceName') || '')}"></div>
          <div class="field"><label>${esc(t('deviceType'))}</label><select class="select" id="d-my-type">
            <option value="phone" ${myType === 'phone' ? 'selected' : ''}>${esc(t('phone'))}</option>
            <option value="tablet" ${myType === 'tablet' ? 'selected' : ''}>${esc(t('tablet'))}</option>
          </select></div>
        </div>
        <button class="btn btn-primary" id="d-save-me">${ico('check')}${esc(t('save'))}</button>
      </div>

      <div class="card mb-2">
        <h3 class="section-title">${ico('lock')}${esc(t('pairing'))}</h3>
        <p class="small muted">${esc(t('pairingHint'))}</p>
        <div class="row wrap">
          <button class="btn btn-accent btn-sm" id="d-gen">${ico('sync')}${esc(t('generateCode'))}</button>
          <button class="btn btn-ghost btn-sm" id="d-redeem">${ico('plus')}${esc(t('redeemCode'))}</button>
        </div>
        <div id="d-code-out" class="mt-2"></div>
      </div>

      <h3 class="section-title">${esc(t('linkedDevices'))} (${devices.length})</h3>
      <div id="d-list" class="stack-sm"></div>
    </section>`;

  const list = root.querySelector('#d-list');
  if (!devices.length) list.innerHTML = renderEmpty('devices', t('noDevices'), t('loginDesc'));
  else {
    list.innerHTML = devices.map((d) => `
      <div class="sync-item">
        <div class="avatar">${ico(d.device_type === 'tablet' ? 'tablet' : 'devices')}</div>
        <div class="grow" style="min-width:0">
          <div class="bold truncate">${esc(d.device_name)} ${d.id === myId ? `<span class="badge synced">${esc(t('thisDevice'))}</span>` : ''}</div>
          <div class="small muted">${esc(t('lastSeen'))}: ${esc(relativeTime(d.last_seen))}</div>
        </div>
        <button class="icon-btn sm" data-rename="${esc(d.id)}" title="${esc(t('renameDevice'))}">${ico('edit')}</button>
        <button class="icon-btn sm danger" data-remove="${esc(d.id)}" title="${esc(t('removeDevice'))}">${ico('trash')}</button>
      </div>`).join('');
    list.querySelectorAll('[data-rename]').forEach((b) => b.onclick = async () => {
      const cur = devices.find((x) => x.id === b.dataset.rename);
      showModal({ title: t('renameDevice'), body: `<div class="field"><input class="input" id="d-rn" value="${esc(cur?.device_name || '')}"></div>
        <div class="modal-actions"><button class="btn btn-ghost" data-close-modal>${esc(t('cancel'))}</button><button class="btn btn-primary" id="d-rn-ok">${esc(t('save'))}</button></div>`,
        onMount(m) {
          m.querySelector('#d-rn-ok').onclick = async () => {
            try { await renameDevice(b.dataset.rename, m.querySelector('#d-rn').value); closeModal(); ctx.rerender(); }
            catch (e) { toast(e.message, 'error'); }
          };
        }
      });
    });
    list.querySelectorAll('[data-remove]').forEach((b) => b.onclick = async () => {
      if (!await confirmDialog(t('confirmDelete'))) return;
      try { await removeDevice(b.dataset.remove); ctx.rerender(); }
      catch (e) { toast(e.message, 'error'); }
    });
  }

  root.querySelector('#d-save-me').onclick = async () => {
    const name = root.querySelector('#d-my-name').value.trim();
    const type = root.querySelector('#d-my-type').value;
    setPref('deviceType', type);
    setPref('deviceName', name);
    try { await registerThisDevice(name, type); toast(t('toastSaved'), 'success'); ctx.rerender(); }
    catch (e) { toast(e.message, 'error'); }
  };

  root.querySelector('#d-gen').onclick = async () => {
    try {
      const { code, expiresAt } = await generatePairingCode();
      root.querySelector('#d-code-out').innerHTML = `<div class="notice">${ico('lock')}<span>${esc(t('pairingCode'))}: <strong style="font-size:20px;letter-spacing:3px">${esc(code)}</strong><br><span class="small muted">${esc(relativeTime(new Date(Date.now() + 600000).toISOString()))}</span></span></div>`;
    } catch (e) { toast(e.message, 'error'); }
  };

  root.querySelector('#d-redeem').onclick = () => {
    showModal({ title: t('redeemCode'), body: `<div class="field"><label>${esc(t('pairingCode'))}</label><input class="input" id="d-code" maxlength="8" placeholder="ABC123"></div>
      <div class="modal-actions"><button class="btn btn-ghost" data-close-modal>${esc(t('cancel'))}</button><button class="btn btn-primary" id="d-code-ok">${esc(t('confirm'))}</button></div>`,
      onMount(m) {
        m.querySelector('#d-code-ok').onclick = async () => {
          try {
            await redeemPairingCode(m.querySelector('#d-code').value, getPref('deviceName'), getPref('deviceType'));
            closeModal(); toast(t('toastSaved'), 'success'); ctx.rerender();
          } catch (e) { toast(e.message, 'error'); }
        };
      }
    });
  };
}
