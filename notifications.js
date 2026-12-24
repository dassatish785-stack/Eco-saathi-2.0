// Eco Saathi 2.0 - WhatsApp (Meta Cloud API) + Email (SMTP) notifications
const tls = require('node:tls');
const crypto = require('node:crypto');
const path = require('node:path');
const { getDb } = require('./db.js');

// Load .env if present (Node 20.12+)
try {
  process.loadEnvFile(path.join(__dirname, '.env'));
} catch (e) {
  if (e.code !== 'ENOENT') console.error('Could not read .env:', e.message);
}

const env = (key, fallback = '') => (process.env[key] || fallback).trim();

const whatsappReady = () => !!(env('WHATSAPP_ACCESS_TOKEN') && env('WHATSAPP_PHONE_NUMBER_ID'));
const emailReady = () => !!(env('SMTP_HOST') && env('SMTP_USER') && env('SMTP_PASS'));

const isEmail = (v) => typeof v === 'string' && /^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]+$/.test(v);

// Returns digits with country code (10-digit numbers are treated as Indian), or null
function normalizePhone(value) {
  let d = String(value || '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) d = '91' + d;
  return d.length >= 11 && d.length <= 15 ? d : null;
}

// ---------------- WhatsApp ----------------
async function callWhatsApp(to, content) {
  if (!whatsappReady()) return { status: 'skipped', error: 'WhatsApp is not configured in .env' };
  const phone = normalizePhone(to);
  if (!phone) return { status: 'failed', error: 'Invalid phone number' };

  const url = `https://graph.facebook.com/${env('WHATSAPP_API_VERSION', 'v23.0')}/${env('WHATSAPP_PHONE_NUMBER_ID')}/messages`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env('WHATSAPP_ACCESS_TOKEN')}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: phone, ...content }),
      signal: AbortSignal.timeout(15000)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.messages) {
      const err = data.error || {};
      return { status: 'failed', error: `${err.code || res.status}: ${err.message || 'WhatsApp API error'}` };
    }
    // "accepted" means Meta took the request. It does not prove delivery.
    return { status: 'accepted', providerId: data.messages[0].id };
  } catch (e) {
    return { status: 'failed', error: e.message };
  }
}

function sendTemplate(to, templateName, params) {
  return callWhatsApp(to, {
    type: 'template',
    template: {
      name: templateName,
      language: { code: env('WHATSAPP_TEMPLATE_LANG', 'en') },
      components: [{
        type: 'body',
        parameters: params.map(p => ({ type: 'text', text: String(p).replace(/\s+/g, ' ').trim() || '-' }))
      }]
    }
  });
}

// Free text: WhatsApp only delivers this within 24 hours of the customer's last message
const sendText = (to, body) => callWhatsApp(to, { type: 'text', text: { body } });

// ---------------- Email (SMTP over TLS, port 465) ----------------
function smtpSend(to, subject, text) {
  const host = env('SMTP_HOST');
  const from = env('EMAIL_FROM', env('SMTP_USER'));
  if (!isEmail(from)) return Promise.reject(new Error('EMAIL_FROM must be a plain email address'));

  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host, port: Number(env('SMTP_PORT', '465')), servername: host });
    let buffer = '';
    let waiting = null;
    const fail = (err) => { clearTimeout(timer); socket.destroy(); reject(err); };
    const timer = setTimeout(() => fail(new Error('SMTP timeout')), 20000);

    socket.setEncoding('utf8');
    socket.on('error', fail);
    socket.on('close', () => fail(new Error('SMTP connection closed')));
    socket.on('data', chunk => {
      buffer += chunk;
      // A reply is complete when its last line is "123 text" (space, not dash)
      if (waiting && /(^|\n)\d{3} [^\n]*\n$/.test(buffer)) {
        const reply = buffer;
        buffer = '';
        waiting(reply);
      }
    });

    const step = (command, expected) => new Promise((ok, bad) => {
      waiting = reply => {
        const code = reply.trim().split('\n').pop().slice(0, 3);
        if (code === expected) ok();
        else bad(new Error(`SMTP error: ${reply.trim().slice(0, 200)}`));
      };
      if (command !== null) socket.write(command + '\r\n');
    });

    const b64 = s => Buffer.from(s, 'utf8').toString('base64');
    const message = [
      `From: Eco Saathi <${from}>`,
      `To: <${to}>`,
      `Subject: =?UTF-8?B?${b64(subject)}?=`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${crypto.randomUUID()}@${from.split('@')[1]}>`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: base64',
      '',
      b64(text).replace(/.{76}/g, '$&\r\n')
    ].join('\r\n');

    (async () => {
      await step(null, '220');
      await step('EHLO ecosaathi.local', '250');
      await step('AUTH LOGIN', '334');
      await step(b64(env('SMTP_USER')), '334');
      await step(b64(env('SMTP_PASS')), '235');
      await step(`MAIL FROM:<${from}>`, '250');
      await step(`RCPT TO:<${to}>`, '250');
      await step('DATA', '354');
      await step(message + '\r\n.', '250');
      clearTimeout(timer);
      socket.removeAllListeners('close');
      socket.end('QUIT\r\n');
      resolve();
    })().catch(fail);
  });
}

async function sendEmail(to, subject, text) {
  if (!emailReady()) return { status: 'skipped', error: 'Email is not configured in .env' };
  if (!isEmail(to)) return { status: 'failed', error: 'Invalid email address' };
  try {
    await smtpSend(to, String(subject).replace(/[\r\n]+/g, ' '), text);
    return { status: 'accepted' };
  } catch (e) {
    return { status: 'failed', error: e.message };
  }
}

// ---------------- Log, duplicate protection, consent ----------------
function initNotifications() {
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS notification_log (
      id TEXT PRIMARY KEY,
      order_id TEXT,
      event TEXT NOT NULL,
      channel TEXT NOT NULL,
      recipient TEXT NOT NULL,
      status TEXT NOT NULL,
      provider_id TEXT,
      error TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (order_id, event, channel, recipient)
    )
  `);
}

