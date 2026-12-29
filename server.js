import express from 'express';
import { randomBytes } from 'node:crypto';
import { db, hash, verify, tx } from './db.js';
const { ADMIN_EMAIL, ADMIN_PASSWORD, PORT = 3000, NODE_ENV } = process.env;
if (ADMIN_EMAIL && ADMIN_PASSWORD)
  db.prepare("INSERT OR IGNORE INTO users(email,pass,role) VALUES(?,?,'admin')").run(ADMIN_EMAIL.toLowerCase(), hash(ADMIN_PASSWORD));

const q = (s, ...a) => db.prepare(s).all(...a);
const one = (s, ...a) => db.prepare(s).get(...a);
const run = (s, ...a) => db.prepare(s).run(...a);
const fail = (m, code = 400) => { throw Object.assign(new Error(m), { code }); };
const text = (v, max = 1000) => (typeof v === 'string' && v.trim() && v.length <= max) ? v.trim() : fail('Field khali ya bahut lamba hai');
const int = v => Number.isSafeInteger(v) && v > 0 && v <= 1e9 ? v : fail('Sahi number daalo');

const app = express();
app.use(express.json({ limit: '10kb' }), express.static('public'));
const hits = new Map();
setInterval(() => hits.clear(), 60000).unref();
app.use('/api', (req, res, next) => {
  const n = (hits.get(req.ip) || 0) + 1; hits.set(req.ip, n);
  if (n > 120) return res.status(429).json({ error: 'Thodi der baad try karo' });
  if (req.method !== 'GET' && !req.is('application/json')) return res.status(415).json({ error: 'JSON bhejo' });
  const t = /(?:^|; )sid=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1];
  req.user = t && one('SELECT u.id,u.email,u.role,u.balance FROM sessions s JOIN users u ON u.id=s.user_id WHERE token=? AND expires>?', t, Date.now());
  req.token = t; next();
});
const auth = (req, res, next) => req.user ? next() : res.status(401).json({ error: 'Login karo' });
const admin = (req, res, next) => req.user?.role === 'admin' ? next() : res.status(403).json({ error: 'Sirf admin' });
function login(res, id) {
  const t = randomBytes(32).toString('hex');
  run('INSERT INTO sessions VALUES(?,?,?)', t, id, Date.now() + 7 * 864e5);
  res.cookie('sid', t, { httpOnly: true, sameSite: 'strict', secure: NODE_ENV === 'production', maxAge: 7 * 864e5 }).json({ ok: true });
}
app.post('/api/register', (req, res) => {
  const email = text(req.body.email, 200).toLowerCase(), pass = text(req.body.password, 100);
  if (!email.includes('@') || pass.length < 8) fail('Sahi email aur 8+ character password do');
  if (one('SELECT 1 FROM users WHERE email=?', email)) fail('Email pehle se registered hai');
  login(res, run('INSERT INTO users(email,pass) VALUES(?,?)', email, hash(pass)).lastInsertRowid);
});
app.post('/api/login', (req, res) => {
  const u = one('SELECT * FROM users WHERE email=?', text(req.body.email, 200).toLowerCase());
  if (!u || !verify(text(req.body.password, 100), u.pass)) fail('Email ya password galat', 401);
  login(res, u.id);
});
app.post('/api/logout', auth, (req, res) => { run('DELETE FROM sessions WHERE token=?', req.token); res.clearCookie('sid').json({ ok: true }); });

