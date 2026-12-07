// Control Panel - Cloud Hosts persistants (table SQLite cloud_hosts). Un seul hôte actif à la fois.
const db = require('../db/database');

const HOST_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;

function normalize(host) {
  return String(host || '').trim().toLowerCase()
    .replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/:\d+$/, '');
}

function list() {
  return db.prepare('SELECT id, host, label, is_active, created_at FROM cloud_hosts ORDER BY id').all();
}

function getActive() {
  return db.prepare('SELECT * FROM cloud_hosts WHERE is_active = 1').get() || null;
}

function view() {
  const items = list();
  const active = items.find((i) => i.is_active === 1);
  return { items, activeId: active ? active.id : null };
}

function getById(id) {
  const row = db.prepare('SELECT * FROM cloud_hosts WHERE id = ?').get(parseInt(id, 10));
  if (!row) throw new Error('Domaine introuvable.');
  return row;
}

function add(host, label) {
  const h = normalize(host);
  if (!HOST_RE.test(h)) throw new Error('Nom de domaine invalide (ex. dxxxxxxxx.cloudfront.net).');
  if (db.prepare('SELECT 1 FROM cloud_hosts WHERE host = ?').get(h)) throw new Error('Ce domaine existe déjà.');
  const lab = String(label || '').trim().slice(0, 48);
  // Le tout premier domaine ajouté devient automatiquement le domaine actif.
  const first = getActive() ? 0 : 1;
  const info = db.prepare('INSERT INTO cloud_hosts (host, label, is_active) VALUES (?, ?, ?)').run(h, lab, first);
  return { id: info.lastInsertRowid, host: h };
}

function activate(id) {
  const row = getById(id);
  db.transaction(() => {
    db.prepare('UPDATE cloud_hosts SET is_active = 0').run();
    db.prepare('UPDATE cloud_hosts SET is_active = 1 WHERE id = ?').run(row.id);
  })();
  return row;
}

function remove(id) {
  const row = getById(id);
  db.transaction(() => {
    db.prepare('DELETE FROM cloud_hosts WHERE id = ?').run(row.id);
    // Si on retire le domaine actif, le plus récent des restants devient actif (jamais d'état "sans actif" si la liste n'est pas vide).
    if (row.is_active === 1) {
      const next = db.prepare('SELECT id FROM cloud_hosts ORDER BY id DESC LIMIT 1').get();
      if (next) db.prepare('UPDATE cloud_hosts SET is_active = 1 WHERE id = ?').run(next.id);
    }
  })();
  return row;
}

module.exports = { list, view, getActive, add, activate, remove, normalize };
