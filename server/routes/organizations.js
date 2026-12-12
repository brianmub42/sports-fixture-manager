import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { query, pool } from '../db.js';
import { authMiddleware, requireAdmin } from '../middleware/auth.js';
import { getWorkspaceQuotaStats } from '../middleware/quota.js';
import { getPlatformPricing, signPopUploadToken, buildPaymentReference } from '../lib/pricing-helper.js';

const router = Router();
const JWT_SECRET = process.env.JWT_SECRET || 'kalife-2026-secret-key-change-in-production';

// Helper to generate a unique organization slug
async function generateUniqueSlug(baseText) {
  let slug = baseText.toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

  if (!slug) slug = 'tournament';

  let candidateSlug = slug;
  let suffix = 1;
  let isUnique = false;
  while (!isUnique) {
    const checkRes = await query('SELECT id FROM organizations WHERE slug = $1', [candidateSlug]);
    if (checkRes.rows.length === 0) {
      isUnique = true;
    } else {
      candidateSlug = `${slug}-${suffix++}`;
    }
  }
  return candidateSlug;
}

// GET /api/organizations (Public: list active paid workspaces + the 1 Demo Sandbox)
router.get('/', async (req, res) => {
  try {
    const result = await query(
      `SELECT id, name, slug, event_title, is_demo, created_at
       FROM organizations
       WHERE is_demo = TRUE
          OR (subscription_status IN ('active', 'grace_period') AND (term_expires_at IS NULL OR term_expires_at > NOW() - INTERVAL '3 days'))
       ORDER BY is_demo DESC, name ASC`
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/organizations/my-tournaments (Protected: list all tournaments belonging to this account)
router.get('/my-tournaments', authMiddleware, async (req, res) => {
  try {
    const userEmail = (req.user?.email || '').trim().toLowerCase();
    const userId = req.user?.id;
    const isSuperadmin = req.user?.role === 'superadmin';

    let result;
    if (isSuperadmin) {
      result = await query(`
        SELECT id, name, slug, event_title, subscription_status, term_expires_at, created_at, 'superadmin' as user_role
        FROM organizations
        WHERE subscription_status IS NULL OR subscription_status != 'deactivated'
        ORDER BY created_at DESC
      `);
    } else {
      result = await query(`
        SELECT DISTINCT o.id, o.name, o.slug, o.event_title, o.subscription_status, o.term_expires_at, o.created_at,
          COALESCE(ou.role, CASE WHEN LOWER(TRIM(o.creator_email)) = $1 THEN 'admin' ELSE 'viewer' END) as user_role
        FROM organizations o
        LEFT JOIN organization_users ou ON ou.organization_id = o.id AND ou.user_id = $2
        WHERE LOWER(TRIM(o.creator_email)) = $1 OR ou.user_id = $2
        ORDER BY o.created_at DESC
      `, [userEmail, userId]);
    }

    res.json(result.rows);
  } catch (err) {
    console.error('Error fetching user tournaments:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/organizations/create-tournament (Superadmin only — schools use Season Rollover within their paid workspace)
router.post('/create-tournament', authMiddleware, requireAdmin, async (req, res) => {
  try {
    if (req.user?.role !== 'superadmin') {
      return res.status(403).json({
        error: 'Creating additional unpaid workspaces is disabled. Use "Seasons & Records → Archive & Start New Season" to roll over your school to a new term, or contact platform support.',
        code: 'USE_SEASON_ROLLOVER'
      });
    }
    const { event_title, name, slug: customSlug, copyTeams = true, copySports = true, copyVenues = true, copySponsors = true } = req.body;
    
    if (!event_title || !event_title.trim()) {
      return res.status(400).json({ error: 'Tournament / Event title is required' });
    }

    const creatorEmail = (req.user?.email || '').trim().toLowerCase();
    const orgName = (name || req.orgInfo?.name || 'Tournament Organization').trim();
    const sourceOrgId = req.orgId;

    // Check if creator has a suspended workspace
    const checkSuspended = await query(
      "SELECT id, name FROM organizations WHERE LOWER(TRIM(creator_email)) = $1 AND subscription_status = 'suspended'",
      [creatorEmail]
    );
    if (checkSuspended.rows.length > 0 && req.user.role !== 'superadmin') {
      return res.status(402).json({
        error: `Cannot create a new tournament workspace because existing workspace (${checkSuspended.rows[0].name}) is suspended due to unpaid term fees. Please reactivate first.`,
        code: 'CREATOR_EMAIL_SUSPENDED'
      });
    }

    // Generate unique slug from orgName and event_title
    const baseSlug = customSlug || `${orgName}-${event_title}`;
    const slug = await generateUniqueSlug(baseSlug);

    // Create new organization row
    const newOrgRes = await query(`
      INSERT INTO organizations (
        name, slug, event_title, creator_email, 
        billing_school_name, billing_address, billing_contact_person, billing_contact_number,
        subscription_status, term_expires_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active', NOW() + INTERVAL '14 days')
      RETURNING *
    `, [
      orgName,
      slug,
      event_title.trim(),
      creatorEmail,
      req.orgInfo?.billing_school_name || orgName,
      req.orgInfo?.billing_address || '',
      req.orgInfo?.billing_contact_person || '',
      req.orgInfo?.billing_contact_number || ''
    ]);

    const newOrg = newOrgRes.rows[0];

    // Seed default settings for the new workspace
    await query(
      "INSERT INTO settings (organization_id, key, value) VALUES ($1, 'org_name', $2), ($1, 'event_title', $3)",
      [newOrg.id, orgName, event_title.trim()]
    );

    // Link user to new organization in organization_users
    if (req.user?.id) {
      await query(
        'INSERT INTO organization_users (organization_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT (organization_id, user_id) DO NOTHING',
        [newOrg.id, req.user.id, 'admin']
      );
    }

    // CLONING: If source organization exists, copy selected components
    if (sourceOrgId) {
      // 1. Copy Sports
      if (copySports) {
        await query(`
          INSERT INTO sports (organization_id, name, scoring_type, scoring_system, scoring_rules, win_points, draw_points)
          SELECT $1, name, scoring_type, scoring_system, scoring_rules, win_points, draw_points
          FROM sports 
          WHERE organization_id = $2
          ON CONFLICT (organization_id, name) DO NOTHING
        `, [newOrg.id, sourceOrgId]);
      }

      // 2. Copy Venues
      if (copyVenues) {
        await query(`
          INSERT INTO venues (organization_id, name, type, supported_disciplines)
          SELECT $1, name, type, supported_disciplines
          FROM venues 
          WHERE organization_id = $2
          ON CONFLICT (organization_id, name) DO NOTHING
        `, [newOrg.id, sourceOrgId]);
      }

      // 3. Copy Teams
      if (copyTeams) {
        await query(`
          INSERT INTO teams (organization_id, code, name, color, logo_url)
          SELECT $1, code, name, color, logo_url
          FROM teams 
          WHERE organization_id = $2
          ON CONFLICT (organization_id, code) DO NOTHING
        `, [newOrg.id, sourceOrgId]);
      }

      // 4. Copy Sponsors and Scoring Settings
      if (copySponsors) {
        const copySettingsRes = await query(`
          SELECT key, value 
          FROM settings 
          WHERE organization_id = $1 AND key IN ('sponsors', 'points_allocation', 'enable_tv_adverts', 'enable_tv_post_event_beam', 'tv_layout_mode')
        `, [sourceOrgId]);

        for (const row of copySettingsRes.rows) {
          await query(`
            INSERT INTO settings (organization_id, key, value) 
            VALUES ($1, $2, $3)
            ON CONFLICT (organization_id, key) DO UPDATE SET value = EXCLUDED.value
          `, [newOrg.id, row.key, row.value]);
        }
      }
    }

    // Issue newly scoped JWT token so user immediately has admin access to the new workspace
    const token = jwt.sign(
      {
        id: req.user.id,
        email: req.user.email,
        role: req.user.role === 'superadmin' ? 'superadmin' : 'admin',
        organization_id: newOrg.id,
        organization_slug: newOrg.slug
      },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.status(201).json({
      organization: newOrg,
      token,
      message: `Tournament workspace "${event_title}" created successfully!`
    });
  } catch (err) {
    console.error('Error creating next tournament:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/organizations/current/quota (Returns workspace resource quotas and usage)
router.get('/current/quota', async (req, res) => {
  try {
    if (!req.orgId) {
      return res.status(400).json({ error: 'No workspace resolved' });
    }
    const stats = await getWorkspaceQuotaStats(req.orgId);
    if (!stats) {
      return res.status(404).json({ error: 'Workspace not found' });
    }
    res.json(stats);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/organizations (Pay-to-Activate School Registration + Optional Single-Use Activation Code)
router.post('/', async (req, res) => {
  const client = await pool.connect();
  try {
    const {
      name,
      event_title,
      creator_email,
      admin_name,
      password,
      billing_cycle = 'term',
      activation_code = '',
      contact_phone = ''
    } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'School / Organization name is required' });
    }
    if (!creator_email || !creator_email.trim()) {
      return res.status(400).json({ error: 'Sports Director email address is required' });
    }
    if (!admin_name || !admin_name.trim()) {
      return res.status(400).json({ error: 'Sports Director full name is required' });
    }
    if (!password || password.trim().length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long' });
    }

    // Check if public registration is enabled in platform settings
    try {
      const regRes = await client.query("SELECT value FROM platform_settings WHERE key = 'allow_public_registration'");
      if (regRes.rows.length > 0 && regRes.rows[0].value === 'false') {
        return res.status(403).json({
          error: 'New school registration is currently closed by platform administrators. Please contact support.',
          code: 'REGISTRATION_DISABLED'
        });
      }
    } catch {}

    const cleanEmail = creator_email.trim().toLowerCase();
    const cleanOrgName = name.trim();
    const cleanEventTitle = (event_title || 'Annual Sports Championship').trim();
    const cleanAdminName = admin_name.trim();
    const cleanCycle = billing_cycle === 'annual' ? 'annual' : 'term';
    const cleanCode = String(activation_code || '').trim().toUpperCase();

    const pricing = await getPlatformPricing();

    // Begin atomic database transaction
    await client.query('BEGIN');

    // 0. If an activation code was supplied, validate & lock it FOR UPDATE
    let redeemedCodeRow = null;
    if (cleanCode) {
      const codeRes = await client.query(
        'SELECT * FROM activation_codes WHERE UPPER(TRIM(code)) = $1 FOR UPDATE',
        [cleanCode]
      );
      if (codeRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'Invalid activation code. Please check the code or leave it blank to pay via Proof of Payment.' });
      }
      const codeRow = codeRes.rows[0];
      if (codeRow.is_revoked) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'This activation code has been revoked.' });
      }
      if (codeRow.redeemed_by_org_id) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'This activation code has already been redeemed.' });
      }
      if (codeRow.expires_at && new Date(codeRow.expires_at) < new Date()) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'This activation code has expired.' });
      }
      redeemedCodeRow = codeRow;
    }

    // 1. Resolve or create user account
    const existingUserRes = await client.query('SELECT * FROM users WHERE LOWER(TRIM(email)) = $1', [cleanEmail]);
    let userRecord;

    if (existingUserRes.rows.length > 0) {
      const existingUser = existingUserRes.rows[0];
      const isMatch = await bcrypt.compare(password.trim(), existingUser.password_hash);
      if (!isMatch) {
        await client.query('ROLLBACK');
        return res.status(401).json({
          error: 'An account with this email already exists, but the password provided is incorrect. Please enter your existing password.',
          code: 'INVALID_EXISTING_PASSWORD'
        });
      }
      userRecord = existingUser;
    } else {
      const salt = await bcrypt.genSalt(10);
      const passwordHash = await bcrypt.hash(password.trim(), salt);
      const newUserRes = await client.query(`
        INSERT INTO users (email, password_hash, name, role, created_at)
        VALUES ($1, $2, $3, 'admin', NOW())
        RETURNING id, email, name, role, organization_id
      `, [cleanEmail, passwordHash, cleanAdminName]);
      userRecord = newUserRes.rows[0];
    }

    // 2. Generate unique slug
    const slug = await generateUniqueSlug(cleanOrgName);

    // 3. Create organization:
    //    - With valid Activation Code -> active immediately for the code's duration_days
    //    - Without Activation Code -> pending_payment with NULL expiry (NO free trial, NO login JWT)
    const isInstantActive = Boolean(redeemedCodeRow);
    const effectiveCycle = redeemedCodeRow ? redeemedCodeRow.billing_cycle : cleanCycle;
    const durationDays = redeemedCodeRow ? Number(redeemedCodeRow.duration_days) : 0;

    const orgRes = await client.query(`
      INSERT INTO organizations (
        name, slug, event_title, creator_email,
        billing_school_name, billing_contact_person, billing_contact_number,
        billing_cycle, subscription_status, term_expires_at,
        crm_stage, max_teams, max_sports, storage_quota_mb
      ) VALUES (
        $1, $2, $3, $4,
        $1, $5, $6,
        $7, $8,
        CASE WHEN $9 THEN NOW() + ($10 * INTERVAL '1 day') ELSE NULL END,
        $11, 20, 10, 500
      )
      RETURNING *
    `, [
      cleanOrgName,
      slug,
      cleanEventTitle,
      cleanEmail,
      cleanAdminName,
      String(contact_phone || '').trim(),
      effectiveCycle,
      isInstantActive ? 'active' : 'pending_payment',
      isInstantActive,
      durationDays,
      isInstantActive ? 'onboarding' : 'lead'
    ]);
    const org = orgRes.rows[0];

    // Assign human-friendly payment reference
    const paymentRef = buildPaymentReference(cleanOrgName, org.id);
    await client.query('UPDATE organizations SET payment_reference = $1 WHERE id = $2', [paymentRef, org.id]);
    org.payment_reference = paymentRef;

    // Redeem activation code if used & log official receipt in payment_ledger
    if (redeemedCodeRow) {
      await client.query(
        'UPDATE activation_codes SET redeemed_by_org_id = $1, redeemed_at = NOW() WHERE id = $2',
        [org.id, redeemedCodeRow.id]
      );
      const receiptNo = `RCP-${new Date().getFullYear()}-${String(org.id).padStart(4, '0')}-${Date.now().toString().slice(-4)}`;
      await client.query(
        `INSERT INTO payment_ledger (
          organization_id, receipt_number, billing_cycle, amount_usd, duration_days,
          payment_method, payment_reference, notes
        ) VALUES ($1, $2, $3, $4, $5, 'activation_code', $6, $7)`,
        [
          org.id,
          receiptNo,
          redeemedCodeRow.billing_cycle,
          redeemedCodeRow.amount_usd,
          redeemedCodeRow.duration_days,
          redeemedCodeRow.code,
          `Activated instantly with pre-paid code ${redeemedCodeRow.code}`
        ]
      );
    }

    // 4. Link user primary org if unset or demo-tournament
    let shouldUpdatePrimaryOrg = !userRecord.organization_id;
    if (!shouldUpdatePrimaryOrg) {
      const prevOrgRes = await client.query('SELECT is_demo, slug FROM organizations WHERE id = $1', [userRecord.organization_id]);
      if (prevOrgRes.rows[0]?.is_demo || prevOrgRes.rows[0]?.slug === 'demo-tournament') {
        shouldUpdatePrimaryOrg = true;
      }
    }
    if (shouldUpdatePrimaryOrg) {
      await client.query('UPDATE users SET organization_id = $1 WHERE id = $2', [org.id, userRecord.id]);
      userRecord.organization_id = org.id;
    }

    // 5. Link administrator in organization_users & create initial active season + primary contact
    await client.query(`
      INSERT INTO organization_users (organization_id, user_id, role)
      VALUES ($1, $2, 'admin')
      ON CONFLICT (organization_id, user_id) DO NOTHING
    `, [org.id, userRecord.id]);

    await client.query(
      "INSERT INTO settings (organization_id, key, value) VALUES ($1, 'org_name', $2), ($1, 'event_title', $3)",
      [org.id, cleanOrgName, cleanEventTitle]
    );

    const currentYear = new Date().getFullYear();
    await client.query(
      `INSERT INTO seasons (organization_id, name, year, term, status, is_current, start_date)
       VALUES ($1, $2, $3, 'Term 1', 'active', TRUE, CURRENT_DATE)`,
      [org.id, `${cleanEventTitle} (${currentYear})`.slice(0, 120), currentYear]
    );

    await client.query(
      `INSERT INTO school_contacts (organization_id, name, role, email, phone, is_primary)
       VALUES ($1, $2, 'Sports Director', $3, $4, TRUE)`,
      [org.id, cleanAdminName, cleanEmail, String(contact_phone || '').trim()]
    );

    await client.query('COMMIT');

    // If activated via prepaid code -> issue live session JWT immediately
    if (isInstantActive) {
      const token = jwt.sign(
        {
          id: userRecord.id,
          email: userRecord.email,
          name: userRecord.name,
          role: userRecord.role === 'superadmin' ? 'superadmin' : 'admin',
          organization_id: org.id,
          organization_slug: org.slug
        },
        JWT_SECRET,
        { expiresIn: '7d' }
      );

      return res.status(201).json({
        success: true,
        requires_payment: false,
        activated_by_code: true,
        organization: org,
        user: {
          id: userRecord.id,
          email: userRecord.email,
          name: userRecord.name,
          role: userRecord.role === 'superadmin' ? 'superadmin' : 'admin',
          organization_id: org.id,
          organization_slug: org.slug
        },
        token,
        message: `Activation code verified! "${org.name}" is now active for ${durationDays} days.`
      });
    }

    // Otherwise: DO NOT issue a login JWT — return payment instructions & scoped POP upload token only
    const popUploadToken = signPopUploadToken(org.id, cleanEmail);
    const amountDue = effectiveCycle === 'annual' ? pricing.annual_price_usd : pricing.term_price_usd;

    res.status(201).json({
      success: true,
      requires_payment: true,
      organization: {
        id: org.id,
        name: org.name,
        slug: org.slug,
        event_title: org.event_title,
        billing_cycle: effectiveCycle,
        payment_reference: paymentRef,
        subscription_status: 'pending_payment'
      },
      amount_due: amountDue,
      pricing,
      pop_upload_token: popUploadToken,
      message: `School "${org.name}" registered! Please complete payment (${pricing.currency_symbol}${amountDue}) using reference ${paymentRef} and upload your Proof of Payment to activate login.`
    });
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {}
    console.error('Error registering school workspace:', err);
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

export default router;
