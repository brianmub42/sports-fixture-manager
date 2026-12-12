import { Router } from 'express';
import { query } from '../db.js';
import { authMiddleware, requireAdmin } from '../middleware/auth.js';
import { SCHOOL_BLUEPRINTS, applyBlueprintToOrg } from '../lib/blueprints.js';

const router = Router();

// GET /api/support/broadcasts
// Active platform broadcasts targeted to this school workspace
router.get('/broadcasts', async (req, res) => {
  try {
    if (!req.orgId) return res.json([]);
    const orgRes = await query(
      'SELECT subscription_status, term_expires_at, archive_mode FROM organizations WHERE id = $1',
      [req.orgId]
    );
    const org = orgRes.rows[0] || {};
    const daysLeft = org.term_expires_at
      ? Math.ceil((new Date(org.term_expires_at) - new Date()) / (1000 * 60 * 60 * 24))
      : null;

    const audiences = ['all'];
    if (org.archive_mode) audiences.push('off_season');
    if (org.subscription_status === 'active') audiences.push('active');
    if (daysLeft !== null && daysLeft <= 30) audiences.push('expiring_30d');
    if (['pending_payment', 'pending_verification', 'suspended'].includes(org.subscription_status)) {
      audiences.push('pending_payment');
    }

    const result = await query(
      `SELECT id, title, message, target_audience, priority, created_at
       FROM platform_broadcasts
       WHERE is_active = TRUE
         AND (expires_at IS NULL OR expires_at > NOW())
         AND target_audience = ANY($1::text[])
       ORDER BY
         CASE priority WHEN 'urgent' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END,
         created_at DESC
       LIMIT 5`,
      [audiences]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/support/tickets (Workspace's own support tickets)
router.get('/tickets', authMiddleware, async (req, res) => {
  try {
    const result = await query(
      `SELECT * FROM support_tickets
       WHERE organization_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [req.orgId]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/support/tickets (Submit a support ticket from inside a workspace)
router.post('/tickets', authMiddleware, async (req, res) => {
  try {
    const { subject, description, category = 'general', priority = 'normal' } = req.body;
    if (!subject || !subject.trim() || !description || !description.trim()) {
      return res.status(400).json({ error: 'Subject and description are required.' });
    }

    const inserted = await query(
      `INSERT INTO support_tickets (
        organization_id, user_id, reporter_name, reporter_email,
        subject, description, category, priority, status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'open')
      RETURNING *`,
      [
        req.orgId,
        req.user.id,
        req.user.name || req.user.email,
        req.user.email,
        subject.trim().slice(0, 180),
        description.trim(),
        category,
        priority
      ]
    );
    res.status(201).json(inserted.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/support/receipts (Official payment receipts for this school workspace)
router.get('/receipts', authMiddleware, requireAdmin, async (req, res) => {
  try {
    const result = await query(
      `SELECT pl.*, o.name AS school_name, o.slug AS school_slug, o.billing_address, o.creator_email
       FROM payment_ledger pl
       JOIN organizations o ON pl.organization_id = o.id
       WHERE pl.organization_id = $1
       ORDER BY pl.paid_at DESC`,
      [req.orgId]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/support/blueprints (List available 1-click school sport blueprints)
router.get('/blueprints', (req, res) => {
  res.json(SCHOOL_BLUEPRINTS);
});

// POST /api/support/blueprints/apply (Apply a 1-click school sport blueprint to the active workspace)
router.post('/blueprints/apply', authMiddleware, requireAdmin, async (req, res) => {
  try {
    const { blueprint_id } = req.body;
    if (!blueprint_id) return res.status(400).json({ error: 'blueprint_id is required' });
    const summary = await applyBlueprintToOrg(req.orgId, blueprint_id);
    res.json({
      message: `Applied "${summary.blueprint}": +${summary.sports_added} sports, +${summary.venues_added} venues, +${summary.events_added} events.`,
      ...summary
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
