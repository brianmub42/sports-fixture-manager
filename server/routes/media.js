import { Router } from 'express';
import { query } from '../db.js';
import { authMiddleware, requireMediaOrAdmin } from '../middleware/auth.js';

const router = Router();

// ==========================================
// 1. TV ADVERTS (CRUD)
// ==========================================

// GET /api/media/adverts
// Returns active (or all) adverts for current organization
router.get('/adverts', async (req, res) => {
  try {
    const { activeOnly } = req.query;
    let sql = 'SELECT * FROM tv_adverts WHERE organization_id = $1';
    const params = [req.orgId];

    if (activeOnly === 'true') {
      sql += ' AND is_active = true';
    }

    sql += ' ORDER BY sort_order ASC, created_at DESC';

    const result = await query(sql, params);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/media/adverts (Admin or Media Manager)
router.post('/adverts', authMiddleware, requireMediaOrAdmin, async (req, res) => {
  try {
    const {
      title,
      tagline,
      banner_url,
      logo_url,
      website_url,
      display_duration_seconds = 10,
      display_type = 'both',
      is_active = true,
      sort_order = 0,
      sponsor_tier = 'partner',
      voucher_title,
      voucher_description,
      cta_label
    } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({ error: 'Title is required' });
    }

    const duration = parseInt(display_duration_seconds, 10) || 10;

    const result = await query(
      `INSERT INTO tv_adverts 
       (organization_id, title, tagline, banner_url, logo_url, website_url, display_duration_seconds, display_type, is_active, sort_order, sponsor_tier, voucher_title, voucher_description, cta_label)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       RETURNING *`,
      [
        req.orgId,
        title.trim(),
        tagline ? tagline.trim() : null,
        banner_url || null,
        logo_url || null,
        website_url ? website_url.trim() : null,
        Math.max(3, Math.min(60, duration)),
        display_type || 'both',
        is_active ?? true,
        parseInt(sort_order, 10) || 0,
        sponsor_tier || 'partner',
        voucher_title ? voucher_title.trim() : null,
        voucher_description ? voucher_description.trim() : null,
        cta_label ? cta_label.trim() : null
      ]
    );

    const advert = result.rows[0];

    // Broadcast update to all active TV screens
    if (req.io) {
      req.io.to(`tenant-${req.orgId}`).emit('tv-adverts-updated', { action: 'create', advert });
    }

    res.status(201).json(advert);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/media/adverts/:id (Admin or Media Manager)
router.put('/adverts/:id', authMiddleware, requireMediaOrAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const {
      title,
      tagline,
      banner_url,
      logo_url,
      website_url,
      display_duration_seconds,
      display_type,
      is_active,
      sort_order,
      sponsor_tier,
      voucher_title,
      voucher_description,
      cta_label
    } = req.body;

    // Verify ownership
    const check = await query('SELECT * FROM tv_adverts WHERE id = $1 AND organization_id = $2', [id, req.orgId]);
    if (check.rows.length === 0) {
      return res.status(404).json({ error: 'Advert not found' });
    }

    const current = check.rows[0];
    const duration = display_duration_seconds !== undefined
      ? Math.max(3, Math.min(60, parseInt(display_duration_seconds, 10) || 10))
      : current.display_duration_seconds;

    const result = await query(
      `UPDATE tv_adverts
       SET title = $1, tagline = $2, banner_url = $3, logo_url = $4, website_url = $5,
           display_duration_seconds = $6, display_type = $7, is_active = $8, sort_order = $9,
           sponsor_tier = $10, voucher_title = $11, voucher_description = $12, cta_label = $13
       WHERE id = $14 AND organization_id = $15
       RETURNING *`,
      [
        title !== undefined ? title.trim() : current.title,
        tagline !== undefined ? (tagline ? tagline.trim() : null) : current.tagline,
        banner_url !== undefined ? banner_url : current.banner_url,
        logo_url !== undefined ? logo_url : current.logo_url,
        website_url !== undefined ? (website_url ? website_url.trim() : null) : current.website_url,
        duration,
        display_type !== undefined ? display_type : current.display_type,
        is_active !== undefined ? is_active : current.is_active,
        sort_order !== undefined ? parseInt(sort_order, 10) || 0 : current.sort_order,
        sponsor_tier !== undefined ? sponsor_tier : (current.sponsor_tier || 'partner'),
        voucher_title !== undefined ? (voucher_title ? voucher_title.trim() : null) : current.voucher_title,
        voucher_description !== undefined ? (voucher_description ? voucher_description.trim() : null) : current.voucher_description,
        cta_label !== undefined ? (cta_label ? cta_label.trim() : null) : current.cta_label,
        id,
        req.orgId
      ]
    );

    const updated = result.rows[0];

    if (req.io) {
      req.io.to(`tenant-${req.orgId}`).emit('tv-adverts-updated', { action: 'update', advert: updated });
    }

    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/media/adverts/:id (Admin or Media Manager)
router.delete('/adverts/:id', authMiddleware, requireMediaOrAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const result = await query(
      'DELETE FROM tv_adverts WHERE id = $1 AND organization_id = $2 RETURNING id',
      [id, req.orgId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Advert not found' });
    }

    if (req.io) {
      req.io.to(`tenant-${req.orgId}`).emit('tv-adverts-updated', { action: 'delete', advertId: id });
    }

    res.json({ success: true, id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// 2. TV ANNOUNCEMENTS (Live Push)
// ==========================================

// GET /api/media/announcements
router.get('/announcements', async (req, res) => {
  try {
    const { activeOnly } = req.query;
    let sql = 'SELECT * FROM tv_announcements WHERE organization_id = $1';
    const params = [req.orgId];

    if (activeOnly === 'true') {
      sql += ' AND is_active = true';
    }

    sql += ' ORDER BY created_at DESC';

    const result = await query(sql, params);
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/media/announcements (Admin or Media Manager - Live Push)
router.post('/announcements', authMiddleware, requireMediaOrAdmin, async (req, res) => {
  try {
    const {
      title,
      message,
      priority = 'normal', // 'normal' (ticker only) or 'urgent' (fullscreen banner overlay)
      display_duration_seconds = 15,
      is_active = true
    } = req.body;

    if (!message || !message.trim()) {
      return res.status(400).json({ error: 'Announcement message is required' });
    }

    const duration = Math.max(5, Math.min(120, parseInt(display_duration_seconds, 10) || 15));

    const result = await query(
      `INSERT INTO tv_announcements
       (organization_id, title, message, priority, display_duration_seconds, is_active)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        req.orgId,
        title ? title.trim() : null,
        message.trim(),
        priority || 'normal',
        duration,
        is_active ?? true
      ]
    );

    const announcement = result.rows[0];

    // Emit live push to TV screens immediately
    if (req.io) {
      req.io.to(`tenant-${req.orgId}`).emit('tv-announcement', announcement);
    }

    res.status(201).json(announcement);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/media/announcements/:id
router.delete('/announcements/:id', authMiddleware, requireMediaOrAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const result = await query(
      'DELETE FROM tv_announcements WHERE id = $1 AND organization_id = $2 RETURNING id',
      [id, req.orgId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Announcement not found' });
    }

    if (req.io) {
      req.io.to(`tenant-${req.orgId}`).emit('tv-announcement-dismissed', { id });
    }

    res.json({ success: true, id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// 3. ADMIN / MEDIA TV LAYOUT OVERRIDE
// ==========================================

// POST /api/media/tv-layout-override
// Body: { mode: 'auto' | 'force_showcase' | 'force_live' }
router.post('/tv-layout-override', authMiddleware, requireMediaOrAdmin, async (req, res) => {
  try {
    const { mode } = req.body;
    if (!['auto', 'force_showcase', 'force_live'].includes(mode)) {
      return res.status(400).json({ error: 'Invalid mode. Must be auto, force_showcase, or force_live' });
    }

    await query(
      `INSERT INTO settings (organization_id, key, value) 
       VALUES ($1, 'tv_layout_mode', $2) 
       ON CONFLICT (organization_id, key) DO UPDATE SET value = $2`,
      [req.orgId, mode]
    );

    // Instant socket broadcast to all connected TV screens
    if (req.io) {
      req.io.to(`tenant-${req.orgId}`).emit('tv-layout-override', { mode });
    }

    res.json({ success: true, mode });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// 4. FORCE COMPLETE STALE FIXTURE (Admin / Media Override)
// ==========================================

// POST /api/media/force-complete-fixture/:id
router.post('/force-complete-fixture/:id', authMiddleware, requireMediaOrAdmin, async (req, res) => {
  try {
    const fixtureId = req.params.id;
    const fixCheck = await query('SELECT * FROM fixtures WHERE id = $1 AND organization_id = $2', [fixtureId, req.orgId]);
    if (fixCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Fixture not found' });
    }

    const fixture = fixCheck.rows[0];
    const scoreA = fixture.score_a !== null ? fixture.score_a : 0;
    const scoreB = fixture.score_b !== null ? fixture.score_b : 0;
    let status = 'completed';
    let winnerId = null;

    if (fixture.scoring_type !== 'placement') {
      if (scoreA > scoreB) winnerId = fixture.team_a_id;
      else if (scoreB > scoreA) winnerId = fixture.team_b_id;
      else status = 'draw';
    }

    const result = await query(
      `UPDATE fixtures
       SET status = $1, score_a = $2, score_b = $3, winner_id = $4,
           submitted_at = NOW(), submitted_by = $5, updated_at = NOW()
       WHERE id = $6 AND organization_id = $7
       RETURNING *`,
      [status, scoreA, scoreB, winnerId, `${req.user.name || 'Admin'} (Override)`, fixtureId, req.orgId]
    );

    if (req.io) {
      req.io.to(`tenant-${req.orgId}`).emit('score-updated', {
        fixtureId,
        score_a: scoreA,
        score_b: scoreB,
        winner_id: winnerId,
        status
      });
      req.io.to(`tenant-${req.orgId}`).emit('fixture-updated', result.rows[0]);
    }

    // Invalidate standings cache on match completion
    try {
      if (req.redisClient?.keys) {
        const cacheKeys = await req.redisClient.keys(`leaderboard:${req.orgId}:*`);
        if (cacheKeys.length > 0) {
          await req.redisClient.del(cacheKeys);
          console.log(`[Cache Invalidation] Cleared ${cacheKeys.length} keys for tenant ${req.orgId}`);
        }
      }
    } catch (err) {
      console.error('Redis cache invalidation error:', err);
    }

    res.json({ success: true, fixture: result.rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ==========================================
// 4. SPECTATOR FANZONE FEED MANAGEMENT
// ==========================================

// GET /api/media/feed
router.get('/feed', authMiddleware, requireMediaOrAdmin, async (req, res) => {
  try {
    const result = await query(
      `SELECT p.*, s.name as sport_name,
              f.round, f.score_a, f.score_b,
              ta.name as team_a_name, tb.name as team_b_name,
              u.name as posted_by_name, u.email as posted_by_email, u.role as posted_by_role
       FROM spectator_feed_posts p
       LEFT JOIN sports s ON p.sport_id = s.id
       LEFT JOIN fixtures f ON p.fixture_id = f.id
       LEFT JOIN teams ta ON f.team_a_id = ta.id
       LEFT JOIN teams tb ON f.team_b_id = tb.id
       LEFT JOIN users u ON p.created_by_user_id = u.id
       WHERE p.organization_id = $1
       ORDER BY p.created_at DESC`,
      [req.orgId]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/media/feed
router.post('/feed', authMiddleware, requireMediaOrAdmin, async (req, res) => {
  try {
    const {
      caption,
      media_type = 'image',
      media_url,
      media_urls,
      thumbnail_url,
      duration_seconds = 0,
      is_story_highlight = false,
      story_title,
      fixture_id,
      sport_id,
      author_name
    } = req.body;

    let urls = Array.isArray(media_urls) ? media_urls.filter(Boolean) : [];
    let primaryUrl = media_url;
    if (!primaryUrl && urls.length > 0) {
      primaryUrl = urls[0];
    }
    if (urls.length === 0 && primaryUrl) {
      urls = [primaryUrl];
    }

    if (!primaryUrl) {
      return res.status(400).json({ error: 'Media URL is required' });
    }

    const postAuthor = author_name?.trim() || req.user?.name || req.user?.email || 'Official Media Desk';
    const createdByUserId = req.user?.id || null;
    const createdByEmail = req.user?.email || null;

    const result = await query(
      `INSERT INTO spectator_feed_posts
       (organization_id, fixture_id, sport_id, author_name, caption, media_type, media_url, media_urls, thumbnail_url, duration_seconds, is_story_highlight, story_title, created_by_user_id, created_by_email)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       RETURNING *`,
      [
        req.orgId,
        fixture_id || null,
        sport_id || null,
        postAuthor,
        caption?.trim() || '',
        media_type,
        primaryUrl,
        JSON.stringify(urls),
        thumbnail_url || null,
        parseInt(duration_seconds, 10) || 0,
        Boolean(is_story_highlight),
        story_title?.trim() || null,
        createdByUserId,
        createdByEmail
      ]
    );

    const post = {
      ...result.rows[0],
      posted_by_name: req.user?.name || postAuthor,
      posted_by_email: createdByEmail,
      posted_by_role: req.user?.role || 'media_manager'
    };

    if (req.io) {
      req.io.to(`tenant-${req.orgId}`).emit('spectator-feed-updated', { action: 'create', post });
    }

    res.status(201).json(post);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/media/feed/:id
router.delete('/feed/:id', authMiddleware, requireMediaOrAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    const checkRes = await query(
      'SELECT id, created_by_user_id FROM spectator_feed_posts WHERE id = $1 AND organization_id = $2',
      [id, req.orgId]
    );

    if (checkRes.rows.length === 0) {
      return res.status(404).json({ error: 'Post not found' });
    }

    const post = checkRes.rows[0];
    if (req.user.role === 'media_manager' && Number(post.created_by_user_id) !== Number(req.user.id)) {
      return res.status(403).json({ error: 'Forbidden: You can only delete content that you posted' });
    }

    await query(
      'DELETE FROM spectator_feed_posts WHERE id = $1 AND organization_id = $2',
      [id, req.orgId]
    );

    if (req.io) {
      req.io.to(`tenant-${req.orgId}`).emit('spectator-feed-updated', { action: 'delete', id: parseInt(id, 10) });
    }

    res.json({ success: true, deletedId: id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
