import jwt from 'jsonwebtoken';
import { query } from '../db.js';

const JWT_SECRET = process.env.JWT_SECRET || 'kalife-2026-secret-key-change-in-production';

/**
 * Load platform pricing & payment instructions from platform_settings with $150/$400 defaults.
 */
export async function getPlatformPricing() {
  const defaults = {
    term_price_usd: 150,
    annual_price_usd: 400,
    term_duration_days: 120,
    annual_duration_days: 365,
    currency_symbol: '$',
    support_email: 'billing@fixturegrid.co.zw',
    payment_instructions:
      'Pay via Bank Transfer / EcoCash / InnBucks using your School Reference Code, then upload your Proof of Payment below for activation.',
    demo_slug: 'demo-tournament'
  };

  try {
    const [settingsRes, demoRes] = await Promise.all([
      query(`
        SELECT key, value FROM platform_settings
        WHERE key IN (
          'term_price_usd', 'annual_price_usd', 'term_duration_days',
          'annual_duration_days', 'currency_symbol', 'support_email', 'payment_instructions'
        )
      `),
      query('SELECT slug FROM organizations WHERE is_demo = TRUE LIMIT 1')
    ]);

    for (const row of settingsRes.rows) {
      if (row.key === 'term_price_usd') defaults.term_price_usd = Number(row.value) || 150;
      else if (row.key === 'annual_price_usd') defaults.annual_price_usd = Number(row.value) || 400;
      else if (row.key === 'term_duration_days') defaults.term_duration_days = parseInt(row.value, 10) || 120;
      else if (row.key === 'annual_duration_days') defaults.annual_duration_days = parseInt(row.value, 10) || 365;
      else if (row.key === 'currency_symbol' && row.value) defaults.currency_symbol = row.value;
      else if (row.key === 'support_email' && row.value) defaults.support_email = row.value;
      else if (row.key === 'payment_instructions' && row.value) defaults.payment_instructions = row.value;
    }

    if (demoRes.rows.length > 0) {
      defaults.demo_slug = demoRes.rows[0].slug;
    }
  } catch (err) {
    console.warn('Could not load platform pricing settings, using defaults:', err.message);
  }

  return defaults;
}

/**
 * Issue a strictly scoped JWT that ONLY permits uploading a Proof of Payment for one organization.
 * Cannot be used as an application session token.
 */
export function signPopUploadToken(orgId, email) {
  return jwt.sign(
    { purpose: 'pop_upload', organization_id: orgId, email: (email || '').toLowerCase() },
    JWT_SECRET,
    { expiresIn: '24h' }
  );
}

/**
 * Verify a scoped POP upload token.
 */
export function verifyPopUploadToken(token) {
  const decoded = jwt.verify(token, JWT_SECRET);
  if (!decoded || decoded.purpose !== 'pop_upload' || !decoded.organization_id) {
    throw new Error('Invalid POP upload token');
  }
  return decoded;
}

/**
 * Generate a clean human-readable school payment reference (e.g. FG-STGEO-0042).
 */
export function buildPaymentReference(orgName, orgId) {
  const prefix = String(orgName || 'SCH')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 5) || 'SCH';
  const padded = String(orgId || Math.floor(1000 + Math.random() * 9000)).padStart(4, '0');
  return `FG-${prefix}-${padded}`;
}

/**
 * Evaluate whether an organization currently has confirmed paid access (or is the 1 demo workspace).
 * Auto-suspends expired organizations once past grace period.
 */
export async function evaluateOrgPaidAccess(orgId) {
  const orgRes = await query(
    `SELECT id, name, slug, event_title, is_demo, subscription_status,
            term_expires_at, billing_cycle, payment_reference, pop_file_url, pop_uploaded_at
     FROM organizations WHERE id = $1`,
    [orgId]
  );

  if (orgRes.rows.length === 0) {
    return { allowed: false, status: 'not_found', org: null };
  }

  const org = orgRes.rows[0];

  // Single permanent Demo Sandbox is always allowed
  if (org.is_demo || org.slug === 'demo-tournament') {
    return { allowed: true, status: 'demo', org };
  }

  let status = org.subscription_status || 'pending_payment';
  const expiresAt = org.term_expires_at ? new Date(org.term_expires_at) : null;
  const now = new Date();

  if (['pending_payment', 'pending_verification', 'suspended', 'deactivated'].includes(status)) {
    return { allowed: false, status, org };
  }

  if (!expiresAt) {
    return { allowed: false, status: 'pending_payment', org };
  }

  const graceDays = parseInt(process.env.GRACE_PERIOD_DAYS || '3', 10);
  const graceExpiresAt = new Date(expiresAt.getTime() + graceDays * 24 * 60 * 60 * 1000);

  if (now >= graceExpiresAt) {
    await query("UPDATE organizations SET subscription_status = 'suspended' WHERE id = $1", [org.id]);
    org.subscription_status = 'suspended';
    return { allowed: false, status: 'suspended', org };
  }

  if (now >= expiresAt) {
    if (status === 'active') {
      await query("UPDATE organizations SET subscription_status = 'grace_period' WHERE id = $1", [org.id]);
      org.subscription_status = 'grace_period';
    }
    return { allowed: true, status: 'grace_period', org };
  }

  return { allowed: true, status: 'active', org };
}
