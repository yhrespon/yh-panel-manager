// Control Panel - payload dynamique : [host] est remplacé par le Cloud Host actif.
// [crlf] et [ua] restent tels quels : ce sont des balises de l'application cliente (HTTP Injector, etc.).
const cloudHosts = require('./cloudHosts');

const BUG_HOSTS = 'FoxNews.com;www.epicgames.com;us.shop.battle.net;unity3d.com;www.icloud.com;www.bing.com;www.samsung.com;store.nintendo.com.br;www.garena.com;n41-06-05.opera-mini.net';

const TEMPLATE =
  'GET / HTTP/1.1[crlf]' + BUG_HOSTS + '[crlf]Host: m.batch.com[crlf][crlf]' +
  'X / HTTP/1.1[crlf]' + BUG_HOSTS + '[crlf]Host: [host][crlf][crlf]' +
  'GET /yann HTTP/1.1[crlf]Host: [host][crlf]Backend: crashlyticsreports-pa.googleapis.com[crlf]Upgrade: websocket[crlf]Connection: Upgrade[crlf]User-agent:[ua][crlf][crlf]';

// Retourne le payload avec le Cloud Host actif, ou null s'il n'y en a aucun.
function build(hostOverride) {
  const active = hostOverride ? { host: hostOverride } : cloudHosts.getActive();
  if (!active || !active.host) return null;
  return TEMPLATE.split('[host]').join(active.host);
}

module.exports = { build, TEMPLATE };