app.get('/api/data', auth, (req, res) => {
  const a = req.user.role === 'admin', w = a ? '' : 'WHERE o.user_id=' + Number(req.user.id);
  res.json({ user: req.user,
    services: q(`SELECT * FROM services ${a ? '' : 'WHERE active=1'}`),
    orders: q(`SELECT o.*,s.name,u.email FROM orders o JOIN services s ON s.id=o.service_id JOIN users u ON u.id=o.user_id ${w} ORDER BY o.id DESC`),
    ledger: q(`SELECT o.*,u.email FROM ledger o JOIN users u ON u.id=o.user_id ${w} ORDER BY o.id DESC`),
    tickets: q(`SELECT o.*,u.email FROM tickets o JOIN users u ON u.id=o.user_id ${w} ORDER BY o.id DESC`),
    stats: a ? one("SELECT (SELECT COUNT(*) FROM users WHERE role='user') users, COUNT(*) orders, COALESCE(SUM(status='pending'),0) pending, COALESCE(SUM(CASE WHEN status='completed' THEN price END),0) revenue FROM orders") : null });
});
app.post('/api/orders', auth, (req, res) => {
  const brief = text(req.body.brief);
  tx(() => {
    const s = one('SELECT * FROM services WHERE id=? AND active=1', int(req.body.serviceId)) || fail('Service nahi mili');
    if (!run('UPDATE users SET balance=balance-? WHERE id=? AND balance>=?', s.price, req.user.id, s.price).changes) fail('Balance kam hai');
    const id = run('INSERT INTO orders(user_id,service_id,brief,price) VALUES(?,?,?,?)', req.user.id, s.id, brief, s.price).lastInsertRowid;
    run('INSERT INTO ledger(user_id,amount,ref) VALUES(?,?,?)', req.user.id, -s.price, 'order-' + id);
  });
  res.json({ ok: true });
});
app.post('/api/tickets', auth, (req, res) => { run('INSERT INTO tickets(user_id,message) VALUES(?,?)', req.user.id, text(req.body.message)); res.json({ ok: true }); });

app.post('/api/admin/services', auth, admin, (req, res) => {
  run('INSERT INTO services(name,category,price) VALUES(?,?,?)', text(req.body.name, 100), text(req.body.category, 50), int(req.body.price)); res.json({ ok: true });
});
app.post('/api/admin/toggle', auth, admin, (req, res) => { run('UPDATE services SET active=1-active WHERE id=?', int(req.body.id)); res.json({ ok: true }); });
app.post('/api/admin/credit', auth, admin, (req, res) => {
  const amount = int(req.body.amount), ref = 'pay-' + text(req.body.ref, 100);
  tx(() => {
    const u = one('SELECT id FROM users WHERE email=?', text(req.body.email, 200).toLowerCase()) || fail('User nahi mila');
    if (one('SELECT 1 FROM ledger WHERE ref=?', ref)) fail('Ye payment reference use ho chuka hai');
    run('INSERT INTO ledger(user_id,amount,ref) VALUES(?,?,?)', u.id, amount, ref);
    run('UPDATE users SET balance=balance+? WHERE id=?', amount, u.id);
  });
  res.json({ ok: true });
});
app.post('/api/admin/status', auth, admin, (req, res) => {
  const status = ['processing', 'completed', 'cancelled'].includes(req.body.status) ? req.body.status : fail('Galat status');
  tx(() => {
    const o = one('SELECT * FROM orders WHERE id=?', int(req.body.id)) || fail('Order nahi mila');
    if (['completed', 'cancelled'].includes(o.status)) fail('Order band ho chuka hai');
    run('UPDATE orders SET status=? WHERE id=?', status, o.id);
    if (status === 'cancelled') {
      run('UPDATE users SET balance=balance+? WHERE id=?', o.price, o.user_id);
      run('INSERT INTO ledger(user_id,amount,ref) VALUES(?,?,?)', o.user_id, o.price, 'refund-' + o.id);
    }
  });
  res.json({ ok: true });
});
app.post('/api/admin/reply', auth, admin, (req, res) => { run('UPDATE tickets SET reply=? WHERE id=?', text(req.body.reply), int(req.body.id)); res.json({ ok: true }); });
app.use((e, req, res, next) => {
  const code = typeof e.code === 'number' ? e.code : e.status || 500;
  if (code === 500) console.error(e);
  res.status(code).json({ error: code === 500 ? 'Server error' : e.message });
});
app.listen(PORT, () => console.log(`http://localhost:${PORT}`));
