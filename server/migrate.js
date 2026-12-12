import { query, pool } from './db.js';

async function migrate() {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS players (
          id SERIAL PRIMARY KEY,
          team_id INT REFERENCES teams(id) ON DELETE CASCADE,
          name VARCHAR(100) NOT NULL,
          jersey_number VARCHAR(10),
          created_at TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS player_stats (
          id SERIAL PRIMARY KEY,
          fixture_id INT REFERENCES fixtures(id) ON DELETE CASCADE,
          player_id INT REFERENCES players(id) ON DELETE CASCADE,
          points_scored INT NOT NULL DEFAULT 1,
          created_at TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS fixture_lineups (
          id SERIAL PRIMARY KEY,
          fixture_id INT REFERENCES fixtures(id) ON DELETE CASCADE,
          team_id INT REFERENCES teams(id) ON DELETE CASCADE,
          player_id INT REFERENCES players(id) ON DELETE CASCADE,
          role VARCHAR(20) DEFAULT 'starter',
          created_at TIMESTAMP DEFAULT NOW(),
          UNIQUE(fixture_id, player_id)
      );

      CREATE TABLE IF NOT EXISTS password_resets (
          id SERIAL PRIMARY KEY,
          user_id INT REFERENCES users(id) ON DELETE CASCADE,
          token_hash VARCHAR(64) NOT NULL,
          otp_hash VARCHAR(64) NOT NULL,
          expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id);

      CREATE TABLE IF NOT EXISTS tv_adverts (
          id SERIAL PRIMARY KEY,
          organization_id INT REFERENCES organizations(id) ON DELETE CASCADE,
          title VARCHAR(150) NOT NULL,
          tagline VARCHAR(200),
          banner_url TEXT,
          logo_url TEXT,
          website_url TEXT,
          display_duration_seconds INT DEFAULT 10,
          display_type VARCHAR(30) DEFAULT 'both',
          is_active BOOLEAN DEFAULT TRUE,
          sort_order INT DEFAULT 0,
          created_at TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS tv_announcements (
          id SERIAL PRIMARY KEY,
          organization_id INT REFERENCES organizations(id) ON DELETE CASCADE,
          title VARCHAR(150),
          message TEXT NOT NULL,
          priority VARCHAR(20) DEFAULT 'normal',
          display_duration_seconds INT DEFAULT 15,
          is_active BOOLEAN DEFAULT TRUE,
          created_at TIMESTAMP DEFAULT NOW(),
          expires_at TIMESTAMP
      );

      CREATE INDEX IF NOT EXISTS idx_tv_adverts_org ON tv_adverts(organization_id);
      CREATE INDEX IF NOT EXISTS idx_tv_announcements_org ON tv_announcements(organization_id);

      CREATE TABLE IF NOT EXISTS push_subscriptions (
          id SERIAL PRIMARY KEY,
          organization_id INT REFERENCES organizations(id) ON DELETE CASCADE,
          device_id VARCHAR(100) NOT NULL,
          platform VARCHAR(20) NOT NULL,
          followed_type VARCHAR(20) NOT NULL DEFAULT 'team',
          followed_id INT NOT NULL,
          followed_name VARCHAR(100),
          subscription_json TEXT,
          expo_push_token VARCHAR(200),
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW(),
          UNIQUE(organization_id, device_id, platform)
      );

      CREATE INDEX IF NOT EXISTS idx_push_subs_org_team ON push_subscriptions(organization_id, followed_type, followed_id);
      CREATE INDEX IF NOT EXISTS idx_push_subs_device ON push_subscriptions(organization_id, device_id);

      ALTER TABLE athletics_results ADD COLUMN IF NOT EXISTS tied BOOLEAN DEFAULT FALSE;
      ALTER TABLE athletics_results ADD COLUMN IF NOT EXISTS status VARCHAR(10) DEFAULT 'OK';

      -- Organization columns
      ALTER TABLE organizations 
      ADD COLUMN IF NOT EXISTS pop_file_url VARCHAR(255),
      ADD COLUMN IF NOT EXISTS pop_uploaded_at TIMESTAMP,
      ADD COLUMN IF NOT EXISTS billing_school_name VARCHAR(150),
      ADD COLUMN IF NOT EXISTS billing_address TEXT,
      ADD COLUMN IF NOT EXISTS billing_contact_person VARCHAR(100),
      ADD COLUMN IF NOT EXISTS billing_contact_number VARCHAR(30);

      -- Fixtures columns
      ALTER TABLE fixtures 
      ADD COLUMN IF NOT EXISTS submitted_by VARCHAR(150),
      ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMP,
      ADD COLUMN IF NOT EXISTS last_request_id VARCHAR(100),
      ADD COLUMN IF NOT EXISTS score_details JSONB DEFAULT NULL;

      -- Sports columns
      ALTER TABLE sports 
      ADD COLUMN IF NOT EXISTS scoring_system VARCHAR(30) DEFAULT 'standard_points',
      ADD COLUMN IF NOT EXISTS scoring_rules JSONB DEFAULT '{}'::jsonb;

      -- Venues columns
      ALTER TABLE venues 
      ADD COLUMN IF NOT EXISTS supported_disciplines TEXT[] DEFAULT ARRAY[]::TEXT[];

      -- Athletics results columns
      ALTER TABLE athletics_results 
      ADD COLUMN IF NOT EXISTS athlete_name VARCHAR(255),
      ADD COLUMN IF NOT EXISTS notes TEXT;

      -- Billing reminders table
      CREATE TABLE IF NOT EXISTS billing_reminders_sent (
          organization_id INT REFERENCES organizations(id) ON DELETE CASCADE,
          reminder_type VARCHAR(10) NOT NULL,
          sent_at TIMESTAMP DEFAULT NOW(),
          PRIMARY KEY (organization_id, reminder_type)
      );

      -- Organization users table
      CREATE TABLE IF NOT EXISTS organization_users (
          id SERIAL PRIMARY KEY,
          organization_id INT REFERENCES organizations(id) ON DELETE CASCADE,
          user_id INT REFERENCES users(id) ON DELETE CASCADE,
          role VARCHAR(20) DEFAULT 'admin',
          created_at TIMESTAMP DEFAULT NOW(),
          UNIQUE(organization_id, user_id)
      );
      CREATE INDEX IF NOT EXISTS idx_org_users_user ON organization_users(user_id);
      CREATE INDEX IF NOT EXISTS idx_org_users_org ON organization_users(organization_id);

      -- Spectator FanZone & Media Feed posts
      CREATE TABLE IF NOT EXISTS spectator_feed_posts (
          id SERIAL PRIMARY KEY,
          organization_id INT REFERENCES organizations(id) ON DELETE CASCADE,
          fixture_id INT REFERENCES fixtures(id) ON DELETE SET NULL,
          sport_id INT REFERENCES sports(id) ON DELETE SET NULL,
          author_name VARCHAR(100) DEFAULT 'Official Media Desk',
          caption TEXT,
          media_type VARCHAR(20) NOT NULL DEFAULT 'image',
          media_url TEXT NOT NULL,
          thumbnail_url TEXT,
          duration_seconds INT DEFAULT 0,
          is_story_highlight BOOLEAN DEFAULT FALSE,
          story_title VARCHAR(50),
          reactions JSONB DEFAULT '{"fire": 0, "clap": 0, "cheer": 0, "trophy": 0}'::jsonb,
          shares_count INT DEFAULT 0,
          created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_feed_org_created ON spectator_feed_posts(organization_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_feed_org_story ON spectator_feed_posts(organization_id, is_story_highlight);

      -- =========================================================================
      -- PHASE 1: SUPERADMIN PLATFORM INFRASTRUCTURE
      -- =========================================================================

      -- 1. Global Platform Configuration Key-Value Store
      CREATE TABLE IF NOT EXISTS platform_settings (
          key VARCHAR(64) PRIMARY KEY,
          value TEXT NOT NULL,
          category VARCHAR(32) DEFAULT 'general',
          description TEXT,
          updated_at TIMESTAMP DEFAULT NOW(),
          updated_by INT REFERENCES users(id) ON DELETE SET NULL
      );

      -- 2. Superadmin Administrative Audit Trail
      CREATE TABLE IF NOT EXISTS superadmin_audit_logs (
          id SERIAL PRIMARY KEY,
          user_id INT REFERENCES users(id) ON DELETE SET NULL,
          action VARCHAR(100) NOT NULL,
          target_type VARCHAR(50) NOT NULL,
          target_id VARCHAR(50),
          details JSONB DEFAULT '{}'::jsonb,
          ip_address VARCHAR(45),
          created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON superadmin_audit_logs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON superadmin_audit_logs(action);

      -- 3. Enhance Organizations with Quotas and Feature Governance
      ALTER TABLE organizations 
      ADD COLUMN IF NOT EXISTS max_teams INT DEFAULT 20,
      ADD COLUMN IF NOT EXISTS max_sports INT DEFAULT 10,
      ADD COLUMN IF NOT EXISTS storage_quota_mb INT DEFAULT 500,
      ADD COLUMN IF NOT EXISTS custom_domain VARCHAR(100),
      ADD COLUMN IF NOT EXISTS is_featured BOOLEAN DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS maintenance_mode BOOLEAN DEFAULT FALSE;

      -- 4. Enhance Users with Account Security Controls
      ALTER TABLE users 
      ADD COLUMN IF NOT EXISTS is_locked BOOLEAN DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMP,
      ADD COLUMN IF NOT EXISTS token_version INT DEFAULT 1;

      -- 5. Seed Platform Default Configurations
      INSERT INTO platform_settings (key, value, category, description) VALUES
          ('default_trial_days', '14', 'billing', 'Default trial period duration in days for newly created workspaces'),
          ('default_license_days', '120', 'billing', 'Default duration in days granted upon proof of payment approval'),
          ('grace_period_days', '3', 'billing', 'Number of days a workspace stays in grace period before suspension'),
          ('platform_name', 'FixtureGrid', 'branding', 'Public name of the sports management platform'),
          ('support_email', 'support@fixturegrid.co.zw', 'branding', 'Official superadmin support contact email'),
          ('maintenance_mode', 'false', 'security', 'When true, non-superadmin users see an under-maintenance screen'),
          ('maintenance_message', 'Platform undergoing scheduled maintenance. Please check back shortly.', 'security', 'Notice displayed during maintenance mode'),
          ('allow_public_registration', 'true', 'security', 'Whether new organizers can create workspaces without prior invite'),
          ('term_price_usd', '150', 'billing', 'Fixed per-term subscription price per school'),
          ('annual_price_usd', '400', 'billing', 'Fixed annual subscription price per school'),
          ('term_duration_days', '120', 'billing', 'License duration in days for a per-term payment'),
          ('annual_duration_days', '365', 'billing', 'License duration in days for an annual payment'),
          ('currency_symbol', '$', 'billing', 'Currency symbol displayed on payment screens'),
          ('payment_instructions', 'Pay via Bank Transfer / EcoCash / InnBucks using your School Reference Code, then upload your Proof of Payment below for instant activation.', 'billing', 'Payment instructions shown to schools on the registration and login payment gate')
      ON CONFLICT (key) DO NOTHING;

      -- 6. Seasons, School Records, CRM, Paid-Only Activation, Payment Ledger, Broadcasts & Support
      ALTER TABLE organizations
      ADD COLUMN IF NOT EXISTS archive_mode BOOLEAN DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS is_demo BOOLEAN DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS billing_cycle VARCHAR(20) DEFAULT 'term',
      ADD COLUMN IF NOT EXISTS payment_reference VARCHAR(40),
      ADD COLUMN IF NOT EXISTS crm_stage VARCHAR(30) DEFAULT 'active_client',
      ADD COLUMN IF NOT EXISTS school_type VARCHAR(40) DEFAULT 'high_school',
      ADD COLUMN IF NOT EXISTS province_region VARCHAR(80);

      CREATE UNIQUE INDEX IF NOT EXISTS idx_single_demo_org
        ON organizations(is_demo) WHERE is_demo = TRUE;

      CREATE TABLE IF NOT EXISTS seasons (
          id SERIAL PRIMARY KEY,
          organization_id INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
          name VARCHAR(120) NOT NULL,
          year INT DEFAULT EXTRACT(YEAR FROM NOW())::int,
          term VARCHAR(40) DEFAULT 'Term 1',
          status VARCHAR(20) DEFAULT 'active',
          is_current BOOLEAN DEFAULT FALSE,
          start_date DATE,
          end_date DATE,
          archived_at TIMESTAMP,
          archived_by INT REFERENCES users(id) ON DELETE SET NULL,
          summary_snapshot JSONB DEFAULT '{}'::jsonb,
          notes TEXT,
          created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_seasons_org ON seasons(organization_id);

      ALTER TABLE fixtures
      ADD COLUMN IF NOT EXISTS season_id INT REFERENCES seasons(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT FALSE;

      ALTER TABLE athletics_events
      ADD COLUMN IF NOT EXISTS season_id INT REFERENCES seasons(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT FALSE;

      CREATE TABLE IF NOT EXISTS school_records (
          id SERIAL PRIMARY KEY,
          organization_id INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
          season_id INT REFERENCES seasons(id) ON DELETE SET NULL,
          sport_name VARCHAR(80) NOT NULL,
          event_name VARCHAR(120) NOT NULL,
          category VARCHAR(60) DEFAULT 'Open',
          record_type VARCHAR(30) DEFAULT 'time',
          record_value VARCHAR(60) NOT NULL,
          numeric_value NUMERIC(12, 3),
          holder_name VARCHAR(150) NOT NULL,
          team_name VARCHAR(100),
          team_code VARCHAR(20),
          achieved_at DATE DEFAULT CURRENT_DATE,
          season_name VARCHAR(120),
          is_active BOOLEAN DEFAULT TRUE,
          notes TEXT,
          created_at TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS school_contacts (
          id SERIAL PRIMARY KEY,
          organization_id INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
          name VARCHAR(120) NOT NULL,
          role VARCHAR(60) DEFAULT 'Sports Director',
          email VARCHAR(120),
          phone VARCHAR(40),
          is_primary BOOLEAN DEFAULT FALSE,
          notes TEXT,
          created_at TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS school_crm_notes (
          id SERIAL PRIMARY KEY,
          organization_id INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
          author_id INT REFERENCES users(id) ON DELETE SET NULL,
          author_name VARCHAR(100),
          category VARCHAR(30) DEFAULT 'general',
          content TEXT NOT NULL,
          follow_up_date DATE,
          is_pinned BOOLEAN DEFAULT FALSE,
          created_at TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS activation_codes (
          id SERIAL PRIMARY KEY,
          code VARCHAR(32) UNIQUE NOT NULL,
          billing_cycle VARCHAR(20) NOT NULL DEFAULT 'term',
          duration_days INT NOT NULL DEFAULT 120,
          amount_usd NUMERIC(10, 2) NOT NULL DEFAULT 150.00,
          school_hint VARCHAR(150),
          created_by INT REFERENCES users(id) ON DELETE SET NULL,
          redeemed_by_org_id INT REFERENCES organizations(id) ON DELETE SET NULL,
          redeemed_at TIMESTAMP,
          expires_at TIMESTAMP,
          is_revoked BOOLEAN DEFAULT FALSE,
          created_at TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS payment_ledger (
          id SERIAL PRIMARY KEY,
          organization_id INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
          receipt_number VARCHAR(40) UNIQUE NOT NULL,
          billing_cycle VARCHAR(20) NOT NULL DEFAULT 'term',
          amount_usd NUMERIC(10, 2) NOT NULL DEFAULT 150.00,
          duration_days INT NOT NULL DEFAULT 120,
          payment_method VARCHAR(40) DEFAULT 'pop_bank_transfer',
          payment_reference VARCHAR(60),
          pop_file_url VARCHAR(255),
          approved_by INT REFERENCES users(id) ON DELETE SET NULL,
          notes TEXT,
          paid_at TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS platform_broadcasts (
          id SERIAL PRIMARY KEY,
          title VARCHAR(150) NOT NULL,
          message TEXT NOT NULL,
          target_audience VARCHAR(30) DEFAULT 'all',
          priority VARCHAR(20) DEFAULT 'info',
          is_active BOOLEAN DEFAULT TRUE,
          expires_at TIMESTAMP,
          created_by INT REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS support_tickets (
          id SERIAL PRIMARY KEY,
          organization_id INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
          user_id INT REFERENCES users(id) ON DELETE SET NULL,
          reporter_name VARCHAR(120),
          reporter_email VARCHAR(120),
          subject VARCHAR(180) NOT NULL,
          description TEXT NOT NULL,
          category VARCHAR(40) DEFAULT 'general',
          priority VARCHAR(20) DEFAULT 'normal',
          status VARCHAR(20) DEFAULT 'open',
          admin_reply TEXT,
          resolved_by INT REFERENCES users(id) ON DELETE SET NULL,
          resolved_at TIMESTAMP,
          created_at TIMESTAMP DEFAULT NOW(),
          updated_at TIMESTAMP DEFAULT NOW()
      );

      ALTER TABLE organizations
      ADD COLUMN IF NOT EXISTS rankings_privacy_mode VARCHAR(30) DEFAULT 'school_only';

      CREATE TABLE IF NOT EXISTS platform_rankings (
          id SERIAL PRIMARY KEY,
          organization_id INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
          season_id INT REFERENCES seasons(id) ON DELETE SET NULL,
          source_type VARCHAR(30) NOT NULL DEFAULT 'athletics_result',
          source_id INT NOT NULL,
          discipline VARCHAR(50) NOT NULL,
          canonical_event VARCHAR(80) NOT NULL,
          raw_event_name VARCHAR(120),
          age_group VARCHAR(30) DEFAULT 'Open',
          gender VARCHAR(20) DEFAULT 'Open',
          record_type VARCHAR(20) NOT NULL DEFAULT 'time',
          display_value VARCHAR(40) NOT NULL,
          numeric_value NUMERIC(12, 3) NOT NULL,
          athlete_name VARCHAR(150),
          is_athlete_protected BOOLEAN DEFAULT FALSE,
          achieved_at DATE DEFAULT CURRENT_DATE,
          season_year INT DEFAULT EXTRACT(YEAR FROM NOW())::int,
          moderation_status VARCHAR(20) DEFAULT 'approved',
          flag_reason TEXT,
          force_school_only BOOLEAN DEFAULT FALSE,
          verified_by INT REFERENCES users(id) ON DELETE SET NULL,
          verified_at TIMESTAMP,
          created_at TIMESTAMP DEFAULT NOW(),
          UNIQUE(organization_id, source_type, source_id)
      );
      CREATE INDEX IF NOT EXISTS idx_platform_rankings_filter
          ON platform_rankings(moderation_status, discipline, canonical_event, age_group, gender);
    `);
    console.log('Migration successful');
  } catch (err) {
    console.error('Migration failed:', err);
  } finally {
    pool.end();
  }
}

migrate();
