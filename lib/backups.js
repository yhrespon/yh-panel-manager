// Control Panel - sauvegardes / restauration.
// Contenu d'une archive : base du panel (copie cohérente via VACUUM INTO), users.db, compteurs de bande passante,
// config + métadonnées ZiVPN. Les archives sont privées (dossier 0700, fichiers 0600).
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const db = require('../db/database');
const config = require('../config');

const DIR = process.env.PANEL_BACKUP_DIR || '/var/backups/control-panel';
const NAME_RE = /^control-panel-\d{8}-\d{6}(-[a-z]+)?\.tar\.gz$/;
const PANEL_TABLES_DELETE = ['audit_log', 'clients', 'resellers', 'subadmins', 'admins', 'cloud_hosts'];
const PANEL_TABLES_INSERT = ['admins', 'subadmins', 'resellers', 'clients', 'audit_log', 'cloud_hosts'];

function ensureDir() {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  fs.chmodSync(DIR, 0o700);
}

function resolve(name) {
  if (!NAME_RE.test(String(name || ''))) throw new Error('Nom de sauvegarde invalide.');
  const file = path.join(DIR, name);
  if (!fs.existsSync(file)) throw new Error('Sauvegarde introuvable.');
  return file;
}

function list() {
  ensureDir();
  return fs.readdirSync(DIR).filter((n) => NAME_RE.test(n)).map((n) => {
    const st = fs.statSync(path.join(DIR, n));
    return { name: n, size: st.size, modifiedAt: st.mtime.toISOString() };
  }).sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function copyIfExists(src, dst) {
  if (fs.existsSync(src)) {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(src, dst, { recursive: true });
  }
}

function create(tag) {
  ensureDir();
  const name = `control-panel-${stamp()}${tag ? '-' + tag : ''}.tar.gz`;
  const file = path.join(DIR, name);
  const stage = fs.mkdtempSync(path.join(DIR, '.stage-'));
  try {
    db.prepare('VACUUM INTO ?').run(path.join(stage, 'panel.sqlite3'));
    copyIfExists(config.SSH_USERS_DB, path.join(stage, 'users.db'));
    copyIfExists(config.BANDWIDTH_DIR, path.join(stage, 'bandwidth'));
    copyIfExists(config.ZIVPN_CONFIG_FILE, path.join(stage, 'zivpn', 'config.json'));
    copyIfExists(config.ZIVPN_META_FILE, path.join(stage, 'zivpn', 'passwords_meta.json'));
    fs.writeFileSync(path.join(stage, 'MANIFEST.json'), JSON.stringify({ createdAt: new Date().toISOString(), version: config.VERSION }));
    execFileSync('tar', ['-czf', file, '-C', stage, '.']);
    fs.chmodSync(file, 0o600);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
  return { name };
}

function tableCols(schema, table) {
  return db.prepare(`PRAGMA ${schema}.table_info(${table})`).all().map((c) => c.name);
}

// Recrée les comptes Linux présents dans users.db mais absents du système (cas d'une restauration sur un autre serveur).
function recreateMissingSshUsers() {
  const system = require('./system');
  if (!fs.existsSync(config.SSH_USERS_DB)) return 0;
  try { execFileSync('groupadd', [config.SYSTEM_USERS_GROUP], { stdio: 'ignore' }); } catch { /* existe déjà */ }
  let created = 0;
  fs.readFileSync(config.SSH_USERS_DB, 'utf8').split('\n').filter(Boolean).forEach((line) => {
    const [username, password, expireDate] = line.split(':');
    try {
      system.validateUsername(username);
      if (system.sshUserExistsOnSystem(username) || !password) return;
      system.assertSafePassword(password);
      execFileSync('useradd', ['-m', '-s', '/usr/sbin/nologin', '--badname', username]);
      execFileSync('usermod', ['-aG', config.SYSTEM_USERS_GROUP, username]);
      execFileSync('chpasswd', { input: `${username}:${password}\n` });
      if (expireDate && /^\d{4}-\d{2}-\d{2}$/.test(expireDate)) execFileSync('chage', ['-E', expireDate, username]);
      created += 1;
    } catch { /* on continue avec les autres comptes */ }
  });
  return created;
}

function restore(name) {
  const file = resolve(name);
  // Copie de sécurité AVANT toute modification.
  const safety = create('safety');
  const stage = fs.mkdtempSync(path.join(DIR, '.stage-'));
  let attached = false;
  try {
    execFileSync('tar', ['-xzf', file, '-C', stage, '--no-same-owner']);
    const bkDb = path.join(stage, 'panel.sqlite3');
    if (!fs.existsSync(bkDb) || !fs.existsSync(path.join(stage, 'MANIFEST.json'))) {
      throw new Error('Archive invalide : panel.sqlite3 ou MANIFEST.json manquant.');
    }

    // 1) Base du panel : remplacement des tables dans une transaction (tout ou rien).
    db.prepare('ATTACH DATABASE ? AS bk').run(bkDb);
    attached = true;
    const hasTable = (t) => db.prepare("SELECT 1 FROM bk.sqlite_master WHERE type = 'table' AND name = ?").get(t);
    const hasMainTable = (t) => db.prepare("SELECT 1 FROM main.sqlite_master WHERE type = 'table' AND name = ?").get(t);
    db.transaction(() => {
      PANEL_TABLES_DELETE.forEach((t) => {
        // Always clear local subadmins, even when restoring a legacy archive without that table.
        if (hasMainTable(t) && (t === 'subadmins' || hasTable(t))) db.exec(`DELETE FROM main.${t}`);
      });
      PANEL_TABLES_INSERT.forEach((t) => {
        if (!hasTable(t)) return;
        const cols = tableCols('main', t).filter((c) => tableCols('bk', t).includes(c));
        const list = cols.join(', ');
        db.exec(`INSERT INTO main.${t} (${list}) SELECT ${list} FROM bk.${t}`);
      });
    })();
    db.exec('DETACH DATABASE bk');
    attached = false;

    // 2) Fichiers système.
    copyIfExists(path.join(stage, 'users.db'), config.SSH_USERS_DB);
    copyIfExists(path.join(stage, 'bandwidth'), config.BANDWIDTH_DIR);
    copyIfExists(path.join(stage, 'zivpn', 'config.json'), config.ZIVPN_CONFIG_FILE);
    copyIfExists(path.join(stage, 'zivpn', 'passwords_meta.json'), config.ZIVPN_META_FILE);

    // 3) Comptes Linux manquants, puis verrous cohérents avec la base restaurée.
    const createdUsers = recreateMissingSshUsers();
    db.prepare("SELECT identifier FROM clients WHERE type = 'ssh' AND deleted = 0 AND status != 'active'").all().forEach((c) => {
      try { execFileSync('usermod', ['-L', c.identifier], { stdio: 'ignore' }); } catch { /* compte absent */ }
    });
    try { execFileSync('systemctl', ['restart', 'zivpn'], { stdio: 'ignore' }); } catch { /* ZiVPN absent */ }

    return { ok: true, safetyBackup: safety.name, createdUsers };
  } finally {
    if (attached) { try { db.exec('DETACH DATABASE bk'); } catch { /* ignore */ } }
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

module.exports = { list, create, resolve, restore, DIR };
