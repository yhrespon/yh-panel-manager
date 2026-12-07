// Control Panel - débit individuel d'un compte SSH, calculé depuis le compteur de consommation (fichier .usage).
// Le compteur est mis à jour par le service de bande passante de menu.sh : le débit affiché est donc une moyenne
// entre deux relevés, pas une mesure instantanée par paquet. Upload et download ne sont pas séparés.
const system = require('./system');

const last = new Map(); // clientId -> { bytes, at }

function sample(client) {
  if (client.type !== 'ssh') return { error: 'Disponible uniquement pour les comptes SSH.' };
  const bytes = system.readSshUsageBytes(client.identifier);
  const now = Date.now();
  const prev = last.get(client.id);
  last.set(client.id, { bytes, at: now });
  if (!prev) return { sampled: false };
  const dt = (now - prev.at) / 1000;
  if (dt <= 0) return { sampled: false };
  return { sampled: true, bytesPerSecond: Math.max(0, (bytes - prev.bytes) / dt) };
}

module.exports = { sample };
