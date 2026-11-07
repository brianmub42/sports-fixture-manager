import jwt from 'jsonwebtoken';
import { query } from '../db.js';

const JWT_SECRET = process.env.JWT_SECRET || 'kalife-2026-secret-key-change-in-production';

export async function tenantMiddleware(req, res, next) {
  try {
    const path = req.path;
    const rawHeader = req.headers['x-organization-slug'];
    const slugHeader = rawHeader ? String(rawHeader).trim() : '';
    req.hasExplicitOrgSlug = Boolean(slugHeader);

    // If no explicit workspace header was sent, try resolving from Bearer JWT before falling back to demo
    let tokenOrgSlug = '';
    if (!slugHeader && req.headers.authorization?.startsWith('Bearer ')) {
      try {
        const token = req.headers.authorization.split(' ')[1];
        const decoded = jwt.verify(token, JWT_SECRET);
        if (decoded?.organization_slug) {
          tokenOrgSlug = String(decoded.organization_slug).trim();
        }
      } catch {
        // Ignore invalid/expired token here; authMiddleware handles 401 when route is protected
      }
    }

    if (path.startsWith('/api/organizations') || path === '/api/health') {
      const orgLookupSlug = slugHeader || tokenOrgSlug;
      if (orgLookupSlug) {
        try {
          const orgRes = await query(
            `SELECT id, name, slug, event_title, creator_email, subscription_status, term_expires_at, credit_balance,
                    max_teams, max_sports, storage_quota_mb, custom_domain, is_featured, maintenance_mode,
                    billing_school_name, billing_address, billing_contact_person, billing_contact_number, created_at
             FROM organizations WHERE slug = $1`,
            [orgLookupSlug]
          );
          if (orgRes.rows.length > 0) {
            req.orgId = orgRes.rows[0].id;
            req.orgSlug = orgRes.rows[0].slug;
            req.orgInfo = orgRes.rows[0];
          }
        } catch { }
      }
      return next();
    }

    const slug = slugHeader || tokenOrgSlug || 'demo-tournament';

    const orgRes = await query(
      `SELECT id, name, slug, event_title, creator_email, subscription_status, term_expires_at, credit_balance,
              max_teams, max_sports, storage_quota_mb, custom_domain, is_featured, maintenance_mode,
              billing_school_name, billing_address, billing_contact_person, billing_contact_number, created_at
       FROM organizations WHERE slug = $1`,
      [slug]
    );
    if (orgRes.rows.length === 0) {
      return res.status(404).json({ error: `Organization not found: ${slug}` });
    }

    req.orgId = orgRes.rows[0].id;
    req.orgSlug = slug;
    req.orgInfo = orgRes.rows[0];
    next();
  } catch (err) {
    console.error('Tenant middleware error:', err);
    res.status(500).json({ error: 'Internal tenant resolution error' });
  }
}
