const express = require('express');
const { execFile, spawn, execFileSync } = require('child_process');
const os = require('os');
const bcrypt = require('bcryptjs');
const db = require('../db/database');
const quota = require('../lib/quota');
const clientsLib = require('../lib/clients');
const audit = require('../lib/audit');
const connectionInfo = require('../lib/connectionInfo');
const config = require('../config');
const cloudHostsLib = require('../lib/cloudHosts');
const backupsLib = require('../lib/backups');
const connectionCard = require('../lib/connectionCard');
const clientTraffic = require('../lib/clientTraffic');
const { requireAdmin } = require('../middleware/auth');

const router = express.Router();
router.use(requireAdmin);

function actorFrom(req) {
  return { type: 'admin', name: req.session.username };
}

function generatePanelPassword() {
  return require('crypto').randomBytes(12).toString('base64url');
}
function panelLoginUrl(req) {
  const forwarded = String(req.get('x-forwarded-proto') || '').split(',')[0].trim();
  const protocol = config.BEHIND_TLS_PROXY ? (forwarded || 'https') : req.protocol;
  const host = String(req.get('host') || '').replace(/[\r\n]/g, '');
  if (!host) throw new Error('Impossible de déterminer le domaine du panel.');
  return protocol + '://' + host + '/login';
}
function rememberCreatedPanel(req, roleLabel, username, password) {
  req.session.createdAccountNotice = { roleLabel, username, password, panelUrl: panelLoginUrl(req), createdAt: Date.now() };
}

router.get('/', (req, res) => {
  const resellers = db.prepare('SELECT * FROM resellers ORDER BY created_at DESC').all();
  const enriched = resellers.map((r) => ({ ...r, stats: quota.getResellerStats(r) }));
  const activity = audit.recent(null, 10);
  const createdAccountNotice = req.session.createdAccountNotice || null;
  delete req.session.createdAccountNotice;
  res.render('admin/dashboard', {
    resellers: enriched, protocols: config.PROTOCOLS, activity, createdAccountNotice,
    error: req.query.error, success: req.query.success
  });
});

router.get('/activity', (req, res) => {
  const activity = audit.recent(null, 300);
  res.render('activity', { activity, backUrl: '/admin' });
});