// orderId is null for manual messages, so they are never treated as duplicates
async function deliver(orderId, event, channel, recipient, send) {
  const db = getDb();
  let id = 'ntf_' + crypto.randomBytes(8).toString('hex');
  const claim = db.prepare(`
    INSERT OR IGNORE INTO notification_log (id, order_id, event, channel, recipient, status)
    VALUES (?, ?, ?, ?, ?, 'sending')
  `).run(id, orderId, event, channel, recipient);

  if (!claim.changes) {
    const old = db.prepare(`
      SELECT id, status FROM notification_log
      WHERE order_id = ? AND event = ? AND channel = ? AND recipient = ?
    `).get(orderId, event, channel, recipient);
    if (!['failed', 'skipped'].includes(old.status)) return { status: 'duplicate' };
    id = old.id;
    db.prepare("UPDATE notification_log SET status = 'sending' WHERE id = ?").run(id);
  }

  const result = await send().catch(e => ({ status: 'failed', error: e.message }));
  db.prepare('UPDATE notification_log SET status = ?, provider_id = ?, error = ? WHERE id = ?')
    .run(result.status, result.providerId || null, result.error || null, id);
  if (result.status === 'failed') console.error(`[notify] ${channel} ${event} failed: ${result.error}`);
  return result;
}

function hasWhatsAppConsent(phone) {
  const wanted = normalizePhone(phone);
  if (!wanted) return false;
  const db = getDb();
  const customer = db.prepare('SELECT phone, whatsapp_consent FROM customers').all()
    .find(c => normalizePhone(c.phone) === wanted);
  if (customer) return customer.whatsapp_consent === 1;
  const order = db.prepare('SELECT customer_phone, whatsapp_updates FROM orders ORDER BY created_at DESC, rowid DESC').all()
    .find(o => normalizePhone(o.customer_phone) === wanted);
  return !!order && order.whatsapp_updates === 1;
}

// checkout stores this placeholder when the customer gives no email
const realEmail = (v) => isEmail(v) && !v.endsWith('@example.com');

// ---------------- Order events ----------------
async function notifyOrderPlaced(orderId) {
  const o = getDb().prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!o) return; // never notify for an order that was not saved
  const total = `₹${o.total}`;
  const payment = o.payment_method === 'cod' ? 'Cash on Delivery' : o.payment_method.toUpperCase();
  const jobs = [];

  if (o.whatsapp_updates === 1) {
    jobs.push(deliver(o.id, 'order_placed', 'whatsapp', o.customer_phone, () =>
      sendTemplate(o.customer_phone, env('WHATSAPP_TEMPLATE_ORDER', 'order_confirmation'),
        [o.customer_name, o.order_number, total])));
  }
  if (realEmail(o.customer_email)) {
    jobs.push(deliver(o.id, 'order_placed', 'email', o.customer_email, () =>
      sendEmail(o.customer_email, `Order ${o.order_number} confirmed`,
        `Hi ${o.customer_name},\n\nWe have received your order ${o.order_number}.\nTotal: ${total}\nPayment method: ${payment}\n\nThank you,\nEco Saathi`)));
  }

  const adminPhone = env('ADMIN_WHATSAPP_NUMBER');
  if (adminPhone) {
    jobs.push(deliver(o.id, 'admin_new_order', 'whatsapp', adminPhone, () =>
      sendTemplate(adminPhone, env('WHATSAPP_TEMPLATE_ADMIN', 'admin_new_order'),
        [o.order_number, o.customer_name, total])));
  }
  const adminEmail = env('ADMIN_EMAIL');
  if (adminEmail) {
    jobs.push(deliver(o.id, 'admin_new_order', 'email', adminEmail, () =>
      sendEmail(adminEmail, `New order ${o.order_number}`,
        `New order ${o.order_number}\nCustomer: ${o.customer_name}\nPhone: ${o.customer_phone}\nTotal: ${total}\nPayment method: ${payment}`)));
  }
  await Promise.all(jobs);
}

