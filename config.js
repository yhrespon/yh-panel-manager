// Central configuration. Server-specific values are loaded from .env.
const path = require('path');
const root = __dirname;
const env = process.env;
const num = (name, fallback) => {
  const value = Number(env[name]);
  return Number.isInteger(value) && value > 0 && value <= 65535 ? value : fallback;
};
const bool = (name, fallback=false) => env[name] == null ? fallback : /^(1|true|yes)$/i.test(env[name]);

module.exports = {
  VERSION: '2.1.0',
  APP_NAME: (env.APP_NAME || 'FIFASTORE').trim().slice(0, 48),
  PORT: num('PORT', 3000),
  DOMAIN: env.DOMAIN || 'localhost',
  TLS_MODE: env.TLS_MODE || 'nginx',
  BEHIND_TLS_PROXY: bool('BEHIND_TLS_PROXY', true),
  SESSION_SECRET: env.SESSION_SECRET || '',
  CERT_PATH: env.CERT_PATH || '',
  KEY_PATH: env.KEY_PATH || '',
  DB_DIR: env.DB_DIR || '/etc/control-panel',
  SSH_USERS_DB: env.SSH_USERS_DB || '/etc/control-panel/users.db',
  BANDWIDTH_DIR: env.BANDWIDTH_DIR || '/etc/control-panel/bandwidth',
  ZIVPN_DIR: env.ZIVPN_DIR || '/etc/zivpn',
  ZIVPN_CONFIG_FILE: env.ZIVPN_CONFIG_FILE || '/etc/zivpn/config.json',
  ZIVPN_META_FILE: env.ZIVPN_META_FILE || '/etc/zivpn/passwords_meta.json',
  DNSTT_CONFIG_FILE: env.DNSTT_CONFIG_FILE || '/etc/control-panel/dnstt_info.conf',
  EDGE_CERT_INFO_FILE: env.EDGE_CERT_INFO_FILE || '/etc/control-panel/edge_cert.conf',
  EDGE_PUBLIC_HTTP_PORT: num('EDGE_PUBLIC_HTTP_PORT', 80),
  EDGE_PUBLIC_TLS_PORT: num('EDGE_PUBLIC_TLS_PORT', 443),
  PANEL_DB_FILE: env.PANEL_DB_FILE || path.join(root, 'db', 'panel.sqlite3'),
  MENU_SCRIPT_PATH: env.MENU_SCRIPT_PATH || '/usr/local/bin/menu',
  SYSTEM_USERS_GROUP: env.SYSTEM_USERS_GROUP || 'panelusers',
  PROTOCOLS: [
    { key: 'ssh', label: 'SSH direct' },
    { key: 'ssh_ws', label: 'SSH WebSocket' },
    { key: 'ssh_tls', label: 'SSH TLS / SNI' },
    { key: 'slowdns', label: 'SlowDNS' },
    { key: 'zivpn', label: 'ZiVPN' }
  ]
};
