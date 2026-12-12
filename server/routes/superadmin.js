import { Router } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { query } from '../db.js';
import { authMiddleware, requireSuperadmin } from '../middleware/auth.js';
import { checkBillingReminders } from '../lib/billing-scheduler.js';
import { logSuperadminAction } from '../lib/audit-logger.js';
import { computeSchoolHealth } from '../lib/school-health.js';
import { archiveAndRolloverSeason, ensureCurrentSeason } from '../lib/season-service.js';
import { getPlatformPricing } from '../lib/pricing-helper.js';
import { applyBlueprintToOrg } from '../lib/blueprints.js';
import { syncPlatformRankings } from '../lib/rankings-engine.js';

const router = Router();
const JWT_SECRET = process.env.JWT_SECRET || 'kalife-2026-secret-key-change-in-production';

// Apply auth middleware and requireSuperadmin check globally to all superadmin routes
router.use(authMiddleware);
router.use(requireSuperadmin);

// Helper to get client IP
const getClientIp = (req) => {
  return req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '';
};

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

// =========================================================================
// 1. WORKSPACE / TENANT MANAGEMENT
// =========================================================================

// GET /api/superadmin/tenants
// Fetch list of all workspaces with quotas, resource counts, billing status and metadata
router.get('/tenants', async (req, res) => {
  try {
    const result = await query(`
      SELECT 
        o.id, 
        o.name, 
        o.slug, 
        o.event_title, 
        o.creator_email, 
        o.subscription_status, 
        o.term_expires_at, 
        o.credit_balance,
        o.pop_file_url, 
        o.pop_uploaded_at, 
        o.billing_school_name, 
        o.billing_address, 
        o.billing_contact_person, 
        o.billing_contact_number, 
        o.max_teams,
        o.max_sports,
        o.storage_quota_mb,
        o.custom_domain,
        o.is_featured,
        o.maintenance_mode,
        o.archive_mode,
        o.is_demo,
        o.billing_cycle,
        o.payment_reference,
        o.crm_stage,
        o.school_type,
        o.province_region,
        o.created_at,
        (SELECT COUNT(*)::int FROM teams t WHERE t.organization_id = o.id) AS teams_count,
        (SELECT COUNT(*)::int FROM sports s WHERE s.organization_id = o.id) AS sports_count,
        (SELECT COUNT(*)::int FROM fixtures f WHERE f.organization_id = o.id AND COALESCE(f.is_archived, FALSE) = FALSE) AS fixtures_count,
        (SELECT s2.name FROM seasons s2 WHERE s2.organization_id = o.id AND s2.is_current = TRUE ORDER BY s2.id DESC LIMIT 1) AS current_season_name
      FROM organizations o 
      ORDER BY o.created_at DESC
    `);
    
    // Process minutes remaining for each organization
    const tenants = result.rows.map(org => {
      const expiresAt = org.term_expires_at ? new Date(org.term_expires_at) : null;
      const minutesRemaining = expiresAt ? Math.round((expiresAt - new Date()) / 60000) : 0;
      return {
        ...org,
        expires_at: expiresAt ? expiresAt.toISOString() : null,
        minutes_remaining: minutesRemaining
      };
    });

    res.json(tenants);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/superadmin/tenants
// Create a new tournament workspace directly from the superadmin console
router.post('/tenants', async (req, res) => {
  try {
    const { 
      name, 
      event_title, 
      creator_email, 
      custom_slug, 
      days = 120,
      max_teams = 20,
      max_sports = 10,
      storage_quota_mb = 500
    } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Workspace / School name is required' });
    }

    const orgName = name.trim();
    const eventTitle = (event_title || 'Annual Championship').trim();
    const creator = (creator_email || req.user.email || '').trim().toLowerCase();
    
    const baseSlug = custom_slug ? custom_slug.trim() : `${orgName}-${eventTitle}`;
    const slug = await generateUniqueSlug(baseSlug);

    const result = await query(`
      INSERT INTO organizations (
        name, slug, event_title, creator_email, 
        subscription_status, term_expires_at, 
        max_teams, max_sports, storage_quota_mb
      ) VALUES ($1, $2, $3, $4, 'active', NOW() + ($5 * INTERVAL '1 day'), $6, $7, $8)
      RETURNING *
    `, [
      orgName, 
      slug, 
      eventTitle, 
      creator, 
      parseInt(days, 10), 
      parseInt(max_teams, 10), 
      parseInt(max_sports, 10), 
      parseInt(storage_quota_mb, 10)
    ]);

    const newOrg = result.rows[0];

    // Seed default settings row
    await query(
      "INSERT INTO settings (organization_id, key, value) VALUES ($1, 'org_name', $2), ($1, 'event_title', $3)",
      [newOrg.id, orgName, eventTitle]
    );

    // Audit log
    await logSuperadminAction({
      userId: req.user.id,
      action: 'WORKSPACE_CREATE',
      targetType: 'organization',
      targetId: newOrg.id,
      details: { name: orgName, slug, event_title: eventTitle, creator_email: creator, days },
      ipAddress: getClientIp(req)
    });

    res.status(201).json({ success: true, organization: newOrg });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/superadmin/tenants/:id
// Update workspace metadata, quotas, or ownership
router.put('/tenants/:id', async (req, res) => {
  try {
    const orgId = req.params.id;
    const {
      name,
      event_title,
      slug: newSlug,
      creator_email,
      max_teams,
      max_sports,
      storage_quota_mb,
      custom_domain,
      is_featured,
      maintenance_mode,
      billing_school_name,
      billing_address,
      billing_contact_person,
      billing_contact_number
    } = req.body;

    const existingRes = await query('SELECT * FROM organizations WHERE id = $1', [orgId]);
    if (existingRes.rows.length === 0) {
      return res.status(404).json({ error: 'Workspace not found' });
    }
    const current = existingRes.rows[0];

    // If slug is changing, verify uniqueness
    let finalSlug = current.slug;
    if (newSlug && newSlug.trim() !== current.slug) {
      finalSlug = await generateUniqueSlug(newSlug);
    }

    const updatedRes = await query(`
      UPDATE organizations SET
        name = COALESCE($1, name),
        event_title = COALESCE($2, event_title),
        slug = $3,
        creator_email = COALESCE($4, creator_email),
        max_teams = COALESCE($5, max_teams),
        max_sports = COALESCE($6, max_sports),
        storage_quota_mb = COALESCE($7, storage_quota_mb),
        custom_domain = $8,
        is_featured = COALESCE($9, is_featured),
        maintenance_mode = COALESCE($10, maintenance_mode),
        billing_school_name = COALESCE($11, billing_school_name),
        billing_address = COALESCE($12, billing_address),
        billing_contact_person = COALESCE($13, billing_contact_person),
        billing_contact_number = COALESCE($14, billing_contact_number)
      WHERE id = $15
      RETURNING *
    `, [
      name ? name.trim() : null,
      event_title ? event_title.trim() : null,
      finalSlug,
      creator_email ? creator_email.trim().toLowerCase() : null,
      max_teams !== undefined ? parseInt(max_teams, 10) : null,
      max_sports !== undefined ? parseInt(max_sports, 10) : null,
      storage_quota_mb !== undefined ? parseInt(storage_quota_mb, 10) : null,
      custom_domain !== undefined ? custom_domain : current.custom_domain,
      is_featured !== undefined ? Boolean(is_featured) : null,
      maintenance_mode !== undefined ? Boolean(maintenance_mode) : null,
      billing_school_name,
      billing_address,
      billing_contact_person,
      billing_contact_number,
      orgId
    ]);

    const updated = updatedRes.rows[0];

    // Also update settings table to match
    if (name) {
      await query("INSERT INTO settings (organization_id, key, value) VALUES ($1, 'org_name', $2) ON CONFLICT (organization_id, key) DO UPDATE SET value = $2", [orgId, name.trim()]);
    }
    if (event_title) {
      await query("INSERT INTO settings (organization_id, key, value) VALUES ($1, 'event_title', $2) ON CONFLICT (organization_id, key) DO UPDATE SET value = $2", [orgId, event_title.trim()]);
    }

    await logSuperadminAction({
      userId: req.user.id,
      action: 'WORKSPACE_UPDATE',
      targetType: 'organization',
      targetId: orgId,
      details: { previous: { name: current.name, slug: current.slug }, updated: { name: updated.name, slug: updated.slug } },
      ipAddress: getClientIp(req)
    });

    res.json({ success: true, organization: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/superadmin/tenants/:id/stats
// Deep inspection of resource counts inside a workspace
router.get('/tenants/:id/stats', async (req, res) => {
  try {
    const orgId = req.params.id;

    const orgRes = await query('SELECT id, name, slug, event_title, created_at, storage_quota_mb FROM organizations WHERE id = $1', [orgId]);
    if (orgRes.rows.length === 0) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    const [
      teamsRes,
      sportsRes,
      venuesRes,
      fixturesRes,
      playersRes,
      usersRes,
      feedRes,
      advertsRes
    ] = await Promise.all([
      query('SELECT COUNT(*)::int as count FROM teams WHERE organization_id = $1', [orgId]),
      query('SELECT COUNT(*)::int as count FROM sports WHERE organization_id = $1', [orgId]),
      query('SELECT COUNT(*)::int as count FROM venues WHERE organization_id = $1', [orgId]),
      query('SELECT COUNT(*)::int as count, count(*) FILTER (WHERE status = \'completed\')::int as completed, count(*) FILTER (WHERE status = \'live\')::int as live FROM fixtures WHERE organization_id = $1', [orgId]),
      query('SELECT COUNT(*)::int as count FROM players p JOIN teams t ON t.id = p.team_id WHERE t.organization_id = $1', [orgId]),
      query('SELECT COUNT(*)::int as count FROM organization_users WHERE organization_id = $1', [orgId]),
      query('SELECT COUNT(*)::int as count FROM spectator_feed_posts WHERE organization_id = $1', [orgId]),
      query('SELECT COUNT(*)::int as count FROM tv_adverts WHERE organization_id = $1', [orgId])
    ]);

    res.json({
      organization: orgRes.rows[0],
      stats: {
        teams: teamsRes.rows[0].count,
        sports: sportsRes.rows[0].count,
        venues: venuesRes.rows[0].count,
        fixtures_total: fixturesRes.rows[0].count,
        fixtures_completed: fixturesRes.rows[0].completed,
        fixtures_live: fixturesRes.rows[0].live,
        players: playersRes.rows[0].count,
        assigned_officials: usersRes.rows[0].count,
        feed_posts: feedRes.rows[0].count,
        tv_adverts: advertsRes.rows[0].count
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/superadmin/tenants/:id/impersonate
// Issues a temporary JWT scoped to this tournament workspace with full admin privileges
router.post('/tenants/:id/impersonate', async (req, res) => {
  try {
    const orgId = req.params.id;
    const orgRes = await query('SELECT id, name, slug, event_title FROM organizations WHERE id = $1', [orgId]);
    if (orgRes.rows.length === 0) {
      return res.status(404).json({ error: 'Workspace not found' });
    }
    const org = orgRes.rows[0];

    // Issue a 1-day scoped token retaining superadmin root status with target org scope
    const impersonationToken = jwt.sign(
      {
        id: req.user.id,
        email: req.user.email,
        name: `${req.user.name || 'Superadmin'} (Impersonating)`,
        role: 'superadmin',
        impersonated: true,
        organization_id: org.id,
        organization_slug: org.slug
      },
      JWT_SECRET,
      { expiresIn: '1d' }
    );

    await logSuperadminAction({
      userId: req.user.id,
      action: 'WORKSPACE_IMPERSONATE',
      targetType: 'organization',
      targetId: org.id,
      details: { orgName: org.name, slug: org.slug },
      ipAddress: getClientIp(req)
    });

    res.json({
      success: true,
      token: impersonationToken,
      organization: org,
      message: `Impersonation session created for "${org.name}"`
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/superadmin/tenants/:id/approve
router.post('/tenants/:id/approve', async (req, res) => {
  try {
    const orgId = req.params.id;
    const { days, billing_cycle } = req.body;
    const pricing = await getPlatformPricing();

    const orgRes = await query('SELECT name, billing_cycle, payment_reference, pop_file_url FROM organizations WHERE id = $1', [orgId]);
    const effectiveCycle = billing_cycle || orgRes.rows[0]?.billing_cycle || 'term';
    const defaultDays = effectiveCycle === 'annual' ? pricing.annual_duration_days : pricing.term_duration_days;
    const extensionDays = days ? parseInt(days, 10) : defaultDays;
    const amountUsd = effectiveCycle === 'annual' ? pricing.annual_price_usd : pricing.term_price_usd;

    await query(
      `UPDATE organizations 
       SET subscription_status = 'active', 
           billing_cycle = $3,
           crm_stage = CASE WHEN crm_stage IN ('lead', 'renewal_due', 'at_risk') THEN 'active_client' ELSE crm_stage END,
           term_expires_at = NOW() + ($1 * INTERVAL '1 day') 
       WHERE id = $2`,
      [extensionDays, orgId, effectiveCycle]
    );

    // Log official receipt in payment_ledger
    const receiptNo = `RCP-${new Date().getFullYear()}-${String(orgId).padStart(4, '0')}-${Date.now().toString().slice(-4)}`;
    await query(
      `INSERT INTO payment_ledger (
        organization_id, receipt_number, billing_cycle, amount_usd, duration_days,
        payment_method, payment_reference, pop_file_url, approved_by, notes
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        orgId,
        receiptNo,
        effectiveCycle,
        amountUsd,
        extensionDays,
        orgRes.rows[0]?.pop_file_url ? 'pop_bank_transfer' : 'manual_superadmin',
        orgRes.rows[0]?.payment_reference || `FG-${String(orgId).padStart(4, '0')}`,
        orgRes.rows[0]?.pop_file_url || null,
        req.user.id,
        `Approved by ${req.user.name || req.user.email} for ${extensionDays} days`
      ]
    );

    await logSuperadminAction({
      userId: req.user.id,
      action: 'LICENSE_APPROVE',
      targetType: 'organization',
      targetId: orgId,
      details: { extensionDays, billing_cycle: effectiveCycle, amountUsd, receiptNo },
      ipAddress: getClientIp(req)
    });

    res.json({ success: true, receipt_number: receiptNo, message: `Workspace license approved for ${extensionDays} days (${effectiveCycle}) · Receipt ${receiptNo}` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/superadmin/tenants/:id/suspend
router.post('/tenants/:id/suspend', async (req, res) => {
  try {
    const orgId = req.params.id;

    await query(
      `UPDATE organizations 
       SET subscription_status = 'suspended' 
       WHERE id = $1`,
      [orgId]
    );

    await logSuperadminAction({
      userId: req.user.id,
      action: 'LICENSE_SUSPEND',
      targetType: 'organization',
      targetId: orgId,
      details: {},
      ipAddress: getClientIp(req)
    });

    res.json({ success: true, message: 'Workspace license suspended' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/superadmin/tenants/:id/extend
router.post('/tenants/:id/extend', async (req, res) => {
  try {
    const orgId = req.params.id;
    const { expiresAt } = req.body;
    if (!expiresAt) {
      return res.status(400).json({ error: 'Expiration date is required' });
    }

    await query(
      `UPDATE organizations 
       SET subscription_status = 'active', 
           term_expires_at = $1 
       WHERE id = $2`,
      [expiresAt, orgId]
    );

    await logSuperadminAction({
      userId: req.user.id,
      action: 'LICENSE_EXTEND',
      targetType: 'organization',
      targetId: orgId,
      details: { expiresAt },
      ipAddress: getClientIp(req)
    });

    res.json({ success: true, message: 'Workspace expiration updated successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/superadmin/tenants/:id/deactivate
router.post('/tenants/:id/deactivate', async (req, res) => {
  try {
    const orgId = req.params.id;
    if (parseInt(orgId, 10) === 1) {
      return res.status(400).json({ error: 'Cannot deactivate the primary system organization' });
    }

    await query("UPDATE organizations SET subscription_status = 'deactivated' WHERE id = $1", [orgId]);

    await logSuperadminAction({
      userId: req.user.id,
      action: 'WORKSPACE_DEACTIVATE',
      targetType: 'organization',
      targetId: orgId,
      details: {},
      ipAddress: getClientIp(req)
    });

    res.json({ success: true, message: 'Workspace deactivated and hidden from list' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/superadmin/tenants/:id/activate
router.post('/tenants/:id/activate', async (req, res) => {
  try {
    const orgId = req.params.id;

    await query("UPDATE organizations SET subscription_status = 'active' WHERE id = $1", [orgId]);

    await logSuperadminAction({
      userId: req.user.id,
      action: 'WORKSPACE_ACTIVATE',
      targetType: 'organization',
      targetId: orgId,
      details: {},
      ipAddress: getClientIp(req)
    });

    res.json({ success: true, message: 'Workspace reactivated' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/superadmin/tenants/:id
router.delete('/tenants/:id', async (req, res) => {
  try {
    const orgId = req.params.id;
    if (parseInt(orgId, 10) === 1) {
      return res.status(400).json({ error: 'Cannot delete the primary system organization' });
    }

    const orgRes = await query('SELECT name, slug, is_demo FROM organizations WHERE id = $1', [orgId]);
    if (orgRes.rows.length === 0) {
      return res.status(404).json({ error: 'Workspace not found' });
    }
    if (orgRes.rows[0].is_demo || orgRes.rows[0].slug === 'demo-tournament') {
      return res.status(400).json({ error: 'Cannot delete the designated permanent Demo Sandbox workspace' });
    }

    const orgName = orgRes.rows[0].name;

    await query('DELETE FROM organizations WHERE id = $1', [orgId]);

    await logSuperadminAction({
      userId: req.user.id,
      action: 'WORKSPACE_DELETE',
      targetType: 'organization',
      targetId: orgId,
      details: { deletedName: orgName },
      ipAddress: getClientIp(req)
    });

    res.json({ success: true, message: `Workspace "${orgName}" deleted permanently` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/superadmin/billing/run-reminder-check
router.post('/billing/run-reminder-check', async (req, res) => {
  try {
    const results = await checkBillingReminders();
    await logSuperadminAction({
      userId: req.user.id,
      action: 'BILLING_REMINDER_CHECK',
      targetType: 'system',
      targetId: null,
      details: { triggeredCount: results.length },
      ipAddress: getClientIp(req)
    });
    res.json({ success: true, triggeredReminders: results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// 2. GLOBAL USER MANAGEMENT & ACCESS CONTROL
// =========================================================================

// GET /api/superadmin/users
// Fetch all platform users across all workspaces with search, role filtering & pagination
router.get('/users', async (req, res) => {
  try {
    const { search = '', role = 'all', orgId, isLocked, limit = 50, offset = 0 } = req.query;

    let conditions = ['1=1'];
    let params = [];
    let pIdx = 1;

    if (search.trim()) {
      conditions.push(`(u.name ILIKE $${pIdx} OR u.email ILIKE $${pIdx})`);
      params.push(`%${search.trim()}%`);
      pIdx++;
    }

    if (role && role !== 'all') {
      conditions.push(`u.role = $${pIdx}`);
      params.push(role);
      pIdx++;
    }

    if (orgId) {
      conditions.push(`(u.organization_id = $${pIdx} OR EXISTS (SELECT 1 FROM organization_users ou WHERE ou.user_id = u.id AND ou.organization_id = $${pIdx}))`);
      params.push(parseInt(orgId, 10));
      pIdx++;
    }

    if (isLocked !== undefined && isLocked !== '') {
      conditions.push(`u.is_locked = $${pIdx}`);
      params.push(isLocked === 'true');
      pIdx++;
    }

    const whereClause = conditions.join(' AND ');

    // Total count
    const countRes = await query(`SELECT COUNT(*)::int as total FROM users u WHERE ${whereClause}`, params);
    const total = countRes.rows[0].total;

    // Users with primary org and assigned orgs array
    const usersQuery = `
      SELECT 
        u.id, 
        u.email, 
        u.name, 
        u.role, 
        u.organization_id, 
        u.is_locked, 
        u.last_login_at, 
        u.token_version, 
        u.created_at,
        o.name AS primary_organization_name,
        o.slug AS primary_organization_slug,
        COALESCE(
          json_agg(
            json_build_object(
              'organization_id', ou_org.id,
              'organization_name', ou_org.name,
              'organization_slug', ou_org.slug,
              'role', ou.role
            )
          ) FILTER (WHERE ou_org.id IS NOT NULL), '[]'::json
        ) AS workspaces
      FROM users u
      LEFT JOIN organizations o ON o.id = u.organization_id
      LEFT JOIN organization_users ou ON ou.user_id = u.id
      LEFT JOIN organizations ou_org ON ou_org.id = ou.organization_id
      WHERE ${whereClause}
      GROUP BY u.id, o.name, o.slug
      ORDER BY u.created_at DESC
      LIMIT $${pIdx} OFFSET $${pIdx + 1}
    `;

    params.push(parseInt(limit, 10));
    params.push(parseInt(offset, 10));

    const usersRes = await query(usersQuery, params);

    res.json({
      total,
      limit: parseInt(limit, 10),
      offset: parseInt(offset, 10),
      users: usersRes.rows
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/superadmin/users
// Create a new user globally with specified role and initial workspace
router.post('/users', async (req, res) => {
  try {
    let { email, password, name, role = 'viewer', organization_id } = req.body;

    if (!email || !password || !name) {
      return res.status(400).json({ error: 'Email, password, and name are required' });
    }

    email = email.trim().toLowerCase();

    // Check email uniqueness
    const checkRes = await query('SELECT id FROM users WHERE email = $1', [email]);
    if (checkRes.rows.length > 0) {
      return res.status(400).json({ error: 'A user account with this email already exists' });
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);
    const orgId = organization_id ? parseInt(organization_id, 10) : null;

    const userRes = await query(`
      INSERT INTO users (email, password_hash, name, role, organization_id, created_at)
      VALUES ($1, $2, $3, $4, $5, NOW())
      RETURNING id, email, name, role, organization_id, is_locked, created_at
    `, [email, passwordHash, name.trim(), role, orgId]);

    const newUser = userRes.rows[0];

    // If org assigned, link in organization_users
    if (orgId) {
      await query(
        'INSERT INTO organization_users (organization_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
        [orgId, newUser.id, role === 'superadmin' ? 'admin' : role]
      );
    }

    await logSuperadminAction({
      userId: req.user.id,
      action: 'USER_CREATE',
      targetType: 'user',
      targetId: newUser.id,
      details: { email: newUser.email, role: newUser.role, organization_id: orgId },
      ipAddress: getClientIp(req)
    });

    res.status(201).json({ success: true, user: newUser });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/superadmin/users/:id
// Update user metadata, role, or locked status
router.put('/users/:id', async (req, res) => {
  try {
    const userId = req.params.id;
    let { name, email, role, is_locked, organization_id } = req.body;

    const currentRes = await query('SELECT * FROM users WHERE id = $1', [userId]);
    if (currentRes.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    const current = currentRes.rows[0];

    // Prevent demoting or locking oneself
    if (parseInt(userId, 10) === req.user.id) {
      if (role && role !== 'superadmin') {
        return res.status(400).json({ error: 'You cannot demote your own superadmin account' });
      }
      if (is_locked === true) {
        return res.status(400).json({ error: 'You cannot lock your own superadmin account' });
      }
    }

    if (email) {
      email = email.trim().toLowerCase();
      const emailCheck = await query('SELECT id FROM users WHERE email = $1 AND id <> $2', [email, userId]);
      if (emailCheck.rows.length > 0) {
        return res.status(400).json({ error: 'Email address is already in use by another account' });
      }
    }

    const updatedRes = await query(`
      UPDATE users SET
        name = COALESCE($1, name),
        email = COALESCE($2, email),
        role = COALESCE($3, role),
        is_locked = COALESCE($4, is_locked),
        organization_id = COALESCE($5, organization_id)
      WHERE id = $6
      RETURNING id, email, name, role, organization_id, is_locked, last_login_at, created_at
    `, [
      name ? name.trim() : null,
      email || null,
      role || null,
      is_locked !== undefined ? Boolean(is_locked) : null,
      organization_id !== undefined ? (organization_id ? parseInt(organization_id, 10) : null) : null,
      userId
    ]);

    const updated = updatedRes.rows[0];

    await logSuperadminAction({
      userId: req.user.id,
      action: 'USER_UPDATE',
      targetType: 'user',
      targetId: userId,
      details: { previous: { role: current.role, is_locked: current.is_locked }, updated: { role: updated.role, is_locked: updated.is_locked } },
      ipAddress: getClientIp(req)
    });

    res.json({ success: true, user: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/superadmin/users/:id/reset-password
// Set a new password or temporary password for a user
router.post('/users/:id/reset-password', async (req, res) => {
  try {
    const userId = req.params.id;
    const { new_password } = req.body;

    if (!new_password || new_password.trim().length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters long' });
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(new_password.trim(), salt);

    const result = await query(
      'UPDATE users SET password_hash = $1, token_version = token_version + 1 WHERE id = $2 RETURNING id, email',
      [passwordHash, userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    await logSuperadminAction({
      userId: req.user.id,
      action: 'USER_PASSWORD_RESET',
      targetType: 'user',
      targetId: userId,
      details: { targetEmail: result.rows[0].email },
      ipAddress: getClientIp(req)
    });

    res.json({ success: true, message: `Password reset successfully for ${result.rows[0].email}` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/superadmin/users/:id/workspaces
// Fetch all workspace memberships for a user
router.get('/users/:id/workspaces', async (req, res) => {
  try {
    const userId = req.params.id;

    const result = await query(`
      SELECT 
        o.id as organization_id, 
        o.name as organization_name, 
        o.slug as organization_slug, 
        o.event_title,
        ou.role as assigned_role,
        CASE WHEN LOWER(TRIM(o.creator_email)) = LOWER(TRIM(u.email)) THEN true ELSE false END as is_creator
      FROM organization_users ou
      JOIN organizations o ON o.id = ou.organization_id
      JOIN users u ON u.id = ou.user_id
      WHERE ou.user_id = $1
      ORDER BY o.name ASC
    `, [userId]);

    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/superadmin/users/:id/workspaces
// Sync / assign a user to a workspace with a role
router.post('/users/:id/workspaces', async (req, res) => {
  try {
    const userId = req.params.id;
    const { organization_id, role = 'admin', remove = false } = req.body;

    if (!organization_id) {
      return res.status(400).json({ error: 'organization_id is required' });
    }

    const orgId = parseInt(organization_id, 10);

    if (remove) {
      await query('DELETE FROM organization_users WHERE user_id = $1 AND organization_id = $2', [userId, orgId]);
      await logSuperadminAction({
        userId: req.user.id,
        action: 'USER_WORKSPACE_REMOVE',
        targetType: 'user',
        targetId: userId,
        details: { organization_id: orgId },
        ipAddress: getClientIp(req)
      });
      return res.json({ success: true, message: 'User removed from workspace' });
    }

    await query(`
      INSERT INTO organization_users (user_id, organization_id, role)
      VALUES ($1, $2, $3)
      ON CONFLICT (organization_id, user_id) 
      DO UPDATE SET role = EXCLUDED.role
    `, [userId, orgId, role]);

    await logSuperadminAction({
      userId: req.user.id,
      action: 'USER_WORKSPACE_ASSIGN',
      targetType: 'user',
      targetId: userId,
      details: { organization_id: orgId, role },
      ipAddress: getClientIp(req)
    });

    res.json({ success: true, message: 'User workspace access updated' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/superadmin/users/:id
// Delete a user permanently from the entire platform
router.delete('/users/:id', async (req, res) => {
  try {
    const userId = req.params.id;

    if (parseInt(userId, 10) === req.user.id) {
      return res.status(400).json({ error: 'You cannot delete your own superadmin account' });
    }

    const userRes = await query('SELECT email, name, role FROM users WHERE id = $1', [userId]);
    if (userRes.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    const targetUser = userRes.rows[0];

    await query('DELETE FROM users WHERE id = $1', [userId]);

    await logSuperadminAction({
      userId: req.user.id,
      action: 'USER_DELETE',
      targetType: 'user',
      targetId: userId,
      details: { deletedEmail: targetUser.email, deletedName: targetUser.name },
      ipAddress: getClientIp(req)
    });

    res.json({ success: true, message: `User "${targetUser.name}" (${targetUser.email}) deleted permanently` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// 3. GLOBAL PLATFORM SETTINGS ENGINE
// =========================================================================

// GET /api/superadmin/settings
// Fetch all platform parameters grouped by category
router.get('/settings', async (req, res) => {
  try {
    const result = await query('SELECT key, value, category, description, updated_at FROM platform_settings ORDER BY category, key ASC');
    
    // Group by category
    const grouped = {};
    result.rows.forEach(item => {
      const cat = item.category || 'general';
      if (!grouped[cat]) grouped[cat] = [];
      grouped[cat].push(item);
    });

    res.json({
      settings: result.rows,
      by_category: grouped
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/superadmin/settings
// Batch update platform parameters
router.put('/settings', async (req, res) => {
  try {
    const { settings } = req.body; // { key: value, ... }

    if (!settings || typeof settings !== 'object') {
      return res.status(400).json({ error: 'settings object required' });
    }

    const updatedKeys = [];
    for (const [key, value] of Object.entries(settings)) {
      await query(`
        INSERT INTO platform_settings (key, value, updated_at, updated_by)
        VALUES ($1, $2, NOW(), $3)
        ON CONFLICT (key) DO UPDATE SET
          value = EXCLUDED.value,
          updated_at = NOW(),
          updated_by = EXCLUDED.updated_by
      `, [key, String(value), req.user.id]);
      updatedKeys.push(key);
    }

    await logSuperadminAction({
      userId: req.user.id,
      action: 'SETTINGS_UPDATE',
      targetType: 'setting',
      targetId: 'batch',
      details: { updatedKeys },
      ipAddress: getClientIp(req)
    });

    res.json({ success: true, message: `Updated ${updatedKeys.length} settings`, updatedKeys });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// 4. AUDIT LOGS & SYSTEM HEALTH
// =========================================================================

// GET /api/superadmin/audit-logs
// Paginated audit activity stream
router.get('/audit-logs', async (req, res) => {
  try {
    const { limit = 50, offset = 0, action, targetType } = req.query;

    let conditions = ['1=1'];
    let params = [];
    let pIdx = 1;

    if (action) {
      conditions.push(`l.action = $${pIdx}`);
      params.push(action);
      pIdx++;
    }

    if (targetType) {
      conditions.push(`l.target_type = $${pIdx}`);
      params.push(targetType);
      pIdx++;
    }

    const whereClause = conditions.join(' AND ');

    const countRes = await query(`SELECT COUNT(*)::int as total FROM superadmin_audit_logs l WHERE ${whereClause}`, params);
    const total = countRes.rows[0].total;

    const logsQuery = `
      SELECT 
        l.id, 
        l.user_id, 
        l.action, 
        l.target_type, 
        l.target_id, 
        l.details, 
        l.ip_address, 
        l.created_at,
        u.name AS actor_name,
        u.email AS actor_email,
        u.role AS actor_role
      FROM superadmin_audit_logs l
      LEFT JOIN users u ON u.id = l.user_id
      WHERE ${whereClause}
      ORDER BY l.created_at DESC
      LIMIT $${pIdx} OFFSET $${pIdx + 1}
    `;

    params.push(parseInt(limit, 10));
    params.push(parseInt(offset, 10));

    const logsRes = await query(logsQuery, params);

    res.json({
      total,
      limit: parseInt(limit, 10),
      offset: parseInt(offset, 10),
      logs: logsRes.rows
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/superadmin/system/health
// System telemetry, database metrics, and row counts
router.get('/system/health', async (req, res) => {
  try {
    const [
      dbSizeRes,
      tenantsCountRes,
      usersCountRes,
      fixturesCountRes,
      teamsCountRes,
      feedCountRes,
      auditCountRes
    ] = await Promise.all([
      query("SELECT pg_size_pretty(pg_database_size(current_database())) as size"),
      query("SELECT COUNT(*)::int as total, count(*) FILTER (WHERE subscription_status = 'active')::int as active FROM organizations"),
      query("SELECT COUNT(*)::int as total, count(*) FILTER (WHERE role = 'superadmin')::int as superadmins FROM users"),
      query("SELECT COUNT(*)::int as total, count(*) FILTER (WHERE status = 'completed')::int as completed FROM fixtures"),
      query("SELECT COUNT(*)::int as total FROM teams"),
      query("SELECT COUNT(*)::int as total FROM spectator_feed_posts"),
      query("SELECT COUNT(*)::int as total FROM superadmin_audit_logs")
    ]);

    const memory = process.memoryUsage();

    res.json({
      status: 'healthy',
      timestamp: new Date().toISOString(),
      node_version: process.version,
      uptime_seconds: Math.round(process.uptime()),
      database: {
        size: dbSizeRes.rows[0]?.size || 'Unknown',
        connected: true
      },
      counts: {
        organizations_total: tenantsCountRes.rows[0].total,
        organizations_active: tenantsCountRes.rows[0].active,
        users_total: usersCountRes.rows[0].total,
        superadmins: usersCountRes.rows[0].superadmins,
        fixtures_total: fixturesCountRes.rows[0].total,
        fixtures_completed: fixturesCountRes.rows[0].completed,
        teams_total: teamsCountRes.rows[0].total,
        spectator_feed_posts: feedCountRes.rows[0].total,
        audit_logs: auditCountRes.rows[0].total
      },
      memory_mb: {
        rss: Math.round(memory.rss / 1024 / 1024),
        heap_used: Math.round(memory.heapUsed / 1024 / 1024),
        heap_total: Math.round(memory.heapTotal / 1024 / 1024)
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// 5. SCHOOL CRM, HEALTH SCORES, ONBOARDING & SEASON ROLLOVER
// =========================================================================

// GET /api/superadmin/crm/overview
// Platform-wide School CRM & Health Score overview
router.get('/crm/overview', async (req, res) => {
  try {
    const result = await query(`
      SELECT
        o.id, o.name, o.slug, o.event_title, o.creator_email,
        o.subscription_status, o.term_expires_at, o.archive_mode,
        o.crm_stage, o.school_type, o.province_region,
        o.billing_contact_person, o.billing_contact_number, o.created_at,
        (SELECT COUNT(*)::int FROM teams t WHERE t.organization_id = o.id) AS teams_count,
        (SELECT COUNT(*)::int FROM sports s WHERE s.organization_id = o.id) AS sports_count,
        (SELECT COUNT(*)::int FROM venues v WHERE v.organization_id = o.id) AS venues_count,
        (SELECT COUNT(DISTINCT ou.user_id)::int FROM organization_users ou WHERE ou.organization_id = o.id) AS staff_count,
        (SELECT COUNT(*)::int FROM fixtures f WHERE f.organization_id = o.id AND COALESCE(f.is_archived, FALSE) = FALSE) AS fixtures_count,
        (SELECT COUNT(*)::int FROM fixtures f WHERE f.organization_id = o.id AND COALESCE(f.is_archived, FALSE) = FALSE AND f.status IN ('completed', 'finished')) AS completed_fixtures_count,
        (SELECT COUNT(*)::int FROM athletics_events ae WHERE ae.organization_id = o.id AND COALESCE(ae.is_archived, FALSE) = FALSE) AS athletics_count,
        (SELECT COUNT(*)::int FROM athletics_events ae WHERE ae.organization_id = o.id AND COALESCE(ae.is_archived, FALSE) = FALSE AND ae.status IN ('completed', 'finished')) AS completed_athletics_count,
        (SELECT MAX(u.last_login_at) FROM users u JOIN organization_users ou ON ou.user_id = u.id WHERE ou.organization_id = o.id) AS last_user_login_at,
        (SELECT MAX(f.submitted_at) FROM fixtures f WHERE f.organization_id = o.id) AS last_score_at,
        (SELECT COUNT(*)::int FROM school_contacts sc WHERE sc.organization_id = o.id) AS contacts_count,
        (SELECT COUNT(*)::int FROM school_crm_notes sn WHERE sn.organization_id = o.id) AS notes_count,
        (SELECT COUNT(*)::int FROM seasons ss WHERE ss.organization_id = o.id) AS seasons_count,
        (SELECT COUNT(*)::int FROM school_records sr WHERE sr.organization_id = o.id AND sr.is_active = TRUE) AS records_count,
        (SELECT ss.name FROM seasons ss WHERE ss.organization_id = o.id AND ss.is_current = TRUE ORDER BY ss.id DESC LIMIT 1) AS current_season_name,
        (SELECT MIN(sn.follow_up_date) FROM school_crm_notes sn WHERE sn.organization_id = o.id AND sn.follow_up_date >= CURRENT_DATE) AS next_follow_up
      FROM organizations o
      ORDER BY o.created_at DESC
    `);

    const schools = result.rows.map((row) => ({
      ...row,
      health: computeSchoolHealth(row)
    }));

    const total = schools.length;
    const avgHealth = total > 0
      ? Math.round(schools.reduce((acc, s) => acc + s.health.health_score, 0) / total)
      : 0;
    const avgOnboarding = total > 0
      ? Math.round(schools.reduce((acc, s) => acc + s.health.onboarding.percent, 0) / total)
      : 0;

    const summary = {
      total_schools: total,
      avg_health_score: avgHealth,
      avg_onboarding_percent: avgOnboarding,
      healthy_count: schools.filter((s) => s.health.health_tier === 'healthy').length,
      attention_count: schools.filter((s) => s.health.health_tier === 'attention').length,
      at_risk_count: schools.filter((s) => s.health.health_tier === 'at_risk').length,
      off_season_count: schools.filter((s) => s.health.health_tier === 'off_season').length,
      renewing_30d_count: schools.filter((s) => ['critical_7d', 'upcoming_30d'].includes(s.health.renewal_urgency)).length,
      expired_count: schools.filter((s) => s.health.renewal_urgency === 'expired').length
    };

    res.json({ summary, schools });
  } catch (err) {
    console.error('Error fetching CRM overview:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/superadmin/tenants/:id/crm
// Detailed CRM profile (health, onboarding, contacts, notes, seasons) for one school
router.get('/tenants/:id/crm', async (req, res) => {
  try {
    const orgId = Number(req.params.id);
    await ensureCurrentSeason(orgId);

    const [orgRes, contactsRes, notesRes, seasonsRes, recordsCountRes] = await Promise.all([
      query(`
        SELECT
          o.*,
          (SELECT COUNT(*)::int FROM teams t WHERE t.organization_id = o.id) AS teams_count,
          (SELECT COUNT(*)::int FROM sports s WHERE s.organization_id = o.id) AS sports_count,
          (SELECT COUNT(*)::int FROM venues v WHERE v.organization_id = o.id) AS venues_count,
          (SELECT COUNT(DISTINCT ou.user_id)::int FROM organization_users ou WHERE ou.organization_id = o.id) AS staff_count,
          (SELECT COUNT(*)::int FROM fixtures f WHERE f.organization_id = o.id AND COALESCE(f.is_archived, FALSE) = FALSE) AS fixtures_count,
          (SELECT COUNT(*)::int FROM fixtures f WHERE f.organization_id = o.id AND COALESCE(f.is_archived, FALSE) = FALSE AND f.status IN ('completed', 'finished')) AS completed_fixtures_count,
          (SELECT COUNT(*)::int FROM athletics_events ae WHERE ae.organization_id = o.id AND COALESCE(ae.is_archived, FALSE) = FALSE) AS athletics_count,
          (SELECT COUNT(*)::int FROM athletics_events ae WHERE ae.organization_id = o.id AND COALESCE(ae.is_archived, FALSE) = FALSE AND ae.status IN ('completed', 'finished')) AS completed_athletics_count,
          (SELECT MAX(u.last_login_at) FROM users u JOIN organization_users ou ON ou.user_id = u.id WHERE ou.organization_id = o.id) AS last_user_login_at,
          (SELECT MAX(f.submitted_at) FROM fixtures f WHERE f.organization_id = o.id) AS last_score_at
        FROM organizations o WHERE o.id = $1
      `, [orgId]),
      query('SELECT * FROM school_contacts WHERE organization_id = $1 ORDER BY is_primary DESC, created_at ASC', [orgId]),
      query('SELECT * FROM school_crm_notes WHERE organization_id = $1 ORDER BY is_pinned DESC, created_at DESC', [orgId]),
      query(`
        SELECT s.*,
          (SELECT COUNT(*)::int FROM fixtures f WHERE f.season_id = s.id) AS fixtures_count,
          (SELECT COUNT(*)::int FROM athletics_events ae WHERE ae.season_id = s.id) AS athletics_count
        FROM seasons s WHERE s.organization_id = $1
        ORDER BY s.is_current DESC, s.year DESC, s.created_at DESC
      `, [orgId]),
      query('SELECT COUNT(*)::int AS count FROM school_records WHERE organization_id = $1 AND is_active = TRUE', [orgId])
    ]);

    if (orgRes.rows.length === 0) {
      return res.status(404).json({ error: 'School workspace not found' });
    }

    const school = orgRes.rows[0];
    res.json({
      school,
      health: computeSchoolHealth(school),
      contacts: contactsRes.rows,
      notes: notesRes.rows,
      seasons: seasonsRes.rows,
      records_count: recordsCountRes.rows[0]?.count || 0
    });
  } catch (err) {
    console.error('Error fetching tenant CRM:', err);
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/superadmin/tenants/:id/crm
// Update school CRM stage, school type, province/region, or archive mode
router.patch('/tenants/:id/crm', async (req, res) => {
  try {
    const orgId = Number(req.params.id);
    const { crm_stage, school_type, province_region, archive_mode } = req.body;

    const updated = await query(
      `UPDATE organizations
       SET crm_stage = COALESCE($1, crm_stage),
           school_type = COALESCE($2, school_type),
           province_region = COALESCE($3, province_region),
           archive_mode = COALESCE($4, archive_mode)
       WHERE id = $5
       RETURNING id, name, crm_stage, school_type, province_region, archive_mode`,
      [crm_stage || null, school_type || null, province_region !== undefined ? province_region : null, archive_mode !== undefined ? Boolean(archive_mode) : null, orgId]
    );

    if (updated.rows.length === 0) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    await logSuperadminAction({
      userId: req.user.id,
      action: 'UPDATE_SCHOOL_CRM',
      targetType: 'organization',
      targetId: orgId,
      details: req.body,
      ipAddress: getClientIp(req)
    });
    res.json(updated.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/superadmin/tenants/:id/contacts
router.post('/tenants/:id/contacts', async (req, res) => {
  try {
    const orgId = Number(req.params.id);
    const { name, role = 'Sports Director', email = '', phone = '', is_primary = false, notes = '' } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Contact name is required' });
    }

    if (is_primary) {
      await query('UPDATE school_contacts SET is_primary = FALSE WHERE organization_id = $1', [orgId]);
    }

    const inserted = await query(
      `INSERT INTO school_contacts (organization_id, name, role, email, phone, is_primary, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [orgId, name.trim(), role.trim(), email.trim(), phone.trim(), Boolean(is_primary), notes.trim()]
    );

    res.status(201).json(inserted.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/superadmin/tenants/:id/contacts/:contactId
router.delete('/tenants/:id/contacts/:contactId', async (req, res) => {
  try {
    await query('DELETE FROM school_contacts WHERE id = $1 AND organization_id = $2', [req.params.contactId, req.params.id]);
    res.json({ message: 'Contact removed' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/superadmin/tenants/:id/notes
router.post('/tenants/:id/notes', async (req, res) => {
  try {
    const orgId = Number(req.params.id);
    const { category = 'general', content, follow_up_date = null, is_pinned = false } = req.body;
    if (!content || !content.trim()) {
      return res.status(400).json({ error: 'Note content is required' });
    }

    const inserted = await query(
      `INSERT INTO school_crm_notes (organization_id, author_id, author_name, category, content, follow_up_date, is_pinned)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [orgId, req.user.id, req.user.name || req.user.email, category, content.trim(), follow_up_date || null, Boolean(is_pinned)]
    );

    res.status(201).json(inserted.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/superadmin/tenants/:id/notes/:noteId
router.delete('/tenants/:id/notes/:noteId', async (req, res) => {
  try {
    await query('DELETE FROM school_crm_notes WHERE id = $1 AND organization_id = $2', [req.params.noteId, req.params.id]);
    res.json({ message: 'Note deleted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/superadmin/tenants/:id/rollover
// Superadmin one-click Season Archive & Rollover for a school
router.post('/tenants/:id/rollover', async (req, res) => {
  try {
    const orgId = Number(req.params.id);
    const {
      new_season_name,
      new_year,
      new_term = 'Term 1',
      new_event_title,
      extract_records = true,
      record_champion = true,
      notes = ''
    } = req.body;

    if (!new_season_name || !new_season_name.trim()) {
      return res.status(400).json({ error: 'New season name is required' });
    }

    const result = await archiveAndRolloverSeason({
      organizationId: orgId,
      newSeasonName: new_season_name,
      newYear: new_year,
      newTerm: new_term,
      newEventTitle: new_event_title,
      extractRecords: extract_records,
      recordChampion: record_champion,
      notes,
      userId: req.user.id
    });

    await logSuperadminAction({
      userId: req.user.id,
      action: 'SEASON_ROLLOVER',
      targetType: 'organization',
      targetId: orgId,
      details: { archived_season: result.archived_season.name, new_season: result.new_season.name, records_synced: result.records_synced },
      ipAddress: getClientIp(req)
    });

    res.json({
      message: `School rolled over to "${result.new_season.name}" successfully!`,
      ...result
    });
  } catch (err) {
    console.error('Superadmin rollover error:', err);
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/superadmin/tenants/:id/archive-mode
// Toggle Off-Season Archive (Hibernation) Mode for any school
router.patch('/tenants/:id/archive-mode', async (req, res) => {
  try {
    const orgId = Number(req.params.id);
    const isArchived = Boolean(req.body.archive_mode);

    await query(
      `UPDATE organizations
       SET archive_mode = $1,
           crm_stage = CASE WHEN $1 = TRUE THEN 'off_season' WHEN crm_stage = 'off_season' THEN 'active_client' ELSE crm_stage END
       WHERE id = $2`,
      [isArchived, orgId]
    );

    await logSuperadminAction({
      userId: req.user.id,
      action: isArchived ? 'ENABLE_ARCHIVE_MODE' : 'DISABLE_ARCHIVE_MODE',
      targetType: 'organization',
      targetId: orgId,
      details: { archive_mode: isArchived },
      ipAddress: getClientIp(req)
    });
    res.json({ archive_mode: isArchived });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// 6. SINGLE-USE ACTIVATION CODES (PRE-PAID INSTANT ONBOARDING)
// =========================================================================

// GET /api/superadmin/activation-codes
router.get('/activation-codes', async (req, res) => {
  try {
    const result = await query(`
      SELECT ac.*,
             u.name AS created_by_name,
             o.name AS redeemed_school_name,
             o.slug AS redeemed_school_slug
      FROM activation_codes ac
      LEFT JOIN users u ON ac.created_by = u.id
      LEFT JOIN organizations o ON ac.redeemed_by_org_id = o.id
      ORDER BY ac.created_at DESC
      LIMIT 100
    `);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/superadmin/activation-codes
router.post('/activation-codes', async (req, res) => {
  try {
    const { billing_cycle = 'term', school_hint = '', expires_in_days = 30 } = req.body;
    const cycle = billing_cycle === 'annual' ? 'annual' : 'term';
    const pricing = await getPlatformPricing();

    const durationDays = cycle === 'annual' ? pricing.annual_duration_days : pricing.term_duration_days;
    const amountUsd = cycle === 'annual' ? pricing.annual_price_usd : pricing.term_price_usd;
    const prefix = cycle === 'annual' ? 'FG-ANN' : 'FG-TERM';
    const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
    const code = `${prefix}-${rand}`;

    const inserted = await query(
      `INSERT INTO activation_codes (code, billing_cycle, duration_days, amount_usd, school_hint, created_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW() + ($7 * INTERVAL '1 day'))
       RETURNING *`,
      [code, cycle, durationDays, amountUsd, String(school_hint || '').trim(), req.user.id, Number(expires_in_days) || 30]
    );

    await logSuperadminAction({
      userId: req.user.id,
      action: 'CREATE_ACTIVATION_CODE',
      targetType: 'activation_code',
      targetId: inserted.rows[0].id,
      details: { code, billing_cycle: cycle, durationDays, amountUsd, school_hint },
      ipAddress: getClientIp(req)
    });

    res.status(201).json(inserted.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/superadmin/activation-codes/:id (Revoke unused code)
router.delete('/activation-codes/:id', async (req, res) => {
  try {
    const updated = await query(
      `UPDATE activation_codes SET is_revoked = TRUE
       WHERE id = $1 AND redeemed_by_org_id IS NULL
       RETURNING id, code`,
      [req.params.id]
    );
    if (updated.rows.length === 0) {
      return res.status(400).json({ error: 'Code not found or already redeemed' });
    }
    await logSuperadminAction({
      userId: req.user.id,
      action: 'REVOKE_ACTIVATION_CODE',
      targetType: 'activation_code',
      targetId: req.params.id,
      details: { code: updated.rows[0].code },
      ipAddress: getClientIp(req)
    });
    res.json({ success: true, id: updated.rows[0].id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// 7. REVENUE LEDGER, BULK ACTIONS, BLUEPRINTS, BROADCASTS & SUPPORT TICKETS
// =========================================================================

// GET /api/superadmin/ledger
router.get('/ledger', async (req, res) => {
  try {
    const pricing = await getPlatformPricing();
    const [entriesRes, pendingRes] = await Promise.all([
      query(`
        SELECT pl.*, o.name AS school_name, o.slug AS school_slug, u.name AS approved_by_name
        FROM payment_ledger pl
        JOIN organizations o ON pl.organization_id = o.id
        LEFT JOIN users u ON pl.approved_by = u.id
        ORDER BY pl.paid_at DESC
        LIMIT 200
      `),
      query(`
        SELECT billing_cycle, COUNT(*)::int AS count
        FROM organizations
        WHERE subscription_status IN ('pending_payment', 'pending_verification') AND COALESCE(is_demo, FALSE) = FALSE
        GROUP BY billing_cycle
      `)
    ]);

    const entries = entriesRes.rows;
    const totalRevenue = entries.reduce((sum, e) => sum + Number(e.amount_usd || 0), 0);
    const termCount = entries.filter((e) => e.billing_cycle === 'term').length;
    const annualCount = entries.filter((e) => e.billing_cycle === 'annual').length;

    let pendingPipelineValue = 0;
    for (const r of pendingRes.rows) {
      pendingPipelineValue += Number(r.count) * (r.billing_cycle === 'annual' ? pricing.annual_price_usd : pricing.term_price_usd);
    }

    res.json({
      summary: {
        total_revenue_usd: totalRevenue,
        total_payments: entries.length,
        term_payments: termCount,
        annual_payments: annualCount,
        pending_pipeline_usd: pendingPipelineValue,
        currency_symbol: pricing.currency_symbol
      },
      entries
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/superadmin/tenants/bulk
router.post('/tenants/bulk', async (req, res) => {
  try {
    const { tenant_ids = [], action, days = 30 } = req.body;
    const ids = (Array.isArray(tenant_ids) ? tenant_ids : []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
    if (ids.length === 0) {
      return res.status(400).json({ error: 'Select at least one school workspace.' });
    }

    let affected = 0;
    if (action === 'enable_archive_mode') {
      const r = await query(
        `UPDATE organizations SET archive_mode = TRUE, crm_stage = 'off_season'
         WHERE id = ANY($1::int[]) AND COALESCE(is_demo, FALSE) = FALSE`,
        [ids]
      );
      affected = r.rowCount;
    } else if (action === 'disable_archive_mode') {
      const r = await query(
        `UPDATE organizations SET archive_mode = FALSE,
           crm_stage = CASE WHEN crm_stage = 'off_season' THEN 'active_client' ELSE crm_stage END
         WHERE id = ANY($1::int[])`,
        [ids]
      );
      affected = r.rowCount;
    } else if (action === 'extend_days') {
      const extDays = Math.max(1, parseInt(days, 10) || 30);
      const r = await query(
        `UPDATE organizations
         SET subscription_status = 'active',
             term_expires_at = GREATEST(COALESCE(term_expires_at, NOW()), NOW()) + ($1 * INTERVAL '1 day')
         WHERE id = ANY($2::int[]) AND COALESCE(is_demo, FALSE) = FALSE`,
        [extDays, ids]
      );
      affected = r.rowCount;
    } else {
      return res.status(400).json({ error: `Unsupported bulk action: ${action}` });
    }

    await logSuperadminAction({
      userId: req.user.id,
      action: `BULK_${String(action).toUpperCase()}`,
      targetType: 'organization',
      targetId: ids.join(','),
      details: { tenant_ids: ids, action, days, affected },
      ipAddress: getClientIp(req)
    });

    res.json({ success: true, affected, message: `Bulk action "${action}" applied to ${affected} school(s).` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/superadmin/tenants/:id/apply-blueprint
router.post('/tenants/:id/apply-blueprint', async (req, res) => {
  try {
    const orgId = Number(req.params.id);
    const { blueprint_id } = req.body;
    const summary = await applyBlueprintToOrg(orgId, blueprint_id);
    await logSuperadminAction({
      userId: req.user.id,
      action: 'APPLY_BLUEPRINT',
      targetType: 'organization',
      targetId: orgId,
      details: summary,
      ipAddress: getClientIp(req)
    });
    res.json({ success: true, ...summary });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// GET /api/superadmin/broadcasts
router.get('/broadcasts', async (req, res) => {
  try {
    const result = await query(`
      SELECT pb.*, u.name AS created_by_name
      FROM platform_broadcasts pb
      LEFT JOIN users u ON pb.created_by = u.id
      ORDER BY pb.created_at DESC
      LIMIT 50
    `);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/superadmin/broadcasts
router.post('/broadcasts', async (req, res) => {
  try {
    const { title, message, target_audience = 'all', priority = 'info', expires_at = null } = req.body;
    if (!title || !title.trim() || !message || !message.trim()) {
      return res.status(400).json({ error: 'Broadcast title and message are required.' });
    }
    const inserted = await query(
      `INSERT INTO platform_broadcasts (title, message, target_audience, priority, expires_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [title.trim(), message.trim(), target_audience, priority, expires_at || null, req.user.id]
    );
    res.status(201).json(inserted.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/superadmin/broadcasts/:id
router.patch('/broadcasts/:id', async (req, res) => {
  try {
    const { is_active } = req.body;
    const updated = await query(
      'UPDATE platform_broadcasts SET is_active = $1 WHERE id = $2 RETURNING *',
      [Boolean(is_active), req.params.id]
    );
    res.json(updated.rows[0] || {});
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/superadmin/broadcasts/:id
router.delete('/broadcasts/:id', async (req, res) => {
  try {
    await query('DELETE FROM platform_broadcasts WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/superadmin/tickets
router.get('/tickets', async (req, res) => {
  try {
    const result = await query(`
      SELECT st.*, o.name AS school_name, o.slug AS school_slug
      FROM support_tickets st
      JOIN organizations o ON st.organization_id = o.id
      ORDER BY
        CASE st.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END,
        st.created_at DESC
      LIMIT 100
    `);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/superadmin/tickets/:id
router.patch('/tickets/:id', async (req, res) => {
  try {
    const { status, admin_reply } = req.body;
    const isResolved = status === 'resolved';
    const updated = await query(
      `UPDATE support_tickets
       SET status = COALESCE($1, status),
           admin_reply = COALESCE($2, admin_reply),
           resolved_by = CASE WHEN $3 THEN $4 ELSE resolved_by END,
           resolved_at = CASE WHEN $3 THEN NOW() ELSE resolved_at END,
           updated_at = NOW()
       WHERE id = $5
       RETURNING *`,
      [status || null, admin_reply !== undefined ? admin_reply : null, isResolved, req.user.id, req.params.id]
    );
    if (updated.rows.length === 0) return res.status(404).json({ error: 'Ticket not found' });
    res.json(updated.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// 8. NATIONAL RANKINGS MODERATION & SAFEGUARDING QUEUE
// =========================================================================

// GET /api/superadmin/rankings
router.get('/rankings', async (req, res) => {
  try {
    const { status = 'all' } = req.query;
    const params = [];
    let where = '';
    if (status && status !== 'all') {
      params.push(status);
      where = `WHERE pr.moderation_status = $1`;
    }
    const result = await query(`
      SELECT pr.*, o.name AS school_name, o.province_region,
             COALESCE(o.rankings_privacy_mode, 'school_only') AS rankings_privacy_mode
      FROM platform_rankings pr
      JOIN organizations o ON pr.organization_id = o.id
      ${where}
      ORDER BY
        CASE pr.moderation_status WHEN 'flagged' THEN 0 WHEN 'pending' THEN 1 WHEN 'approved' THEN 2 ELSE 3 END,
        pr.created_at DESC
      LIMIT 150
    `, params);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/superadmin/rankings/sync-all
router.post('/rankings/sync-all', async (req, res) => {
  try {
    const summary = await syncPlatformRankings(null);
    res.json({ success: true, ...summary, message: `Rebuilt rankings: ${summary.synced} synced, ${summary.flagged} flagged.` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/superadmin/rankings/:id (Verify, Force School-Only, or Reject/Takedown)
router.patch('/rankings/:id', async (req, res) => {
  try {
    const { moderation_status, force_school_only, is_athlete_protected, verify } = req.body;
    const updated = await query(
      `UPDATE platform_rankings
       SET moderation_status = COALESCE($1, moderation_status),
           force_school_only = COALESCE($2, force_school_only),
           is_athlete_protected = COALESCE($3, is_athlete_protected),
           verified_by = CASE WHEN $4 = TRUE THEN $5 ELSE verified_by END,
           verified_at = CASE WHEN $4 = TRUE THEN NOW() ELSE verified_at END
       WHERE id = $6
       RETURNING *`,
      [
        moderation_status || null,
        force_school_only !== undefined ? Boolean(force_school_only) : null,
        is_athlete_protected !== undefined ? Boolean(is_athlete_protected) : null,
        Boolean(verify),
        req.user.id,
        req.params.id
      ]
    );
    if (updated.rows.length === 0) return res.status(404).json({ error: 'Ranking entry not found' });

    await logSuperadminAction({
      userId: req.user.id,
      action: 'MODERATE_RANKING',
      targetType: 'platform_ranking',
      targetId: req.params.id,
      details: req.body,
      ipAddress: getClientIp(req)
    });

    res.json(updated.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
