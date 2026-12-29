const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const rs = p => '₹' + (p / 100).toFixed(2);
async function api(path, body) {
  const r = await fetch('/api/' + path, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || 'Error'), { status: r.status });
  return d;
}
const sec = (title, html) => `<section><h2>${title}</h2>${html || 'Abhi kuch nahi hai.'}</section>`;
const form = (path, fields, label) => `<form data-api="${path}">${fields}<button>${label}</button></form>`;
const input = (name, ph, type = 'text') => `<input name="${name}" type="${type}" placeholder="${ph}" aria-label="${ph}" required>`;

async function render() {
  let d;
  try { d = await api('data'); } catch (e) {
    if (e.status !== 401) return $('#msg').textContent = e.message;
    $('#out').hidden = true;
    const f = input('email', 'Email', 'email') + input('password', 'Password (8+)', 'password');
    return $('#app').innerHTML = sec('Login', form('login', f, 'Login')) + sec('Naya account', form('register', f, 'Register'));
  }
  $('#out').hidden = false;
  const a = d.user.role === 'admin';
  const orders = d.orders.map(o => `<div class="row">#${o.id} <b>${esc(o.name)}</b> ${rs(o.price)}, ${o.status}<br>${a ? esc(o.email) + ': ' : ''}${esc(o.brief)}
    ${a && !['completed', 'cancelled'].includes(o.status) ? form('admin/status', `<input type="hidden" name="id" value="${o.id}"><select name="status"><option>processing</option><option>completed</option><option>cancelled</option></select>`, 'Status badlo') : ''}</div>`).join('');
  const tickets = d.tickets.map(t => `<div class="row">${a ? esc(t.email) + ': ' : ''}${esc(t.message)}<br><i>${esc(t.reply || 'Reply pending')}</i>
    ${a && !t.reply ? form('admin/reply', `<input type="hidden" name="id" value="${t.id}">` + input('reply', 'Reply'), 'Reply bhejo') : ''}</div>`).join('');
  const ledger = d.ledger.map(l => `<div class="row">${a ? esc(l.email) + ' ' : ''}${rs(l.amount)}, ${esc(l.ref)}, ${l.created}</div>`).join('');
  const active = d.services.filter(s => s.active);
  $('#app').innerHTML = (a
    ? sec('Overview', `Users ${d.stats.users}, orders ${d.stats.orders}, pending ${d.stats.pending}, completed revenue ${rs(d.stats.revenue)}`)
      + sec('Service jodo', form('admin/services', input('name', 'Service name') + input('category', 'Category') + input('price', 'Price (₹)', 'number'), 'Service save karo'))
      + sec('Services', d.services.map(s => `<div class="row">${esc(s.name)} ${rs(s.price)} ${form('admin/toggle', `<input type="hidden" name="id" value="${s.id}">`, s.active ? 'Band karo' : 'Chalu karo')}</div>`).join(''))
      + sec('Wallet me paisa jodo', form('admin/credit', input('email', 'User email', 'email') + input('amount', 'Amount (₹)', 'number') + input('ref', 'UPI/bank reference (verify karke)'), 'Credit karo'))
    : sec('Balance ' + rs(d.user.balance), 'Paise add karne ke liye support ticket bhejo.')
      + sec('Naya order', active.length ? form('orders', `<select name="serviceId">${active.map(s => `<option value="${s.id}">${esc(s.category)}: ${esc(s.name)} ${rs(s.price)}</option>`).join('')}</select><textarea name="brief" placeholder="Kaam ki detail aur file link" required></textarea>`, 'Order karo') : ''))
    + sec('Orders', orders) + sec('Transactions', ledger)
    + sec('Support', (a ? '' : form('tickets', input('message', 'Aapka sawal'), 'Ticket bhejo')) + tickets);
}
document.addEventListener('submit', async e => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData(e.target));
  for (const k of ['id', 'serviceId']) if (k in body) body[k] = Number(body[k]);
  for (const k of ['price', 'amount']) if (k in body) body[k] = Math.round(Number(body[k]) * 100);
  try { $('#msg').textContent = ''; await api(e.target.dataset.api, body); await render(); } catch (x) { $('#msg').textContent = x.message; }
});
$('#out').onclick = async () => { await api('logout', {}); render(); };
const setT = t => { document.documentElement.dataset.t = t; try { localStorage.t = t; } catch {} };
try { setT(localStorage.t || (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light')); } catch {}
$('#theme').onclick = () => setT(document.documentElement.dataset.t === 'dark' ? 'light' : 'dark');
render();
