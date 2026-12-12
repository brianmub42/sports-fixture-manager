import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { query } from '../db.js';
import { authMiddleware, requireAdmin } from '../middleware/auth.js';
import { hashToken, generateOTP, generateToken, sendPasswordResetEmail } from '../utils/email.js';
import { evaluateOrgPaidAccess, getPlatformPricing, signPopUploadToken } from '../lib/pricing-helper.js';

const router = Router();
const JWT_SECRET = process.env.JWT_SECRET || 'kalife-2026-secret-key-change-in-production';


// POST /api/auth/register
router.post('/register', async (req, res) => {
  try {
    let { email, password, name, role } = req.body;
    if (!email || !password || !name) {
      return res.status(400).json({ error: 'All fields (email, password, name) are required' });
    }
    email = email.trim().toLowerCase();

    // Check if user already exists globally
    const checkUser = await query('SELECT id, name FROM users WHERE email = $1', [email]);
    if (checkUser.rows.length > 0) {
      return res.status(400).json({ 
        error: 'You already have an account with this email. Please sign in with your password to access or manage this tournament workspace.',
        code: 'USER_ALREADY_EXISTS'
      });
    }

    // Check if any users exist in the organization
    const orgUsersCount = await query('SELECT count(*)::int as count FROM users WHERE organization_id = $1', [req.orgId]);
    const isFirstUser = orgUsersCount.rows[0].count === 0;

    if (!isFirstUser) {
      return res.status(400).json({ error: 'Registration is closed for this workspace. Please contact your administrator to get an account.' });
    }

    const finalRole = 'admin';

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    const result = await query(
      'INSERT INTO users (organization_id, email, password_hash, name, role) VALUES ($1, $2, $3, $4, $5) RETURNING id, email, name, role',
      [req.orgId, email, passwordHash, name, finalRole]
    );

    const user = result.rows[0];

    // Explicitly link user to organization in organization_users
    await query(
      'INSERT INTO organization_users (organization_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT (organization_id, user_id) DO NOTHING',
      [req.orgId, user.id, finalRole]
    );

    // Generate JWT token
    const token = jwt.sign(
      { id: user.id, email: user.email, name: user.name, role: user.role, organization_id: req.orgId, organization_slug: req.orgSlug },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.status(201).json({
      user: {
        ...user,
        organization_id: req.orgId,
        organization_slug: req.orgSlug
      },
      organization: req.orgInfo
        ? { id: req.orgInfo.id, name: req.orgInfo.name, slug: req.orgInfo.slug, event_title: req.orgInfo.event_title }
        : { id: req.orgId, slug: req.orgSlug },
      token
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Helper: Resolve all accessible active workspaces for a user
async function getAccessibleWorkspacesForUser(user) {
  if (user.role === 'superadmin') {
    const allRes = await query(`
      SELECT o.id, o.name, o.slug, o.event_title, o.created_at, 'superadmin' as role
      FROM organizations o
      WHERE (o.subscription_status IS NULL OR o.subscription_status != 'deactivated')
      ORDER BY o.id DESC
    `);
    return allRes.rows;
  }

  const emailLower = (user.email || '').trim().toLowerCase();
  const res = await query(`
    SELECT DISTINCT o.id, o.name, o.slug, o.event_title, o.created_at,
      COALESCE(
        ou.role,
        CASE
          WHEN LOWER(TRIM(o.creator_email)) = $1 THEN 'admin'
          WHEN o.id = $3 THEN $4
          ELSE 'viewer'
        END
      ) as role
    FROM organizations o
    LEFT JOIN organization_users ou ON ou.organization_id = o.id AND ou.user_id = $2
    WHERE (LOWER(TRIM(o.creator_email)) = $1 OR ou.user_id = $2 OR o.id = $3)
      AND (o.subscription_status IS NULL OR o.subscription_status != 'deactivated')
    ORDER BY o.id DESC
  `, [emailLower, user.id, user.organization_id || 0, user.role || 'viewer']);
  return res.rows;
}

// Helper: Pick the user's own workspace, avoiding demo-tournament whenever a real workspace exists
function pickPrimaryWorkspace(accessibleOrgs, user, req) {
  const realOrgs = accessibleOrgs.filter(o => o.slug !== 'demo-tournament');
  const demoOrg = accessibleOrgs.find(o => o.slug === 'demo-tournament') || null;

  let targetOrg = null;

  // 1. Honor an explicitly requested non-demo workspace ONLY if the user actually has access to it
  if (req?.hasExplicitOrgSlug && req.orgId && req.orgSlug !== 'demo-tournament') {
    targetOrg = realOrgs.find(o => o.id === req.orgId) || null;
  }

  // 2. Otherwise always open the user's own real workspace (never demo-tournament)
  if (!targetOrg && realOrgs.length > 0) {
    if (user.organization_id) {
      targetOrg = realOrgs.find(o => o.id === user.organization_id) || null;
    }
    if (!targetOrg) {
      targetOrg = realOrgs.find(o => o.role === 'admin') || realOrgs[0];
    }
  }

  // 3. Only fall back to demo-tournament if the user literally belongs ONLY to demo-tournament
  if (!targetOrg && realOrgs.length === 0 && demoOrg) {
    targetOrg = demoOrg;
  }

  return targetOrg;
}

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const rawIdentifier = String(req.body.email || req.body.username || '').trim();
    const { password } = req.body;
    if (!rawIdentifier || !password) {
      return res.status(400).json({ error: 'Username/email and password are required' });
    }
    const identifierLower = rawIdentifier.toLowerCase();

    // Look up user globally by email OR username (name), prioritizing exact email match
    const userRes = await query(
      `SELECT * FROM users
       WHERE LOWER(TRIM(email)) = $1 OR LOWER(TRIM(name)) = $1
       ORDER BY CASE WHEN LOWER(TRIM(email)) = $1 THEN 0 ELSE 1 END, id ASC`,
      [identifierLower]
    );

    if (userRes.rows.length === 0) {
      return res.status(401).json({ error: 'Invalid username/email or password' });
    }

    let user = null;
    for (const candidate of userRes.rows) {
      const isMatch = await bcrypt.compare(password, candidate.password_hash);
      if (isMatch) {
        user = candidate;
        break;
      }
    }

    if (!user) {
      return res.status(401).json({ error: 'Invalid username/email or password' });
    }

    if (user.is_locked) {
      return res.status(403).json({ error: 'This account has been locked by an administrator.' });
    }

    // Look up all accessible organizations for this user account
    const accessibleOrgs = await getAccessibleWorkspacesForUser(user);
    const targetOrg = pickPrimaryWorkspace(accessibleOrgs, user, req);

    if (!targetOrg && user.role !== 'superadmin') {
      return res.status(403).json({
        error: 'No active tournament workspace is linked to this account. Please register your school or contact your administrator.'
      });
    }

    // HARD PAID-ONLY LOGIN GATE (exempts superadmin & the 1 permanent Demo Sandbox)
    if (user.role !== 'superadmin' && targetOrg) {
      const access = await evaluateOrgPaidAccess(targetOrg.id);
      if (!access.allowed) {
        const pricing = await getPlatformPricing();
        const popUploadToken = signPopUploadToken(targetOrg.id, user.email);
        const statusMessages = {
          pending_payment: `Payment is required to activate "${targetOrg.name}". Pay ${pricing.currency_symbol}${pricing.term_price_usd}/term or ${pricing.currency_symbol}${pricing.annual_price_usd}/year and upload your Proof of Payment below.`,
          pending_verification: `We have received your Proof of Payment for "${targetOrg.name}" and it is awaiting confirmation. You can log in as soon as it is approved.`,
          suspended: `Your subscription for "${targetOrg.name}" has expired. Please renew (${pricing.currency_symbol}${pricing.term_price_usd}/term or ${pricing.currency_symbol}${pricing.annual_price_usd}/year) and upload your Proof of Payment to restore access.`,
          deactivated: `This school workspace ("${targetOrg.name}") has been deactivated. Please contact ${pricing.support_email}.`
        };

        return res.status(402).json({
          error: statusMessages[access.status] || statusMessages.pending_payment,
          code: 'PAYMENT_REQUIRED',
          subscription_status: access.status,
          school: {
            id: targetOrg.id,
            name: targetOrg.name,
            slug: targetOrg.slug,
            billing_cycle: access.org?.billing_cycle || 'term',
            payment_reference: access.org?.payment_reference || `FG-${String(targetOrg.id).padStart(4, '0')}`,
            pop_uploaded_at: access.org?.pop_uploaded_at || null
          },
          pricing,
          pop_upload_token: popUploadToken
        });
      }
    }

    let effectiveRole = user.role;
    if (user.role === 'superadmin') {
      effectiveRole = 'superadmin';
    } else if (targetOrg?.role) {
      effectiveRole = targetOrg.role;
    }

    const orgId = targetOrg ? targetOrg.id : (user.organization_id || null);
    const orgSlug = targetOrg ? targetOrg.slug : null;

    // Best-effort: record login timestamp & heal primary organization_id if unset or pointing to demo-tournament
    try {
      if (targetOrg && targetOrg.slug !== 'demo-tournament') {
        const currentPrimaryIsDemo = accessibleOrgs.some(
          o => o.id === user.organization_id && o.slug === 'demo-tournament'
        );
        if (!user.organization_id || currentPrimaryIsDemo) {
          await query('UPDATE users SET organization_id = $1, last_login_at = NOW() WHERE id = $2', [targetOrg.id, user.id]);
        } else {
          await query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);
        }
      } else {
        await query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [user.id]);
      }
    } catch {}

    const token = jwt.sign(
      { id: user.id, email: user.email, name: user.name, role: effectiveRole, organization_id: orgId, organization_slug: orgSlug },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: effectiveRole,
        organization_id: orgId,
        organization_slug: orgSlug
      },
      organization: targetOrg || null,
      tournaments: accessibleOrgs,
      token
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/switch-tournament (Protected: Switch active tournament without full re-login)
router.post('/switch-tournament', authMiddleware, async (req, res) => {
  try {
    const { slug } = req.body;
    if (!slug) {
      return res.status(400).json({ error: 'Organization slug is required' });
    }

    const orgRes = await query(
      'SELECT id, name, slug, event_title, creator_email FROM organizations WHERE slug = $1',
      [slug]
    );
    if (orgRes.rows.length === 0) {
      return res.status(404).json({ error: 'Tournament workspace not found' });
    }
    const targetOrg = orgRes.rows[0];

    // Enforce paid-only gate when switching into another workspace (superadmin & demo exempt)
    if (req.user.role !== 'superadmin') {
      const access = await evaluateOrgPaidAccess(targetOrg.id);
      if (!access.allowed) {
        return res.status(402).json({
          error: `Cannot switch to "${targetOrg.name}" because its subscription is not active (${access.status}).`,
          code: 'PAYMENT_REQUIRED',
          subscription_status: access.status
        });
      }
    }

    // Check user permission for target workspace
    let userRole = 'viewer';
    if (req.user.role === 'superadmin') {
      userRole = 'superadmin';
    } else if (targetOrg.creator_email && targetOrg.creator_email.trim().toLowerCase() === req.user.email.trim().toLowerCase()) {
      userRole = 'admin';
    } else {
      const membership = await query(
        'SELECT role FROM organization_users WHERE organization_id = $1 AND user_id = $2',
        [targetOrg.id, req.user.id]
      );
      if (membership.rows.length === 0 && req.user.organization_id !== targetOrg.id) {
        return res.status(403).json({ error: 'You do not have permission to access this tournament workspace' });
      }
      userRole = membership.rows[0]?.role || req.user.role || 'viewer';
    }

    const token = jwt.sign(
      {
        id: req.user.id,
        email: req.user.email,
        role: userRole,
        organization_id: targetOrg.id,
        organization_slug: targetOrg.slug
      },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      token,
      organization: targetOrg,
      user: {
        id: req.user.id,
        email: req.user.email,
        name: req.user.name,
        role: userRole,
        organization_id: targetOrg.id,
        organization_slug: targetOrg.slug
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/auth/me
router.get('/me', authMiddleware, async (req, res) => {
  try {
    const userRes = await query(
      'SELECT id, email, name, role, organization_id, is_locked FROM users WHERE id = $1',
      [req.user.id]
    );
    if (userRes.rows.length === 0) {
      return res.status(401).json({ error: 'User account not found' });
    }
    const dbUser = userRes.rows[0];
    if (dbUser.is_locked) {
      return res.status(403).json({ error: 'This account has been locked by an administrator.' });
    }

    const accessibleOrgs = await getAccessibleWorkspacesForUser(dbUser);
    let targetOrg = null;

    if (req.hasExplicitOrgSlug && req.orgSlug && req.orgSlug !== 'demo-tournament') {
      targetOrg = accessibleOrgs.find(o => o.id === req.orgId) || null;
    }
    if (!targetOrg && req.user.organization_slug && req.user.organization_slug !== 'demo-tournament') {
      targetOrg = accessibleOrgs.find(o => o.slug === req.user.organization_slug) || null;
    }
    if (!targetOrg) {
      targetOrg = pickPrimaryWorkspace(accessibleOrgs, dbUser, req);
    }

    const effectiveRole = dbUser.role === 'superadmin'
      ? 'superadmin'
      : (targetOrg?.role || dbUser.role || 'viewer');
    const orgId = targetOrg ? targetOrg.id : (dbUser.organization_id || null);
    const orgSlug = targetOrg ? targetOrg.slug : null;

    const userPayload = {
      id: dbUser.id,
      email: dbUser.email,
      name: dbUser.name,
      role: effectiveRole,
      organization_id: orgId,
      organization_slug: orgSlug
    };

    // If token workspace was missing or pointing to demo-tournament while user owns a real workspace, issue refreshed token
    let refreshedToken = null;
    if (orgSlug && (req.user.organization_slug !== orgSlug || req.user.organization_id !== orgId)) {
      refreshedToken = jwt.sign(userPayload, JWT_SECRET, { expiresIn: '7d' });
    }

    res.json({
      user: userPayload,
      organization: targetOrg || null,
      ...(refreshedToken ? { token: refreshedToken } : {})
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/auth/users (Protected: Admin)
router.get('/users', authMiddleware, requireAdmin, async (req, res) => {
  try {
    const result = await query(
      'SELECT id, email, name, role, created_at FROM users WHERE organization_id = $1 ORDER BY created_at DESC',
      [req.orgId]
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/users (Protected: Admin) - Create new users with specific roles
router.post('/users', authMiddleware, requireAdmin, async (req, res) => {
  try {
    let { email, password, name, role } = req.body;
    if (!email || !password || !name) {
      return res.status(400).json({ error: 'All fields (email, password, name) are required' });
    }
    email = email.trim().toLowerCase();

    const checkUser = await query('SELECT id FROM users WHERE email = $1', [email]);
    if (checkUser.rows.length > 0) {
      return res.status(400).json({ error: 'User with this email is already registered' });
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);
    const finalRole = role || 'viewer';

    const result = await query(
      'INSERT INTO users (organization_id, email, password_hash, name, role) VALUES ($1, $2, $3, $4, $5) RETURNING id, email, name, role, created_at',
      [req.orgId, email, passwordHash, name.trim(), finalRole]
    );

    const createdUser = result.rows[0];
    await query(
      `INSERT INTO organization_users (organization_id, user_id, role)
       VALUES ($1, $2, $3)
       ON CONFLICT (organization_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
      [req.orgId, createdUser.id, finalRole]
    );

    res.status(201).json(createdUser);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/auth/users/:id (Protected: Admin) - Update user details
router.put('/users/:id', authMiddleware, requireAdmin, async (req, res) => {
  try {
    let { email, password, name, role } = req.body;
    const userId = req.params.id;
    if (email) email = email.trim().toLowerCase();

    // Check if user exists in the organization
    const userCheck = await query('SELECT id FROM users WHERE id = $1 AND organization_id = $2', [userId, req.orgId]);
    if (userCheck.rows.length === 0) {
      return res.status(404).json({ error: 'User not found in this organization' });
    }

    // If email changed, check for duplicate email
    if (email) {
      const emailCheck = await query('SELECT id FROM users WHERE email = $1 AND id <> $2', [email, userId]);
      if (emailCheck.rows.length > 0) {
        return res.status(400).json({ error: 'User with this email is already registered' });
      }
    }

    let updateQuery = 'UPDATE users SET name = $1, email = $2, role = $3';
    let params = [name, email, role, req.orgId, userId];

    if (password && password.trim() !== '') {
      const salt = await bcrypt.genSalt(10);
      const passwordHash = await bcrypt.hash(password, salt);
      updateQuery += ', password_hash = $6 WHERE id = $5 AND organization_id = $4 RETURNING id, email, name, role, created_at';
      params.push(passwordHash);
    } else {
      updateQuery += ' WHERE id = $5 AND organization_id = $4 RETURNING id, email, name, role, created_at';
    }

    const result = await query(updateQuery, params);
    if (role) {
      await query(
        `INSERT INTO organization_users (organization_id, user_id, role)
         VALUES ($1, $2, $3)
         ON CONFLICT (organization_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
        [req.orgId, userId, role]
      );
    }
    res.json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/auth/users/:id (Protected: Admin) - Delete a user
router.delete('/users/:id', authMiddleware, requireAdmin, async (req, res) => {
  try {
    const userId = req.params.id;

    // Prevent self-deletion
    if (parseInt(userId) === req.user.id) {
      return res.status(400).json({ error: 'You cannot delete your own user account.' });
    }

    const result = await query(
      'DELETE FROM users WHERE id = $1 AND organization_id = $2 RETURNING id',
      [userId, req.orgId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found in this organization' });
    }

    res.json({ success: true, message: 'User deleted successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/forgot-password - Request password reset link and OTP
router.post('/forgot-password', async (req, res) => {
  try {
    let { email, clientUrl } = req.body;
    if (!email) {
      return res.status(400).json({ error: 'Email is required' });
    }
    email = email.trim().toLowerCase();

    // Look up user by email
    const userRes = await query('SELECT id, email, name FROM users WHERE email = $1', [email]);
    const user = userRes.rows[0];

    if (user) {
      const resetToken = generateToken();
      const otp = generateOTP();
      const tokenHash = hashToken(resetToken);
      const otpHash = hashToken(otp);

      // Clean up previous tokens for this user
      await query('DELETE FROM password_resets WHERE user_id = $1', [user.id]);

      // Insert new token and OTP valid for 15 minutes
      await query(
        "INSERT INTO password_resets (user_id, token_hash, otp_hash, expires_at) VALUES ($1, $2, $3, NOW() + INTERVAL '15 minutes')",
        [user.id, tokenHash, otpHash]
      );

      // Send email (async)
      await sendPasswordResetEmail({
        toEmail: user.email,
        name: user.name,
        resetToken,
        otp,
        clientUrl
      });
    }

    // Always respond with success message to prevent email enumeration
    res.json({
      success: true,
      message: 'If an account exists with this email, password reset instructions have been sent.'
    });
  } catch (err) {
    console.error('Forgot password error:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/verify-reset-code - Validate OTP or token
router.post('/verify-reset-code', async (req, res) => {
  try {
    let { email, otp, token } = req.body;

    if (token) {
      const tokenHash = hashToken(token);
      const check = await query(
        'SELECT id, user_id FROM password_resets WHERE token_hash = $1 AND expires_at > NOW()',
        [tokenHash]
      );
      if (check.rows.length === 0) {
        return res.status(400).json({ error: 'Invalid or expired reset link. Please request a new one.' });
      }
      return res.json({ valid: true });
    }

    if (email && otp) {
      email = email.trim().toLowerCase();
      const otpHash = hashToken(otp);
      const check = await query(
        'SELECT pr.id FROM password_resets pr JOIN users u ON pr.user_id = u.id WHERE u.email = $1 AND pr.otp_hash = $2 AND pr.expires_at > NOW()',
        [email, otpHash]
      );
      if (check.rows.length === 0) {
        return res.status(400).json({ error: 'Invalid or expired 6-digit code. Please check and try again.' });
      }
      return res.json({ valid: true });
    }

    return res.status(400).json({ error: 'Either token or email + OTP is required' });
  } catch (err) {
    console.error('Verify reset code error:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/reset-password - Complete password reset
router.post('/reset-password', async (req, res) => {
  try {
    let { token, email, otp, newPassword } = req.body;

    if (!newPassword || newPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters long' });
    }

    let resetRecord = null;

    if (token) {
      const tokenHash = hashToken(token);
      const resQuery = await query(
        'SELECT pr.*, u.id as user_id, u.email FROM password_resets pr JOIN users u ON pr.user_id = u.id WHERE pr.token_hash = $1 AND pr.expires_at > NOW()',
        [tokenHash]
      );
      resetRecord = resQuery.rows[0];
    } else if (email && otp) {
      email = email.trim().toLowerCase();
      const otpHash = hashToken(otp);
      const resQuery = await query(
        'SELECT pr.*, u.id as user_id, u.email FROM password_resets pr JOIN users u ON pr.user_id = u.id WHERE u.email = $1 AND pr.otp_hash = $2 AND pr.expires_at > NOW()',
        [email, otpHash]
      );
      resetRecord = resQuery.rows[0];
    } else {
      return res.status(400).json({ error: 'A valid reset token or email + OTP is required' });
    }

    if (!resetRecord) {
      return res.status(400).json({ error: 'Invalid or expired reset link / verification code. Please request a new one.' });
    }

    // Hash the new password
    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(newPassword, salt);

    // Update user's password
    await query('UPDATE users SET password_hash = $1 WHERE id = $2', [passwordHash, resetRecord.user_id]);

    // Clean up all reset tokens for this user
    await query('DELETE FROM password_resets WHERE user_id = $1', [resetRecord.user_id]);

    res.json({
      success: true,
      message: 'Password reset successfully! You can now log in with your new password.'
    });
  } catch (err) {
    console.error('Reset password error:', err);
    res.status(500).json({ error: err.message });
  }
});

export default router;

