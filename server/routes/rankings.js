import { Router } from 'express';
import { query } from '../db.js';
import { authMiddleware, requireAdmin } from '../middleware/auth.js';
import { syncPlatformRankings } from '../lib/rankings-engine.js';

const router = Router();

// ALL routes in /api/rankings are STRICTLY AUTHENTICATED (never public to the open internet)
router.use(authMiddleware);

function requireDirectorOrSelector(req, res, next) {
  const allowed = ['superadmin', 'admin', 'selector'];
  if (!req.user || !allowed.includes(req.user.role)) {
    return res.status(403).json({
      error: 'National & Provincial Discipline Rankings are restricted to signed-in Sports Directors, Verified Selectors, and Superadmins for child safeguarding.'
    });
  }
  next();
}

router.use(requireDirectorOrSelector);

// GET /api/rankings/filters
// Returns available filter options + current school's child-protection privacy setting
router.get('/filters', async (req, res) => {
  try {
    const [filtersRes, provincesRes, orgRes] = await Promise.all([
      query(`
        SELECT DISTINCT pr.discipline, pr.canonical_event, pr.age_group, pr.gender, pr.season_year
        FROM platform_rankings pr
        JOIN organizations o ON pr.organization_id = o.id
        WHERE pr.moderation_status = 'approved'
          AND COALESCE(o.is_demo, FALSE) = FALSE
          AND COALESCE(o.rankings_privacy_mode, 'school_only') != 'private'
      `),
      query(`
        SELECT DISTINCT province_region FROM organizations
        WHERE province_region IS NOT NULL AND TRIM(province_region) != ''
        ORDER BY province_region ASC
      `),
      req.orgId
        ? query('SELECT id, name, rankings_privacy_mode, province_region FROM organizations WHERE id = $1', [req.orgId])
        : Promise.resolve({ rows: [] })
    ]);

    const rows = filtersRes.rows;
    res.json({
      disciplines: Array.from(new Set(rows.map((r) => r.discipline))).sort(),
      events: Array.from(new Set(rows.map((r) => r.canonical_event))).sort(),
      age_groups: Array.from(new Set(rows.map((r) => r.age_group))).sort(),
      genders: Array.from(new Set(rows.map((r) => r.gender))).sort(),
      years: Array.from(new Set(rows.map((r) => r.season_year))).sort((a, b) => b - a),
      provinces: provincesRes.rows.map((r) => r.province_region),
      my_school: orgRes.rows[0] || null
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/rankings
// Authenticated cross-school top performances per discipline/event with STRICT server-side child-name masking
router.get('/', async (req, res) => {
  try {
    const { discipline, event, age_group, gender, province, year, limit = 50 } = req.query;
    const params = [];
    let sql = `
      SELECT pr.id, pr.organization_id, pr.discipline, pr.canonical_event, pr.age_group, pr.gender,
             pr.record_type, pr.display_value, pr.numeric_value, pr.athlete_name,
             pr.is_athlete_protected, pr.force_school_only, pr.achieved_at, pr.season_year,
             pr.verified_by, pr.verified_at,
             o.name AS school_name, o.slug AS school_slug, o.province_region,
             COALESCE(o.rankings_privacy_mode, 'school_only') AS rankings_privacy_mode,
             o.billing_contact_person, o.billing_contact_number, o.creator_email,
             (SELECT sc.name FROM school_contacts sc WHERE sc.organization_id = o.id ORDER BY sc.is_primary DESC, sc.id ASC LIMIT 1) AS director_name,
             (SELECT sc.email FROM school_contacts sc WHERE sc.organization_id = o.id ORDER BY sc.is_primary DESC, sc.id ASC LIMIT 1) AS director_email,
             (SELECT sc.phone FROM school_contacts sc WHERE sc.organization_id = o.id ORDER BY sc.is_primary DESC, sc.id ASC LIMIT 1) AS director_phone
      FROM platform_rankings pr
      JOIN organizations o ON pr.organization_id = o.id
      WHERE pr.moderation_status = 'approved'
        AND COALESCE(o.is_demo, FALSE) = FALSE
        AND COALESCE(o.subscription_status, '') != 'deactivated'
        AND COALESCE(o.rankings_privacy_mode, 'school_only') != 'private'
    `;

    if (discipline && discipline !== 'all') {
      params.push(discipline);
      sql += ` AND LOWER(pr.discipline) = LOWER($${params.length})`;
    }
    if (event && event !== 'all') {
      params.push(event);
      sql += ` AND LOWER(pr.canonical_event) = LOWER($${params.length})`;
    }
    if (age_group && age_group !== 'all') {
      params.push(age_group);
      sql += ` AND LOWER(pr.age_group) = LOWER($${params.length})`;
    }
    if (gender && gender !== 'all') {
      params.push(gender);
      sql += ` AND LOWER(pr.gender) = LOWER($${params.length})`;
    }
    if (province && province !== 'all') {
      params.push(province);
      sql += ` AND LOWER(COALESCE(o.province_region, '')) = LOWER($${params.length})`;
    }
    if (year && year !== 'all') {
      params.push(Number(year));
      sql += ` AND pr.season_year = $${params.length}`;
    }

    // Order fastest first for time, highest first for distance/points
    sql += `
      ORDER BY
        pr.discipline ASC,
        pr.canonical_event ASC,
        CASE WHEN pr.record_type = 'time' THEN pr.numeric_value ELSE -pr.numeric_value END ASC,
        pr.achieved_at ASC
      LIMIT $${params.length + 1}
    `;
    params.push(Math.min(200, Math.max(1, parseInt(limit, 10) || 50)));

    const result = await query(sql, params);
    const viewerOrgId = req.user.organization_id || req.orgId;
    const isSuperadmin = req.user.role === 'superadmin';

    // SERVER-SIDE CHILD PROTECTION MASKING:
    // Never transmit a minor's name to other schools/selectors unless the school explicitly opted into 'directors_named'
    // AND the child is not individually protected AND Superadmin did not force school-only.
    const safeRows = result.rows.map((r) => {
      const isOwnSchool = Number(r.organization_id) === Number(viewerOrgId);
      const canSeeName =
        isSuperadmin ||
        isOwnSchool ||
        (r.rankings_privacy_mode === 'directors_named' && !r.is_athlete_protected && !r.force_school_only);

      return {
        id: r.id,
        organization_id: r.organization_id,
        is_own_school: isOwnSchool,
        discipline: r.discipline,
        canonical_event: r.canonical_event,
        age_group: r.age_group,
        gender: r.gender,
        record_type: r.record_type,
        display_value: r.display_value,
        numeric_value: Number(r.numeric_value),
        athlete_display: canSeeName && r.athlete_name ? r.athlete_name : null,
        is_name_masked: !canSeeName,
        is_athlete_protected: Boolean(r.is_athlete_protected),
        school_name: r.school_name,
        province_region: r.province_region || 'Unassigned',
        achieved_at: r.achieved_at,
        season_year: r.season_year,
        is_verified: Boolean(r.verified_by),
        school_authority: {
          name: r.director_name || r.billing_contact_person || 'Sports Director',
          email: r.director_email || r.creator_email || null,
          phone: r.director_phone || r.billing_contact_number || null
        }
      };
    });

    res.json(safeRows);
  } catch (err) {
    console.error('Error fetching platform rankings:', err);
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/rankings/privacy (School Sports Director updates their school's safeguarding mode)
router.patch('/privacy', requireAdmin, async (req, res) => {
  try {
    const { rankings_privacy_mode } = req.body;
    const allowed = ['private', 'school_only', 'directors_named'];
    if (!allowed.includes(rankings_privacy_mode)) {
      return res.status(400).json({ error: 'Invalid privacy mode. Choose private, school_only, or directors_named.' });
    }
    await query(
      'UPDATE organizations SET rankings_privacy_mode = $1 WHERE id = $2',
      [rankings_privacy_mode, req.orgId]
    );
    res.json({ rankings_privacy_mode, message: `School safeguarding mode updated to "${rankings_privacy_mode}".` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PATCH /api/rankings/:id/protect (1-Click Individual Child Protection / Hide Name Takedown)
router.patch('/:id/protect', requireAdmin, async (req, res) => {
  try {
    const isProtected = req.body.is_athlete_protected !== undefined ? Boolean(req.body.is_athlete_protected) : true;
    const whereClause = req.user.role === 'superadmin'
      ? 'WHERE id = $2'
      : 'WHERE id = $2 AND organization_id = $3';
    const params = req.user.role === 'superadmin'
      ? [isProtected, req.params.id]
      : [isProtected, req.params.id, req.orgId];

    const updated = await query(
      `UPDATE platform_rankings SET is_athlete_protected = $1 ${whereClause} RETURNING id, is_athlete_protected`,
      params
    );
    if (updated.rows.length === 0) {
      return res.status(404).json({ error: 'Ranking entry not found' });
    }
    res.json(updated.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/rankings/sync (Sync current school's results into platform rankings)
router.post('/sync', requireAdmin, async (req, res) => {
  try {
    const targetOrg = req.user.role === 'superadmin' && req.body.all === true ? null : req.orgId;
    const summary = await syncPlatformRankings(targetOrg);
    res.json({
      message: `Synced ${summary.synced} performance(s) (${summary.flagged} flagged for review).`,
      ...summary
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
