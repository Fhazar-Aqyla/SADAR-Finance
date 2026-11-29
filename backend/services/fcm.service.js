/**
 * Firebase Cloud Messaging (FCM) HTTP v1 Service — Zero external dependencies!
 * Uses Node.js built-in `crypto` (RS256 JWT) + `fetch` to deliver true background/terminated
 * Android push notifications via Google Play Services even when the APK is closed.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SERVICE_ACCOUNT_PATH = path.join(__dirname, '../config/firebase-service-account.json');
const TOKENS_STORE_PATH = path.join(__dirname, '../config/fcm-tokens.json');
const FCM_TOPIC_ALL = 'sadar_all';
const FCM_CHANNEL_ID = 'sadar_finance_push_v4_urgent';

let cachedAccessToken = null;
let cachedTokenExpiresAt = 0;

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function loadServiceAccount() {
  try {
    if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
      const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON.trim();
      const decoded = raw.startsWith('{')
        ? raw
        : Buffer.from(raw, 'base64').toString('utf8');
      const parsed = JSON.parse(decoded);
      if (parsed.project_id && parsed.client_email && parsed.private_key) {
        return parsed;
      }
    }
    if (fs.existsSync(SERVICE_ACCOUNT_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(SERVICE_ACCOUNT_PATH, 'utf8'));
      if (parsed.project_id && parsed.client_email && parsed.private_key) {
        return parsed;
      }
    }
  } catch (err) {
    console.error('[FCM] Failed to load Firebase service account:', err.message);
  }
  return null;
}

function isConfigured() {
  return Boolean(loadServiceAccount());
}

function loadDeviceTokens() {
  try {
    if (!fs.existsSync(TOKENS_STORE_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(TOKENS_STORE_PATH, 'utf8'));
    return Array.isArray(parsed.tokens) ? parsed.tokens : [];
  } catch (_) {
    return [];
  }
}

function registerDeviceToken({ token, userId = null, platform = 'android' }) {
  const clean = String(token || '').trim();
  if (!clean || clean.length < 20) return null;
  const list = loadDeviceTokens();
  const now = new Date().toISOString();
  const idx = list.findIndex((t) => t && t.token === clean);
  const entry = { token: clean, userId: userId || null, platform, updatedAt: now };
  if (idx >= 0) {
    list[idx] = entry;
  } else {
    list.unshift(entry);
  }
  fs.writeFileSync(
    TOKENS_STORE_PATH,
    JSON.stringify({ tokens: list.slice(0, 500) }, null, 2),
    'utf8'
  );
  return entry;
}

async function getAccessToken(sa) {
  const nowSec = Math.floor(Date.now() / 1000);
  if (cachedAccessToken && cachedTokenExpiresAt > nowSec + 120) {
    return cachedAccessToken;
  }

  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );

  const signInput = `${header}.${claimSet}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signInput);
  const signature = base64UrlEncode(signer.sign(sa.private_key));
  const assertion = `${signInput}.${signature}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(`Google OAuth2 HTTP ${res.status}: ${data.error_description || data.error || 'unknown'}`);
  }

  cachedAccessToken = data.access_token;
  cachedTokenExpiresAt = nowSec + Number(data.expires_in || 3600);
  return cachedAccessToken;
}

async function sendToTopic({
  title,
  body,
  actionRoute = '/dashboard',
  pushId = '',
  category = 'info',
  topic = FCM_TOPIC_ALL,
}) {
  const sa = loadServiceAccount();
  if (!sa) {
    return {
      configured: false,
      sent: false,
      reason: 'Firebase Service Account JSON belum dikonfigurasi di server.',
    };
  }

  try {
    const accessToken = await getAccessToken(sa);
    const endpoint = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;

    const payload = {
      message: {
        topic,
        notification: {
          title: String(title || 'SADAR Finance'),
          body: String(body || ''),
        },
        data: {
          title: String(title || 'SADAR Finance'),
          body: String(body || ''),
          action_route: String(actionRoute || '/dashboard'),
          push_id: String(pushId || `fcm-${Date.now()}`),
          category: String(category || 'info'),
        },
        android: {
          priority: 'HIGH',
          notification: {
            channel_id: FCM_CHANNEL_ID,
            icon: 'ic_stat_sadar',
            color: '#1E3A8A',
            sound: 'default',
            default_vibrate_timings: true,
            visibility: 'PUBLIC',
          },
        },
      },
    };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`FCM HTTP ${res.status}: ${data?.error?.message || JSON.stringify(data)}`);
    }

    return {
      configured: true,
      sent: true,
      topic,
      messageId: data.name || null,
    };
  } catch (err) {
    console.error('[FCM] Delivery error:', err.message);
    return {
      configured: true,
      sent: false,
      error: err.message,
    };
  }
}

module.exports = {
  isConfigured,
  registerDeviceToken,
  loadDeviceTokens,
  sendToTopic,
  FCM_TOPIC_ALL,
};
