const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../db/database');
const config = require('../config');
const quota = require('../lib/quota');
const clientsLib = require('../lib/clients');
const audit = require('../lib/audit');
const { requireSubadmin } = require('../middleware/auth');
const router = express.Router();
router.use(requireSubadmin);
function self(req) { return db.prepare('SELECT * FROM subadmins WHERE id=?').get(req.session.userId); }
function owned(id, sid) { return db.prepare('SELECT * FROM resellers WHERE id=? AND subadmin_id=?').get(id,sid); }
function allocation(sid) { return db.prepare('SELECT COALESCE(SUM(data_quota_gb),0) AS n FROM resellers WHERE subadmin_id=?').get(sid).n; }
function generatePanelPassword() { return crypto.randomBytes(12).toString('base64url'); }
function panelLoginUrl(req) {
  const forwarded = String(req.get('x-forwarded-proto') || '').split(',')[0].trim();
  const protocol = config.BEHIND_TLS_PROXY ? (forwarded || 'https') : req.protocol;
  const host = String(req.get('host') || '').replace(/[\r\n]/g, '');
  if (!host) throw new Error('Impossible de déterminer le domaine du panel.');
  return protocol + '://' + host + '/login';
}
router.get('/', (req,res)=>{
  const me=self(req); if(!me || me.status!=='active') return res.redirect('/login');
  const rows=db.prepare('SELECT * FROM resellers WHERE subadmin_id=? ORDER BY created_at DESC').all(me.id).map(r=>({...r,stats:quota.getResellerStats(r)}));
  const createdAccountNotice = req.session.createdAccountNotice || null;
  delete req.session.createdAccountNotice;
  res.render('subadmin/dashboard',{me,resellers:rows,allocated:allocation(me.id),available:Math.max(0,me.data_quota_gb-allocation(me.id)),protocols:config.PROTOCOLS,createdAccountNotice,error:req.query.error,success:req.query.success});
});
router.post('/resellers', (req,res)=>{
  try {
    const me=self(req); if(!me || me.status!=='active') throw new Error('Compte sous-admin inactif.');
    const username=String(req.body.username||'').trim();
    const password=String(req.body.password||'') || generatePanelPassword();
    const gb=Number(req.body.data_quota_gb), maxUsers=parseInt(req.body.max_users,10)||10;
    const protocols=[].concat(req.body.protocols||[]);
    if(!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) throw new Error('Identifiant invalide (3 à 32 caractères).');
    if(password.length<8) throw new Error('Mot de passe: 8 caractères minimum.');
    if(!Number.isFinite(gb)||gb<=0) throw new Error('Chaque panel revendeur doit avoir un quota GB supérieur à 0.');
    if(gb > me.data_quota_gb-allocation(me.id)+1e-9) throw new Error(`Quota insuffisant. Disponible: ${(me.data_quota_gb-allocation(me.id)).toFixed(2)} Go.`);
    if(!protocols.length || protocols.some(x=>!config.PROTOCOLS.some(p=>p.key===x))) throw new Error('Sélectionnez au moins un protocole valide.');
    const exists=db.prepare('SELECT 1 FROM admins WHERE username=? UNION SELECT 1 FROM subadmins WHERE username=? UNION SELECT 1 FROM resellers WHERE username=?').get(username,username,username);
    if(exists) throw new Error('Cet identifiant existe déjà.');
    const info=db.prepare(`INSERT INTO resellers(username,password_hash,data_quota_gb,max_users,protocols,expiry_date,notes,subadmin_id) VALUES(?,?,?,?,?,?,?,?)`).run(username,bcrypt.hashSync(password,10),gb,maxUsers,JSON.stringify(protocols),req.body.expiry_date||null,req.body.notes||'',me.id);
    audit.log('subadmin',req.session.username,'reseller_create',`Panel revendeur créé: ${username} (${gb} Go)`,info.lastInsertRowid);
    req.session.createdAccountNotice = {
      roleLabel: 'Revendeur', username, password,
      panelUrl: panelLoginUrl(req), createdAt: Date.now()
    };
    res.redirect('/subadmin?success='+encodeURIComponent('Panel revendeur créé.'));
  } catch(e) { res.redirect('/subadmin?error='+encodeURIComponent(e.message)); }
});

