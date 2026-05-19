const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');
const https = require('https');
const path = require('path');

const app = express();

// Trust one hop of reverse proxy (Amvera load balancer).
// With trust proxy=1, req.ip reflects the real client IP from x-forwarded-for
// rather than the proxy's IP, and cannot be spoofed by clients.
app.set('trust proxy', 1);

app.use(express.json({ limit: '20kb' }));

// Security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // PDF files in /materials/ must load inside our same-origin iframe; everything else stays DENY
  const isPdf = req.path.startsWith('/materials/') && req.path.endsWith('.pdf');
  res.setHeader('X-Frame-Options', isPdf ? 'SAMEORIGIN' : 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://unpkg.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-src 'self' https://drive.google.com"
  );
  next();
});

// CORS: allow only our own origin in production
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || null;
app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  if (ALLOWED_ORIGIN && origin && origin !== ALLOWED_ORIGIN) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'POST');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(express.static(path.join(__dirname, 'public')));

app.get('/materials', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'materials.html'));
});

app.get('/pro', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'pro.html'));
});

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// Simple in-memory rate limiter: 10 requests per IP per minute
const rateLimitMap = new Map();
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 10;

setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of rateLimitMap.entries()) {
    if (now - entry.start > RATE_WINDOW_MS) rateLimitMap.delete(ip);
  }
}, RATE_WINDOW_MS);

function isRateLimited(ip) {
  const now = Date.now();
  const entry = rateLimitMap.get(ip);
  if (!entry || now - entry.start > RATE_WINDOW_MS) {
    rateLimitMap.set(ip, { start: now, count: 1 });
    return false;
  }
  entry.count++;
  return entry.count > RATE_MAX;
}

app.post('/api/generate', async (req, res) => {
  // req.ip is resolved correctly thanks to trust proxy=1
  const ip = req.ip || req.socket.remoteAddress;
  if (isRateLimited(ip)) {
    return res.status(429).json({ error: 'Слишком много запросов. Подождите минуту и попробуйте снова.' });
  }

  try {
    const { prompt } = req.body;
    if (!prompt || typeof prompt !== 'string' || prompt.length > 15000) {
      return res.status(400).json({ error: 'Некорректный запрос' });
    }
    const message = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 1800,
      messages: [{ role: 'user', content: prompt }]
    });
    res.json({ text: message.content[0].text });
  } catch (error) {
    console.error('API error:', error.message);
    res.status(500).json({ error: 'Ошибка при генерации. Попробуйте ещё раз.' });
  }
});

app.post('/api/donate', async (req, res) => {
  const ip = req.ip || req.socket.remoteAddress;
  if (isRateLimited(ip)) {
    return res.status(429).json({ error: 'Слишком много запросов. Подождите минуту.' });
  }

  const amount = parseFloat(req.body.amount);
  const email = typeof req.body.email === 'string' ? req.body.email.trim() : '';
  if (!amount || isNaN(amount) || amount < 100) {
    return res.status(400).json({ error: 'Минимальная сумма доната — 100 ₽' });
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'Некорректный e-mail' });
  }

  const shopId = process.env.YUKASSA_SHOP_ID;
  const secretKey = process.env.YUKASSA_SECRET_KEY;
  if (!shopId || !secretKey) {
    return res.status(503).json({ error: 'Платёж временно недоступен' });
  }

  const returnUrl = process.env.ALLOWED_ORIGIN || 'https://aipedsovet-zosay.amvera.io';
  const idempotenceKey = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const body = JSON.stringify({
    amount: { value: amount.toFixed(2), currency: 'RUB' },
    confirmation: { type: 'redirect', return_url: returnUrl },
    description: 'Поддержка проекта Нейропедсовет',
    capture: true,
    receipt: {
      customer: { email },
      items: [{
        description: 'Добровольное пожертвование',
        quantity: '1.00',
        amount: { value: amount.toFixed(2), currency: 'RUB' },
        vat_code: 1,
        payment_mode: 'full_payment',
        payment_subject: 'service'
      }]
    }
  });

  try {
    const data = await new Promise((resolve, reject) => {
      const opts = {
        hostname: 'api.yookassa.ru',
        path: '/v3/payments',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Basic ' + Buffer.from(`${shopId}:${secretKey}`).toString('base64'),
          'Idempotence-Key': idempotenceKey,
          'Content-Length': Buffer.byteLength(body)
        }
      };
      const reqYK = https.request(opts, r => {
        let raw = '';
        r.on('data', c => raw += c);
        r.on('end', () => { try { resolve(JSON.parse(raw)); } catch { reject(new Error('Bad response')); } });
      });
      reqYK.on('error', reject);
      reqYK.write(body);
      reqYK.end();
    });

    if (data.confirmation && data.confirmation.confirmation_url) {
      res.json({ url: data.confirmation.confirmation_url });
    } else {
      console.error('YooKassa error:', JSON.stringify(data));
      const msg = data.description || data.message || 'Ошибка создания платежа';
      res.status(500).json({ error: msg });
    }
  } catch (error) {
    console.error('Donate error:', error.message);
    res.status(500).json({ error: 'Ошибка при создании платежа. Попробуйте ещё раз.' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Нейропедсовет запущен на порту ${PORT}`);
});