router.post('/resellers', (req, res) => {
  try {
    const { username, max_users, data_quota_gb, expiry_date, notes } = req.body;
    const protocols = [].concat(req.body.protocols || []);
    if (!username) throw new Error('Nom d\'utilisateur requis.');
    const password = String(req.body.password || '') || generatePanelPassword();
    if (password.length < 8) throw new Error('Mot de passe : 8 caractères minimum.');
    const hash = bcrypt.hashSync(password, 10);
    const info = db.prepare(`
      INSERT INTO resellers (username, password_hash, data_quota_gb, max_users, protocols, expiry_date, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      username,
      hash,
      data_quota_gb === '' ? null : parseFloat(data_quota_gb),
      parseInt(max_users, 10) || 10,
      JSON.stringify(protocols),
      expiry_date || null,
      notes || ''
    );

    audit.log('admin', req.session.username, 'reseller_create', `Création du reseller "${username}"`, info.lastInsertRowid);
    rememberCreatedPanel(req, 'Revendeur', username, password);
    res.redirect('/admin?success=' + encodeURIComponent('Reseller créé avec succès.'));
  } catch (e) {
    res.redirect('/admin?error=' + encodeURIComponent(e.message));
  }
});

router.get('/resellers/:id', (req, res) => {
  const reseller = db.prepare('SELECT * FROM resellers WHERE id = ?').get(req.params.id);
  if (!reseller) return res.redirect('/admin?error=Reseller introuvable');
  const stats = quota.getResellerStats(reseller);
  const clientsWithUsage = stats.clients.map((c) => ({
    ...c,
    usageGb: clientsLib.clientUsageGb(c),
    connectionInfo: connectionInfo.buildConnectionInfo(c),
    password: clientsLib.getClientPassword(c),
    onlineCount: c._online
  }));
  const deletedClients = clientsLib.getDeletedClients(reseller.id);
  const activity = audit.recent(reseller.id, 10);

  res.render('admin/reseller_detail', {
    reseller, stats, clients: clientsWithUsage, deletedClients, activity, protocols: config.PROTOCOLS,
    error: req.query.error, success: req.query.success
  });
});

router.post('/resellers/:id/edit', (req, res) => {
  const id = req.params.id;
  try {
    const { max_users, data_quota_gb, expiry_date, notes, new_password } = req.body;
    const protocols = [].concat(req.body.protocols || []);
    const currentReseller = db.prepare('SELECT * FROM resellers WHERE id = ?').get(id);
    if (!currentReseller) throw new Error('Reseller introuvable.');
    if (currentReseller.subadmin_id != null) {
      const parent = db.prepare('SELECT * FROM subadmins WHERE id = ?').get(currentReseller.subadmin_id);
      const otherAllocated = db.prepare('SELECT COALESCE(SUM(data_quota_gb),0) AS n FROM resellers WHERE subadmin_id = ? AND id != ?').get(currentReseller.subadmin_id, id).n;
      const requestedQuota = data_quota_gb === '' ? null : Number(data_quota_gb);
      if (!parent || requestedQuota == null || !Number.isFinite(requestedQuota) || requestedQuota > parent.data_quota_gb - otherAllocated + 1e-9) throw new Error('Modification refusée: le quota dépasserait l’enveloppe du sous-admin.');
    }

    db.prepare(`
      UPDATE resellers SET max_users = ?, data_quota_gb = ?, protocols = ?, expiry_date = ?, notes = ?
      WHERE id = ?
    `).run(
      parseInt(max_users, 10) || 10,
      data_quota_gb === '' ? null : parseFloat(data_quota_gb),
      JSON.stringify(protocols),
      expiry_date || null,
      notes || '',
      id
    );

    if (new_password) {
      const hash = bcrypt.hashSync(new_password, 10);
      db.prepare('UPDATE resellers SET password_hash = ? WHERE id = ?').run(hash, id);
    }

    audit.log('admin', req.session.username, 'reseller_edit', 'Paramètres du reseller mis à jour' + (new_password ? ' (mot de passe changé)' : ''), id);
    res.redirect(`/admin/resellers/${id}?success=` + encodeURIComponent('Reseller mis à jour.'));
  } catch (e) {
    res.redirect(`/admin/resellers/${id}?error=` + encodeURIComponent(e.message));
  }
});


router.post('/resellers/:id/toggle-lock', (req, res) => {
  const reseller = db.prepare(
    'SELECT * FROM resellers WHERE id = ?'
  ).get(req.params.id);

  if (!reseller) {
    return res.redirect('/admin/resellers?error=' +
      encodeURIComponent('Revendeur introuvable'));
  }

  const newStatus = reseller.status === 'active'
    ? 'locked_manual'
    : 'active';

  db.prepare(
    'UPDATE resellers SET status = ? WHERE id = ?'
  ).run(newStatus, reseller.id);

  audit.log(
    'admin',
    req.session.username,
    'reseller_toggle_lock',
    'Reseller "' + reseller.username + '" ' +
      (newStatus === 'active' ? 'déverrouillé' : 'verrouillé'),
    reseller.id
  );

  clientsLib.syncResellerClients(reseller.id);

  res.redirect('/admin/resellers/' + reseller.id +
    '?success=' +
    encodeURIComponent('Statut du reseller mis à jour.'));
});


router.post('/resellers/:id/delete', (req, res) => {
  const id = req.params.id;
  try {
    const reseller = db.prepare('SELECT * FROM resellers WHERE id = ?').get(id);
    const activeClients = db.prepare('SELECT * FROM clients WHERE reseller_id = ? AND deleted = 0').all(id);
    for (const c of activeClients) {
      try { clientsLib.deleteClient(c.id, actorFrom(req)); } catch { /* continue cleanup */ }
    }
    db.prepare('DELETE FROM resellers WHERE id = ?').run(id);
    audit.log('admin', req.session.username, 'reseller_delete', `Suppression du reseller "${reseller ? reseller.username : id}" et de tous ses comptes`, null);
    res.redirect('/admin?success=' + encodeURIComponent('Reseller et ses comptes supprimés.'));
  } catch (e) {
    res.redirect('/admin?error=' + encodeURIComponent(e.message));
  }
});

router.post('/change-password', (req, res) => {
  try {
    const { new_password } = req.body;
    if (!new_password || new_password.length < 6) throw new Error('Le mot de passe doit contenir au moins 6 caractères.');
    const hash = bcrypt.hashSync(new_password, 10);
    db.prepare('UPDATE admins SET password_hash = ? WHERE id = ?').run(hash, req.session.userId);
    audit.log('admin', req.session.username, 'admin_change_password', 'Mot de passe admin changé', null);
    res.redirect('/admin?success=' + encodeURIComponent('Mot de passe admin mis à jour.'));
  } catch (e) {
    res.redirect('/admin?error=' + encodeURIComponent(e.message));
  }
});

router.post('/clients/create', (req, res) => {
  try {
    const resellerId = Number(req.body.reseller_id);
    if (!Number.isInteger(resellerId) || resellerId <= 0) throw new Error('Sélectionnez un revendeur valide.');
    const protocols = [].concat(req.body.protocols || []);
    if (!protocols.length) throw new Error('Sélectionnez au moins un protocole.');
    if (req.body.type === 'zivpn' && (protocols.length !== 1 || protocols[0] !== 'zivpn')) throw new Error('Un compte ZiVPN doit utiliser uniquement le protocole ZiVPN.');
    if (req.body.type === 'ssh' && protocols.includes('zivpn')) throw new Error('Le protocole ZiVPN ne peut pas être utilisé pour un compte SSH.');
    const created = clientsLib.createClient(resellerId, req.body, actorFrom(req));
    req.session.cardNotice = 'created';
    return req.session.save(() => res.redirect('/admin/clients/' + created.id + '/card'));
  } catch (e) { res.redirect('/admin?error=' + encodeURIComponent(e.message)); }
});
router.post('/resellers/:id/clients', (req, res) => {
  const resellerId = req.params.id;
  try {
    const created = clientsLib.createClient(resellerId, req.body, actorFrom(req));
    // Transmission temporaire par session : aucun identifiant dans l'URL.
    req.session.cardNotice = 'created';
    return req.session.save(() => res.redirect('/admin/clients/' + created.id + '/card'));
  } catch (e) {
    res.redirect(`/admin/resellers/${resellerId}?error=` + encodeURIComponent(e.message));
  }
});

router.post('/clients/:clientId/edit', (req, res) => {
  const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(req.params.clientId);
  try {
    clientsLib.editClient(req.params.clientId, req.body, actorFrom(req));
    res.redirect(`/admin/resellers/${client.reseller_id}?success=` + encodeURIComponent('Client mis à jour.'));
  } catch (e) {
    res.redirect(`/admin/resellers/${client.reseller_id}?error=` + encodeURIComponent(e.message));
  }
});

router.post('/clients/:clientId/delete', (req, res) => {
  const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(req.params.clientId);
  try {
    clientsLib.deleteClient(req.params.clientId, actorFrom(req));
    res.redirect(`/admin/resellers/${client.reseller_id}?success=` + encodeURIComponent('Client supprimé.'));
  } catch (e) {
    res.redirect(`/admin/resellers/${client.reseller_id}?error=` + encodeURIComponent(e.message));
  }
});

router.post('/clients/:clientId/reset-usage', (req, res) => {
  const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(req.params.clientId);
  try {
    clientsLib.resetClientUsage(req.params.clientId, actorFrom(req));
    res.redirect(`/admin/resellers/${client.reseller_id}?success=` + encodeURIComponent('Consommation du client réinitialisée.'));
  } catch (e) {
    res.redirect(`/admin/resellers/${client.reseller_id}?error=` + encodeURIComponent(e.message));
  }
});

router.post('/resellers/:id/reset-quota', (req, res) => {
  const id = req.params.id;
  try {
    const reseller = db.prepare('SELECT * FROM resellers WHERE id = ?').get(id);
    if (!reseller) throw new Error('Reseller introuvable.');

    // Purely a *display* reset: clients and their live usage are left completely untouched,
    // and the historical "consommé par comptes supprimés" figure is untouched too. We just
    // capture the reseller's current raw total (live usage + everything banked so far) into
    // quota_reset_offset_gb, which getResellerStats() subtracts back out - so the displayed
    // consumed total drops to 0 right now, then grows again only from what's consumed from
    // this point forward, like zeroing an odometer trip counter.
    const statsBefore = quota.getResellerStats(reseller);
    const rawTotalGb = statsBefore.consumedTotalGb + (reseller.quota_reset_offset_gb || 0);
    db.prepare('UPDATE resellers SET quota_reset_offset_gb = ? WHERE id = ?').run(rawTotalGb, id);
    audit.log('admin', req.session.username, 'reseller_reset_quota',
      `Quota consommé total remis à zéro (affichage) pour "${reseller.username}" — clients non affectés`, id);
    res.redirect(`/admin/resellers/${id}?success=` + encodeURIComponent('Quota consommé du reseller réinitialisé.'));
  } catch (e) {
    res.redirect(`/admin/resellers/${id}?error=` + encodeURIComponent(e.message));
  }
});

router.post('/clients/:clientId/toggle-lock', (req, res) => {
  const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(req.params.clientId);
  try {
    if (client.status === 'locked_manual') clientsLib.unlockClient(req.params.clientId, actorFrom(req));
    else clientsLib.lockClient(req.params.clientId, actorFrom(req));
    res.redirect(`/admin/resellers/${client.reseller_id}?success=` + encodeURIComponent('Statut mis à jour.'));
  } catch (e) {
    res.redirect(`/admin/resellers/${client.reseller_id}?error=` + encodeURIComponent(e.message));
  }
});

router.post('/clients/:clientId/password', (req, res) => {
  const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(req.params.clientId);
  try {
    const newPass = clientsLib.changeClientPassword(req.params.clientId, req.body.new_password, actorFrom(req));
    req.session.cardNotice = 'password';
    return req.session.save(() => res.redirect('/admin/clients/' + req.params.clientId + '/card'));
  } catch (e) {
    res.redirect(`/admin/resellers/${client.reseller_id}?error=` + encodeURIComponent(e.message));
  }
});

// ---- System management: Protocol Manager / Traffic Monitor / Block Torrent ----
// Mirrors the terminal panel (menu.sh)'s equivalent menu items - admin-only, since these
// are server-wide infrastructure changes, not per-reseller/per-client account management.
// Protocol status is READ-ONLY here (see lib/protocolManager.js) - installing/uninstalling
// stays in the terminal panel, which can ask the domain/port/version questions some of
// them need.
const protocolManager = require('../lib/protocolManager');
const trafficMonitor = require('../lib/trafficMonitor');
const torrentBlock = require('../lib/torrentBlock');
const systemInfo = require('../lib/systemInfo');

// Admin-only maintenance actions. Panel restart is delayed until the HTTP response is sent.
router.post('/system/restart-panel', (req, res) => {
  try {
    audit.log('admin', req.session.username, 'panel_restart', 'Redémarrage du service control-panel.service demandé', null);
    res.redirect('/admin/system?success=' + encodeURIComponent('Redémarrage du panel demandé. La page va se reconnecter dans quelques secondes.'));
    const child = spawn('/bin/sh', ['-c', 'sleep 2; systemctl restart control-panel.service'], { detached: true, stdio: 'ignore' });
    child.unref();
  } catch (e) {
    res.redirect('/admin/system?error=' + encodeURIComponent('Impossible de demander le redémarrage : ' + e.message));
  }
});

router.post('/system/reboot-server', (req, res) => {
  if (String(req.body.confirm_reboot || '') !== 'REBOOT') {
    return res.redirect('/admin/system?error=' + encodeURIComponent('Confirmation de redémarrage du VPS manquante.'));
  }
  try {
    audit.log('admin', req.session.username, 'server_reboot', 'Redémarrage complet du VPS demandé', null);
    res.redirect('/admin/system?success=' + encodeURIComponent('Redémarrage du VPS demandé. Le serveur peut être indisponible pendant quelques minutes.'));
    const child = spawn('/bin/sh', ['-c', 'sleep 3; systemctl reboot'], { detached: true, stdio: 'ignore' });
    child.unref();
  } catch (e) {
    res.redirect('/admin/system?error=' + encodeURIComponent('Impossible de demander le redémarrage du VPS : ' + e.message));
  }
});

// AWS CloudFront usage metrics are read-only. AWS credentials must be supplied by an
// instance role or AWS CLI profile; no secret keys are stored in the panel database.
router.get('/system/cloudfront-usage', (req, res) => {
  const distributionId = String(process.env.CLOUDFRONT_DISTRIBUTION_ID || '').trim();
  if (!distributionId) return res.status(503).json({ error: 'CLOUDFRONT_DISTRIBUTION_ID absent du fichier .env.' });
  execFile('aws', ['--version'], { timeout: 5000 }, (versionErr) => {
    if (versionErr) return res.status(503).json({ error: 'AWS CLI absent. Installez AWS CLI v2 et configurez un rôle IAM ou un profil AWS.' });
    const end = new Date();
    const start = new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
    const iso = d => d.toISOString();
    const common = ['cloudwatch', 'get-metric-statistics', '--namespace', 'AWS/CloudFront', '--dimensions', `Name=DistributionId,Value=${distributionId}`, 'Name=Region,Value=Global', '--start-time', iso(start), '--end-time', iso(end), '--period', '86400', '--statistics', 'Sum', '--region', 'us-east-1', '--output', 'json'];
    const getMetric = (metric) => new Promise((resolve, reject) => {
      execFile('aws', [...common, '--metric-name', metric], { timeout: 20000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) return reject(new Error((stderr || err.message || 'Erreur AWS').trim()));
        try { resolve(JSON.parse(stdout).Datapoints || []); } catch (e) { reject(e); }
      });
    });
    Promise.all([getMetric('BytesDownloaded'), getMetric('Requests')]).then(([bytes, requests]) => {
      const sum = rows => rows.reduce((n, x) => n + Number(x.Sum || 0), 0);
      res.json({ distributionId, periodDays: 30, bytesDownloaded: sum(bytes), requests: sum(requests), source: 'AWS CloudWatch / AWS/CloudFront' });
    }).catch(e => res.status(502).json({ error: 'Lecture CloudFront impossible : ' + e.message }));
  });
});

router.get('/system', (req, res) => {
  const iface = trafficMonitor.getDefaultInterface();
  const subadminConsumption = db.prepare('SELECT * FROM subadmins ORDER BY created_at DESC').all().map((subadmin) => {
    const resellers = db.prepare('SELECT * FROM resellers WHERE subadmin_id = ? ORDER BY created_at DESC').all(subadmin.id).map((reseller) => {
      const stats = quota.getResellerStats(reseller);
      return {
        id: reseller.id, username: reseller.username, quotaGb: reseller.data_quota_gb,
        consumedGb: stats.consumedTotalGb,
        historicalGb: Math.max(0, Number(reseller.consumed_quota_gb || 0) - Number(reseller.quota_reset_offset_gb || 0)),
        clients: stats.clients.map((client) => ({
          identifier: client.identifier, type: client.type, status: client.status, usageGb: client.usageGb
        }))
      };
    });
    return {
      id: subadmin.id, username: subadmin.username, status: subadmin.status,
      quotaGb: subadmin.data_quota_gb, resellerCount: resellers.length,
      clientCount: resellers.reduce((n, r) => n + r.clients.length, 0),
      consumedGb: resellers.reduce((n, r) => n + r.consumedGb, 0), resellers
    };
  });
  const memTotal = os.totalmem(), memFree = os.freemem();
  let diskPercent = null;
  try {
    const diskLine = execFileSync('df', ['-P', '/'], { timeout: 2500, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim().split('\n').slice(-1)[0];
    const match = diskLine.match(/(\d+)%/);
    if (match) diskPercent = Number(match[1]);
  } catch (_) {}
  const serverHealth = {
    cpuCount: os.cpus().length, load1: os.loadavg()[0],
    ramTotal: memTotal, ramUsed: memTotal - memFree,
    ramPercent: memTotal ? Math.round((memTotal - memFree) / memTotal * 100) : null,
    diskPercent
  };
  res.render('admin/system', { subadminConsumption, serverHealth,
    cloudHosts: cloudHostsLib.view(),
    protocols: protocolManager.getProtocolsWithStatus(),
    iface,
    totals: iface ? trafficMonitor.getTotalsSinceBoot(iface) : { rx: null, tx: null },
    vnstatInstalled: trafficMonitor.vnstatAvailable(),
    torrentBlockEnabled: torrentBlock.isEnabled(),
    osName: systemInfo.getOsName(),
    serverIp: systemInfo.getServerIp(),
    uptime: systemInfo.getUptime(),
    error: req.query.error, success: req.query.success
  });
});

router.get('/system/traffic', async (req, res) => {
  const iface = trafficMonitor.getDefaultInterface();
  if (!iface) return res.json({ error: 'no_interface' });
  const rate = await trafficMonitor.getLiveRate(iface);
  const totals = trafficMonitor.getTotalsSinceBoot(iface);
  res.json({ iface, rate, totals });
});

router.post('/system/torrent-block', (req, res) => {
  try {
    const enabled = torrentBlock.setEnabled(req.body.enabled === '1');
    audit.log('admin', req.session.username, 'torrent_block_toggle', `Torrent blocking ${enabled ? 'enabled' : 'disabled'}`, null);
    res.redirect('/admin/system?success=' + encodeURIComponent(enabled ? 'Torrent blocking enabled.' : 'Torrent blocking disabled.'));
  } catch (e) {
    res.redirect('/admin/system?error=' + encodeURIComponent(e.message));
  }
});

// ---- Control Panel : fiche de connexion, débit individuel, Cloud Hosts, sauvegardes ----
router.get('/clients/:clientId/card', (req, res) => {
  const client = db.prepare('SELECT * FROM clients WHERE id = ? AND deleted = 0').get(req.params.clientId);
  if (!client) return res.redirect('/admin?error=' + encodeURIComponent('Client introuvable.'));
  connectionCard.render(req, res, client, '/admin/resellers/' + client.reseller_id);
});

router.get('/clients/:clientId/traffic', (req, res) => {
  const client = db.prepare('SELECT * FROM clients WHERE id = ? AND deleted = 0').get(req.params.clientId);
  if (!client) return res.status(404).json({ error: 'Client introuvable.' });
  res.json(clientTraffic.sample(client));
});

router.post('/system/cloud-hosts', (req, res) => {
  try {
    const item = cloudHostsLib.add(req.body.host, req.body.label);
    audit.log('admin', req.session.username, 'cloud_host_add', 'Cloud Host ajouté : ' + item.host, null);
    res.redirect('/admin/system?success=' + encodeURIComponent('Domaine ajouté.'));
  } catch (e) {
    res.redirect('/admin/system?error=' + encodeURIComponent(e.message));
  }
});

router.post('/system/cloud-hosts/:id/activate', (req, res) => {
  try {
    const item = cloudHostsLib.activate(req.params.id);
    audit.log('admin', req.session.username, 'cloud_host_activate', 'Cloud Host actif : ' + item.host, null);
    res.redirect('/admin/system?success=' + encodeURIComponent('Domaine par défaut mis à jour : ' + item.host));
  } catch (e) {
    res.redirect('/admin/system?error=' + encodeURIComponent(e.message));
  }
});

router.post('/system/cloud-hosts/:id/delete', (req, res) => {
  try {
    const item = cloudHostsLib.remove(req.params.id);
    audit.log('admin', req.session.username, 'cloud_host_delete', 'Cloud Host retiré : ' + item.host, null);
    res.redirect('/admin/system?success=' + encodeURIComponent('Domaine retiré.'));
  } catch (e) {
    res.redirect('/admin/system?error=' + encodeURIComponent(e.message));
  }
});

router.get('/backups', (req, res) => {
  try { res.json({ backups: backupsLib.list() }); } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/backups', (req, res) => {
  try {
    const out = backupsLib.create();
    audit.log('admin', req.session.username, 'backup_create', 'Sauvegarde créée : ' + out.name, null);
    res.json(out);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.get('/backups/:name/download', (req, res) => {
  try {
    const file = backupsLib.resolve(req.params.name);
    audit.log('admin', req.session.username, 'backup_download', 'Sauvegarde téléchargée : ' + req.params.name, null);
    res.download(file, req.params.name);
  } catch (e) { res.status(404).send('Sauvegarde introuvable.'); }
});

router.post('/backups/:name/restore', (req, res) => {
  try {
    const out = backupsLib.restore(req.params.name);
    audit.log('admin', req.session.username, 'backup_restore',
      'Restauration depuis ' + req.params.name + ' (copie de sécurité : ' + out.safetyBackup + ')', null);
    res.json(out);
  } catch (e) { res.status(500).json({ error: e.message }); }
});


// ---- Hierarchical management: principal admin -> sub-admins -> reseller panels ----
router.get('/subadmins', (req, res) => {
  const rows = db.prepare(`SELECT s.*, COUNT(r.id) AS reseller_count,
    COALESCE(SUM(r.data_quota_gb),0) AS allocated_gb
    FROM subadmins s LEFT JOIN resellers r ON r.subadmin_id=s.id
    GROUP BY s.id ORDER BY s.created_at DESC`).all();
  const createdAccountNotice = req.session.createdAccountNotice || null;
  delete req.session.createdAccountNotice;
  res.render('admin/subadmins', { subadmins: rows, createdAccountNotice, error: req.query.error, success: req.query.success });
});

router.post('/subadmins', (req, res) => {
  try {
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '') || generatePanelPassword();
    const gb = Number(req.body.data_quota_gb);
    if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) throw new Error('Identifiant: 3 à 32 caractères (lettres, chiffres, . _ -).');
    if (password.length < 8) throw new Error('Mot de passe: 8 caractères minimum.');
    if (!Number.isFinite(gb) || gb <= 0) throw new Error('Le quota doit être supérieur à 0 Go.');
    if (db.prepare('SELECT 1 FROM admins WHERE username=? UNION SELECT 1 FROM resellers WHERE username=? UNION SELECT 1 FROM subadmins WHERE username=?').get(username, username, username)) throw new Error('Cet identifiant existe déjà.');
    db.prepare('INSERT INTO subadmins(username,password_hash,data_quota_gb) VALUES(?,?,?)').run(username,bcrypt.hashSync(password,10),gb);
    audit.log('admin', req.session.username, 'subadmin_create', `Sous-admin créé: ${username} (${gb} Go)`, null);
    rememberCreatedPanel(req, 'Sous-administrateur', username, password);
    res.redirect('/admin/subadmins?success='+encodeURIComponent('Sous-admin créé.'));
  } catch(e) { res.redirect('/admin/subadmins?error='+encodeURIComponent(e.message)); }
});

router.post('/subadmins/:id/edit', (req, res) => {
  try {
    const id = Number(req.params.id);
    const row = db.prepare('SELECT * FROM subadmins WHERE id=?').get(id);
    if (!row) throw new Error('Sous-admin introuvable.');
    const username = String(req.body.username || '').trim();
    const password = String(req.body.new_password || '');
    const gb = Number(req.body.data_quota_gb);
    if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) throw new Error('Identifiant: 3 à 32 caractères (lettres, chiffres, . _ -).');
    if (!Number.isFinite(gb) || gb <= 0) throw new Error('Le quota doit être supérieur à 0 Go.');
    if (password && password.length < 8) throw new Error('Le nouveau mot de passe doit contenir au moins 8 caractères.');
    const allocated = db.prepare('SELECT COALESCE(SUM(data_quota_gb),0) AS n FROM resellers WHERE subadmin_id=?').get(id).n;
    if (gb < allocated) throw new Error(`Quota insuffisant : ${allocated} Go sont déjà attribués aux revendeurs.`);
    const duplicate = db.prepare('SELECT 1 FROM admins WHERE username=? UNION SELECT 1 FROM resellers WHERE username=? UNION SELECT 1 FROM subadmins WHERE username=? AND id<>?').get(username, username, username, id);
    if (duplicate) throw new Error('Cet identifiant est déjà utilisé.');
    if (password) {
      db.prepare('UPDATE subadmins SET username=?, password_hash=?, data_quota_gb=? WHERE id=?').run(username, bcrypt.hashSync(password, 10), gb, id);
    } else {
      db.prepare('UPDATE subadmins SET username=?, data_quota_gb=? WHERE id=?').run(username, gb, id);
    }
    audit.log('admin', req.session.username, 'subadmin_edit', `Sous-admin ${row.username} modifié${password ? ' (mot de passe changé)' : ''}`, null);
    res.redirect('/admin/subadmins?success=' + encodeURIComponent('Sous-admin mis à jour.'));
  } catch (e) {
    res.redirect('/admin/subadmins?error=' + encodeURIComponent(e.message));
  }
});

router.post('/subadmins/:id/quota', (req, res) => {
  try {
    const id=Number(req.params.id), gb=Number(req.body.data_quota_gb);
    const row=db.prepare('SELECT * FROM subadmins WHERE id=?').get(id);
    if(!row) throw new Error('Sous-admin introuvable.');
    const allocated=db.prepare('SELECT COALESCE(SUM(data_quota_gb),0) AS n FROM resellers WHERE subadmin_id=?').get(id).n;
    if(!Number.isFinite(gb) || gb < allocated || gb <= 0) throw new Error(`Quota minimum requis: ${allocated} Go déjà attribués.`);
    db.prepare('UPDATE subadmins SET data_quota_gb=? WHERE id=?').run(gb,id);
    res.redirect('/admin/subadmins?success='+encodeURIComponent('Quota mis à jour.'));
  } catch(e) { res.redirect('/admin/subadmins?error='+encodeURIComponent(e.message)); }
});


router.post('/subadmins/:id/toggle', (req, res) => {
  const row = db.prepare(
    'SELECT * FROM subadmins WHERE id = ?'
  ).get(req.params.id);

  if (!row) {
    return res.redirect('/admin/subadmins?error=' +
      encodeURIComponent('Sous-admin introuvable'));
  }

  const status = row.status === 'active'
    ? 'locked_manual'
    : 'active';

  db.prepare(
    'UPDATE subadmins SET status = ? WHERE id = ?'
  ).run(status, row.id);

  clientsLib.syncSubadminClients(row.id);

  res.redirect('/admin/subadmins?success=' +
    encodeURIComponent('Statut mis à jour.'));
});


router.post('/subadmins/:id/delete', (req,res)=>{
  const id=Number(req.params.id);
  const count=db.prepare('SELECT COUNT(*) AS n FROM resellers WHERE subadmin_id=?').get(id).n;
  if(count) return res.redirect('/admin/subadmins?error='+encodeURIComponent('Transférez ou supprimez les panels revendeurs avant de supprimer ce sous-admin.'));
  db.prepare('DELETE FROM subadmins WHERE id=?').run(id);
  res.redirect('/admin/subadmins?success='+encodeURIComponent('Sous-admin supprimé.'));
});

module.exports = router;