router.post('/clients/create', (req, res) => {
  try {
    const me = self(req);
    if (!me || me.status !== 'active') throw new Error('Compte sous-admin inactif.');
    const resellerId = Number(req.body.reseller_id);
    const reseller = Number.isInteger(resellerId) ? owned(resellerId, me.id) : null;
    if (!reseller) throw new Error('Ce revendeur ne vous appartient pas.');
    const protocols = [].concat(req.body.protocols || []);
    if (!protocols.length) throw new Error('Sélectionnez au moins un protocole.');
    if (req.body.type === 'zivpn' && (protocols.length !== 1 || protocols[0] !== 'zivpn')) throw new Error('Un compte ZiVPN doit utiliser uniquement le protocole ZiVPN.');
    if (req.body.type === 'ssh' && protocols.includes('zivpn')) throw new Error('Le protocole ZiVPN ne peut pas être utilisé pour un compte SSH.');
    const created = clientsLib.createClient(reseller.id, req.body, { type: 'subadmin', name: req.session.username });
    req.session.cardNotice = 'created';
    return req.session.save(() => res.redirect('/subadmin/clients/' + created.id + '/card'));
  } catch (e) { res.redirect('/subadmin?error=' + encodeURIComponent(e.message)); }
});

router.get('/clients/:clientId/card', (req, res) => {
  const me = self(req);
  if (!me || me.status !== 'active') return res.redirect('/login');
  const client = db.prepare('SELECT c.* FROM clients c JOIN resellers r ON r.id=c.reseller_id WHERE c.id=? AND c.deleted=0 AND r.subadmin_id=?').get(req.params.clientId, me.id);
  if (!client) return res.redirect('/subadmin?error=' + encodeURIComponent('Client introuvable ou accès refusé.'));
  connectionCard.render(req, res, client, '/subadmin');
});
router.post('/resellers/:id/toggle', (req, res) => {
  const me = self(req);
  const r = me && owned(req.params.id, me.id);

  if (!r) {
    return res.redirect('/subadmin?error=' +
      encodeURIComponent('Panel introuvable'));
  }

  const status = r.status === 'active'
    ? 'locked_manual'
    : 'active';

  db.prepare(
    'UPDATE resellers SET status = ? WHERE id = ? AND subadmin_id = ?'
  ).run(status, r.id, me.id);

  clientsLib.syncResellerClients(r.id);

  res.redirect('/subadmin?success=' +
    encodeURIComponent('Statut du revendeur mis à jour.'));
});


router.post('/resellers/:id/delete', (req,res)=>{
  const me=self(req), r=me&&owned(req.params.id,me.id); if(!r) return res.redirect('/subadmin?error=Panel%20introuvable');
  const clients=db.prepare('SELECT * FROM clients WHERE reseller_id=? AND deleted=0').all(r.id);
  for(const c of clients){try{clientsLib.deleteClient(c.id,{type:'subadmin',name:req.session.username});}catch(e){}}
  db.prepare('DELETE FROM resellers WHERE id=? AND subadmin_id=?').run(r.id,me.id);
  res.redirect('/subadmin?success='+encodeURIComponent('Panel revendeur supprimé.'));
});
router.post('/change-password',(req,res)=>{
  const pass=String(req.body.new_password||''); if(pass.length<8) return res.redirect('/subadmin?error='+encodeURIComponent('8 caractères minimum.'));
  db.prepare('UPDATE subadmins SET password_hash=? WHERE id=?').run(bcrypt.hashSync(pass,10),req.session.userId);
  res.redirect('/subadmin?success='+encodeURIComponent('Mot de passe modifié.'));
});
module.exports=router;
