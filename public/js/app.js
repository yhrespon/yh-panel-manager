/* Panel interface — interface 2.0 (comportements) */
(function () {
  'use strict';

  var EN = document.documentElement.lang === 'en';
  var S = EN ? {
    copied: 'Copied', loading: 'Loading…', loadErr: 'Loading error.', none: 'No linked device.', revoke: 'Revoke', revoked: 'revoked',
    allowed: 'Allowed devices', sampling: 'Sampling…', total: '(total)', bkNone: 'No backup available.', bkLoading: 'Loading…',
    bkCreating: 'Creating…', bkCreated: 'Backup created: ', bkFail: 'Backup failed', bkLoadFail: 'Unable to load backups',
    dl: 'Download', restore: 'Restore', restoreAsk: 'Restore this archive? Current data will be replaced.', restored: 'Restored. Safety copy: ',
    restoreFail: 'Restore failed', show: 'Show password', hide: 'Hide password'
  } : {
    copied: 'Copié', loading: 'Chargement…', loadErr: 'Erreur de chargement.', none: 'Aucun appareil lié.', revoke: 'Révoquer', revoked: 'révoqué',
    allowed: 'Appareils autorisés', sampling: 'Échantillonnage…', total: '(total)', bkNone: 'Aucune sauvegarde disponible.', bkLoading: 'Chargement…',
    bkCreating: 'Création en cours…', bkCreated: 'Sauvegarde créée : ', bkFail: 'Échec sauvegarde', bkLoadFail: 'Impossible de charger les sauvegardes',
    dl: 'Télécharger', restore: 'Restaurer', restoreAsk: 'Restaurer cette archive ? Les données actuelles seront remplacées.', restored: 'Restauration terminée. Copie de sécurité : ',
    restoreFail: 'Échec restauration', show: 'Afficher le mot de passe', hide: 'Masquer le mot de passe'
  };

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var baseEl = $('[data-base]');
  var BASE = baseEl ? baseEl.getAttribute('data-base') : '';

  /* ── thème ── */
  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    try { localStorage.setItem('fx_theme', t); } catch (e) {}
  }
  document.addEventListener('click', function (e) {
    var tt = e.target.closest('[data-theme-toggle]');
    if (tt) applyTheme(document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light');
  });

  /* ── menus déroulants ── */
  function closePops(except) {
    $$('.pop-menu').forEach(function (m) { if (m !== except) m.hidden = true; });
  }
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-pop]');
    if (btn) {
      var menu = btn.parentNode.querySelector('.pop-menu');
      var willOpen = menu.hidden;
      closePops(menu);
      menu.hidden = !willOpen;
      btn.setAttribute('aria-expanded', String(willOpen));
      return;
    }
    if (!e.target.closest('.pop-menu')) closePops();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePops(); });

  /* ── mot de passe visible ── */
  var EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
  var EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18M10.6 5.1A10.7 10.7 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.5 6.6A17 17 0 0 0 2 12s3.6 7 10 7c1.6 0 3-.4 4.3-1M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
  $$('input[type="password"]').forEach(function (input) {
    var wrap = input.parentNode;
    if (!wrap.classList.contains('pw')) return;
    var b = document.createElement('button');
    b.type = 'button'; b.tabIndex = -1; b.innerHTML = EYE; b.setAttribute('aria-label', S.show);
    wrap.appendChild(b);
    b.addEventListener('click', function () {
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      b.innerHTML = show ? EYE_OFF : EYE;
      b.setAttribute('aria-label', show ? S.hide : S.show);
    });
  });

  /* ── confirmation de formulaires ── */
  document.addEventListener('submit', function (e) {
    var msg = e.target.getAttribute && e.target.getAttribute('data-confirm');
    if (msg && !window.confirm(msg)) e.preventDefault();
  });

  /* ── toast ── */
  var toastEl, toastTimer;
  function toast(msg) {
    if (!toastEl) { toastEl = document.createElement('div'); toastEl.className = 'toast'; document.body.appendChild(toastEl); }
    toastEl.textContent = msg; toastEl.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 1800);
  }

  /* ── lignes dépliables / copie / trafic / appareils ── */
  var timers = {};
  function toggleRow(id) {
    var el = document.getElementById(id);
    if (el) el.hidden = !el.hidden;
    closePops();
    return el;
  }
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise(function (ok, ko) {
      var ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy') ? ok() : ko(); } catch (err) { ko(err); } ta.remove();
    });
  }
  function loadDevices(id) {
    var target = document.getElementById('devices-list-' + id);
    target.textContent = S.loading;
    fetch(BASE + '/clients/' + id + '/devices').then(function (r) { return r.json(); }).then(function (data) {
      target.textContent = '';
      if (data.error) { target.textContent = data.error; return; }
      var head = document.createElement('strong');
      head.textContent = S.allowed + ' : ' + data.devices.length + ' / ' + data.maxDevices;
      target.appendChild(head);
      var list = document.createElement('div'); list.className = 'devs'; list.style.marginTop = '10px';
      if (!data.devices.length) { var n = document.createElement('div'); n.className = 'muted'; n.textContent = S.none; list.appendChild(n); }
      data.devices.forEach(function (d) {
        var row = document.createElement('div'); row.className = 'dev';
        var lab = document.createElement('span');
        lab.textContent = d.label + ' — ' + d.fingerprint + (d.revoked_at ? ' (' + S.revoked + ')' : '');
        row.appendChild(lab);
        if (!d.revoked_at) {
          var b = document.createElement('button'); b.type = 'button'; b.className = 'btn sm danger'; b.textContent = S.revoke;
          b.addEventListener('click', function () {
            fetch(BASE + '/devices/' + d.id + '/revoke', { method: 'POST' }).then(function () { loadDevices(id); });
          });
          row.appendChild(b);
        }
        list.appendChild(row);
      });
      target.appendChild(list);
    }).catch(function () { target.textContent = S.loadErr; });
  }
  function pollTraffic(id) {
    var out = document.getElementById('traffic-value-' + id);
    function tick() {
      fetch(BASE + '/clients/' + id + '/traffic').then(function (r) { return r.json(); }).then(function (d) {
        if (!out) return;
        if (d.error) out.textContent = d.error;
        else if (!d.sampled) out.textContent = S.sampling;
        else out.textContent = (d.bytesPerSecond / 1024).toFixed(2) + ' KB/s ' + S.total;
      }).catch(function () {});
    }
    tick(); timers[id] = setInterval(tick, 2000);
  }

  document.addEventListener('click', function (e) {
    var t;
    if ((t = e.target.closest('[data-row]'))) { toggleRow(t.getAttribute('data-row')); return; }
    if ((t = e.target.closest('[data-copy]'))) {
      var pre = document.getElementById(t.getAttribute('data-copy'));
      if (pre) copyText(pre.textContent.trim()).then(function () { toast(S.copied); }, function () {});
      closePops(); return;
    }
    if ((t = e.target.closest('[data-devices]'))) {
      var id = t.getAttribute('data-devices'), row = toggleRow('devices-' + id);
      if (row && !row.hidden) loadDevices(id);
      return;
    }
    if ((t = e.target.closest('[data-traffic]'))) {
      var cid = t.getAttribute('data-traffic'), r = toggleRow('traffic-' + cid);
      if (r && !r.hidden) pollTraffic(cid); else { clearInterval(timers[cid]); delete timers[cid]; }
    }
  });

  /* ── formulaire de création : SSH / ZiVPN ── */
  var typeSel = $('#client-type');
  if (typeSel) {
    var form = typeSel.closest('form');
    var sync = function () {
      $$('[data-when]', form).forEach(function (sec) {
        var on = sec.getAttribute('data-when') === typeSel.value;
        sec.hidden = !on;
        $$('input, select, textarea', sec).forEach(function (el) { el.disabled = !on; });
      });
    };
    typeSel.addEventListener('change', sync); sync();
  }

  /* ── sauvegardes (admin / système) ── */
  var bkList = $('#bk-list');
  if (bkList) {
    var bkMsg = $('#bk-msg');
    var size = function (n) { return n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(2) + ' MB'; };
    var cell = function (tr, text, cls) { var td = document.createElement('td'); td.textContent = text; if (cls) td.className = cls; tr.appendChild(td); return td; };
    var loadBackups = function () {
      fetch('/admin/backups').then(function (r) { if (!r.ok) throw new Error(S.bkLoadFail); return r.json(); }).then(function (data) {
        bkList.textContent = '';
        if (!data.backups.length) { var tr0 = document.createElement('tr'); var td0 = cell(tr0, S.bkNone); td0.colSpan = 4; bkList.appendChild(tr0); return; }
        data.backups.forEach(function (b) {
          var tr = document.createElement('tr');
          cell(tr, b.name, 'mono'); cell(tr, size(b.size)); cell(tr, new Date(b.modifiedAt).toLocaleString());
          var act = cell(tr, '', 'act');
          var a = document.createElement('a'); a.className = 'btn sm'; a.textContent = S.dl; a.href = '/admin/backups/' + encodeURIComponent(b.name) + '/download';
          var rb = document.createElement('button'); rb.type = 'button'; rb.className = 'btn sm danger'; rb.textContent = S.restore; rb.style.marginInlineStart = '6px';
          rb.addEventListener('click', function () {
            if (!window.confirm(S.restoreAsk)) return;
            fetch('/admin/backups/' + encodeURIComponent(b.name) + '/restore', { method: 'POST' })
              .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || S.restoreFail); return j; }); })
              .then(function (j) { bkMsg.textContent = S.restored + (j.safetyBackup || ''); loadBackups(); })
              .catch(function (er) { bkMsg.textContent = er.message; });
          });
          act.appendChild(a); act.appendChild(rb); bkList.appendChild(tr);
        });
      }).catch(function (er) { bkList.textContent = ''; bkMsg.textContent = er.message; });
    };
    $('#bk-refresh').addEventListener('click', loadBackups);
    $('#bk-create').addEventListener('click', function () {
      bkMsg.textContent = S.bkCreating;
      fetch('/admin/backups', { method: 'POST' })
        .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || S.bkFail); return j; }); })
        .then(function (j) { bkMsg.textContent = S.bkCreated + (j.name || ''); loadBackups(); })
        .catch(function (er) { bkMsg.textContent = er.message; });
    });
    loadBackups();
  }

  /* ── débit réseau en direct (admin / système) ── */
  var rx = $('#net-rx');
  if (rx) {
    var tx = $('#net-tx'), tot = $('#net-total');
    var rate = function (bps) { var k = bps / 1024; return k >= 1024 ? (k / 1024).toFixed(2) + ' MB/s' : Math.round(k) + ' KB/s'; };
    var mb = function (n) { return Math.round(n / 1048576) + ' MB'; };
    var poll = function () {
      fetch('/admin/system/traffic').then(function (r) { return r.json(); }).then(function (d) {
        if (!d || d.error || !d.rate) return;
        rx.textContent = rate(d.rate.rxBps); tx.textContent = rate(d.rate.txBps);
        if (tot && d.totals) tot.textContent = '↓ ' + mb(d.totals.rx) + '  ·  ↑ ' + mb(d.totals.tx);
      }).catch(function () {});
    };
    poll(); setInterval(poll, 2000);
  }
})();