const STATUS_TEXT = {
  processing: 'being packed',
  shipped: 'shipped',
  out_for_delivery: 'out for delivery',
  delivered: 'delivered',
  cancelled: 'cancelled',
  refunded: 'refunded'
};

async function notifyOrderStatus(orderIdOrNumber) {
  const o = getDb().prepare('SELECT * FROM orders WHERE id = ? OR order_number = ?').get(orderIdOrNumber, orderIdOrNumber);
  if (!o || !Object.hasOwn(STATUS_TEXT, o.order_status)) return;
  const label = STATUS_TEXT[o.order_status];
  const event = `status_${o.order_status}`;
  const jobs = [];

  if (o.whatsapp_updates === 1 && hasWhatsAppConsent(o.customer_phone)) {
    jobs.push(deliver(o.id, event, 'whatsapp', o.customer_phone, () =>
      sendTemplate(o.customer_phone, env('WHATSAPP_TEMPLATE_STATUS', 'order_status_update'),
        [o.customer_name, o.order_number, label])));
  }
  if (realEmail(o.customer_email)) {
    const tracking = o.order_status === 'shipped' && o.tracking_number ? `\nTracking number: ${o.tracking_number}` : '';
    jobs.push(deliver(o.id, event, 'email', o.customer_email, () =>
      sendEmail(o.customer_email, `Order ${o.order_number}: ${label}`,
        `Hi ${o.customer_name},\n\nYour order ${o.order_number} is now ${label}.${tracking}\n\nEco Saathi`)));
  }
  await Promise.all(jobs);
}

// ---------------- Admin manual messages ----------------
function isAdmin(req) {
  const key = env('ADMIN_API_KEY');
  const hash = s => crypto.createHash('sha256').update(s).digest();
  return key.length >= 16 && crypto.timingSafeEqual(hash(req.headers.authorization || ''), hash(`Bearer ${key}`));
}

async function sendManual({ channel, to, subject, message } = {}) {
  const bad = (code, error) => ({ code, body: { success: false, status: 'failed', error } });
  if (!['whatsapp', 'email'].includes(channel)) return bad(400, 'channel must be "whatsapp" or "email"');
  if (typeof to !== 'string' || typeof message !== 'string' || !message.trim()) return bad(400, '"to" and "message" are required');
  if (message.length > 4000) return bad(400, 'Message is too long (maximum 4000 characters)');

  to = to.trim();
  let send;
  if (channel === 'whatsapp') {
    if (!normalizePhone(to)) return bad(400, 'Invalid phone number');
    if (!hasWhatsAppConsent(to)) return bad(403, 'This customer has not opted in to WhatsApp messages');
    send = () => sendText(to, message);
  } else {
    if (!isEmail(to)) return bad(400, 'Invalid email address');
    send = () => sendEmail(to, subject || 'Message from Eco Saathi', message);
  }

  const result = await deliver(null, 'manual', channel, to, send);
  const success = result.status === 'accepted';
  const note = success && channel === 'whatsapp'
    ? 'Accepted by Meta. Free text is delivered only if the customer messaged you in the last 24 hours.'
    : undefined;
  return {
    code: success ? 200 : result.status === 'skipped' ? 503 : 502,
    body: { success, status: result.status, error: result.error, note }
  };
}

const listNotifications = () =>
  getDb().prepare('SELECT * FROM notification_log ORDER BY created_at DESC, rowid DESC LIMIT 50').all();

module.exports = {
  initNotifications,
  notifyOrderPlaced,
  notifyOrderStatus,
  sendManual,
  listNotifications,
  isAdmin,
  whatsappReady,
  emailReady
};