// Control Panel - fiche de connexion (affichée juste après la création d'un compte et à la demande).
const clientsLib = require('./clients');
const connectionInfo = require('./connectionInfo');
const payloadLib = require('./payload');
const config = require('../config');

function build(client, lang) {
  const fr = lang !== 'en';
  const protocols = JSON.parse(client.protocols || '[]');
  const host = connectionInfo.getHost();
  const password = clientsLib.getClientPassword(client) || '';
  const fields = [];

  if (client.type === 'ssh') {
    fields.push({ key: 'host', label: 'SSH Host', value: host });
    fields.push({ key: 'port', label: 'SSH Port', value: connectionInfo.getSshPort() });
    fields.push({ key: 'user', label: 'Username', value: client.identifier });
    fields.push({ key: 'pass', label: 'Password', value: password });

    const httpMode = protocols.some((p) => p === 'ssh_ws' || p === 'ssh_tls');
    if (httpMode) {
      const edge = connectionInfo.serviceActive('haproxy') || connectionInfo.serviceActive('nginx');
      if (edge) {
        fields.push({ key: 'httpport', label: fr ? 'Port HTTP (payload)' : 'HTTP port (payload)', value: '80' });
        if (protocols.includes('ssh_tls')) {
          fields.push({ key: 'tlsport', label: fr ? 'Port TLS' : 'TLS port', value: '443' });
          fields.push({ key: 'sni', label: 'SNI', value: connectionInfo.getEdgeDomain() || host });
        }
      }
      const payload = payloadLib.build();
      fields.push({
        key: 'payload', label: 'Payload', long: true, copy: !!payload,
        value: payload || (fr ? 'Aucun Cloud Host actif : ajoutez-en un dans Système.' : 'No active Cloud Host: add one in System.')
      });
    }
  } else {
    fields.push({ key: 'host', label: 'ZiVPN Host', value: host });
    fields.push({ key: 'port', label: fr ? 'Port UDP' : 'UDP port', value: connectionInfo.getZivpnPort() });
    fields.push({ key: 'pass', label: 'Password', value: password });
  }

  const meta = [];
  meta.push((fr ? 'Expire : ' : 'Expires: ') + (client.expiry_date || (fr ? 'jamais' : 'never')));
  if (client.type === 'ssh') meta.push((fr ? 'Connexions max : ' : 'Max connections: ') + client.max_connections);
  meta.push((fr ? 'Quota : ' : 'Quota: ') + (client.quota_gb == null ? (fr ? 'illimité' : 'unlimited') : client.quota_gb + ' Go'));

  const bar = '━━━━━━━━━━━━━━━━';
  const text = [bar, config.APP_NAME, bar];
  fields.forEach((f) => {
    if (f.long && !f.copy) return;
    if (f.long) { text.push(f.label + ' :'); text.push(f.value); } else text.push(f.label + ' : ' + f.value);
  });
  text.push(...meta, bar);

  return { service: config.APP_NAME, type: client.type, fields, meta, text: text.join('\n') };
}

function render(req, res, client, backUrl) {
  const notice = req.session ? req.session.cardNotice || null : null;
  if (req.session) delete req.session.cardNotice;
  const card = build(client, res.locals.lang);
  res.set('Cache-Control', 'no-store');
  res.render('connection_card', { card, backUrl, notice });
}

module.exports = { build, render };
