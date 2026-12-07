
const db = require('../db/database');

function accountIsActive(req) {
  if (!req.session) return false;

  const role = req.session.role;
  const username = req.session.username;

  if (role === 'admin') return true;
  if (!username) return false;

  if (role === 'subadmin') {
    const row = db.prepare(
      'SELECT status FROM subadmins WHERE username = ?'
    ).get(username);

    return !!row && row.status === 'active';
  }

  if (role === 'reseller') {
    const row = db.prepare(`
      SELECT r.status AS reseller_status,
             s.status AS subadmin_status
      FROM resellers r
      LEFT JOIN subadmins s ON s.id = r.subadmin_id
      WHERE r.username = ?
    `).get(username);

    return !!row &&
      row.reseller_status === 'active' &&
      (row.subadmin_status === null ||
       row.subadmin_status === 'active');
  }

  return false;
}

function rejectBlocked(req, res) {
  if (req.session && req.session.destroy) {
    return req.session.destroy(() => res.redirect('/login'));
  }
  return res.redirect('/login');
}

function requireAdmin(req, res, next) {
  if (req.session && req.session.role === 'admin') return next();
  return res.redirect('/login');
}

function requireReseller(req, res, next) {
  if (req.session &&
      req.session.role === 'reseller' &&
      accountIsActive(req)) return next();

  return rejectBlocked(req, res);
}

function requireSubadmin(req, res, next) {
  if (req.session &&
      req.session.role === 'subadmin' &&
      accountIsActive(req)) return next();

  return rejectBlocked(req, res);
}

function requireAny(req, res, next) {
  if (!req.session) return res.redirect('/login');

  if (req.session.role === 'admin') return next();

  if (
    (req.session.role === 'subadmin' ||
     req.session.role === 'reseller') &&
    accountIsActive(req)
  ) return next();

  return rejectBlocked(req, res);
}

module.exports = {
  requireAdmin,
  requireReseller,
  requireSubadmin,
  requireAny
};
