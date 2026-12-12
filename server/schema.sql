-- Multi-Tenant Database Schema

CREATE TABLE IF NOT EXISTS organizations (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    slug VARCHAR(100) UNIQUE NOT NULL,
    event_title VARCHAR(150) DEFAULT 'Championship',
    creator_email VARCHAR(100),
    subscription_status VARCHAR(20) DEFAULT 'active', -- active, grace_period, suspended, pending_verification
    term_expires_at TIMESTAMP DEFAULT NOW() + INTERVAL '14 days',
    credit_balance NUMERIC(10, 2) DEFAULT 50.00,
    pop_file_url VARCHAR(255),
    pop_uploaded_at TIMESTAMP,
    billing_school_name VARCHAR(150),
    billing_address TEXT,
    billing_contact_person VARCHAR(100),
    billing_contact_number VARCHAR(30),
    max_teams INT DEFAULT 20,
    max_sports INT DEFAULT 10,
    storage_quota_mb INT DEFAULT 500,
    custom_domain VARCHAR(100),
    is_featured BOOLEAN DEFAULT FALSE,
    maintenance_mode BOOLEAN DEFAULT FALSE,
    archive_mode BOOLEAN DEFAULT FALSE,
    is_demo BOOLEAN DEFAULT FALSE,
    billing_cycle VARCHAR(20) DEFAULT 'term',
    payment_reference VARCHAR(40),
    crm_stage VARCHAR(30) DEFAULT 'active_client',
    school_type VARCHAR(40) DEFAULT 'high_school',
    province_region VARCHAR(80),
    rankings_privacy_mode VARCHAR(30) DEFAULT 'school_only', -- private, school_only, directors_named
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS teams (
    id SERIAL PRIMARY KEY,
    organization_id INT REFERENCES organizations(id) ON DELETE CASCADE,
    code VARCHAR(10) NOT NULL,
    name VARCHAR(50) NOT NULL,
    color VARCHAR(7) DEFAULT '#2563eb',
    logo_url VARCHAR(255),
    created_at TIMESTAMP DEFAULT NOW(),
    UNIQUE(organization_id, code)
);

CREATE TABLE IF NOT EXISTS sports (
    id SERIAL PRIMARY KEY,
    organization_id INT REFERENCES organizations(id) ON DELETE CASCADE,
    name VARCHAR(50) NOT NULL,
    scoring_type VARCHAR(20) DEFAULT 'points',
    scoring_system VARCHAR(30) DEFAULT 'standard_points', -- standard_points, sets_games, bonus_points, cricket_runs, placement
    scoring_rules JSONB DEFAULT '{}'::jsonb,
    win_points INT DEFAULT 3,
    draw_points INT DEFAULT 1,
    created_at TIMESTAMP DEFAULT NOW(),
    UNIQUE(organization_id, name)
);

CREATE TABLE IF NOT EXISTS venues (
    id SERIAL PRIMARY KEY,
    organization_id INT REFERENCES organizations(id) ON DELETE CASCADE,
    name VARCHAR(50) NOT NULL,
    type VARCHAR(20) DEFAULT 'court', -- court, pitch, field, track, pool, area, oval
    supported_disciplines TEXT[] DEFAULT ARRAY[]::TEXT[],
    created_at TIMESTAMP DEFAULT NOW(),
    UNIQUE(organization_id, name)
);

CREATE TABLE IF NOT EXISTS fixtures (
    id SERIAL PRIMARY KEY,
    organization_id INT REFERENCES organizations(id) ON DELETE CASCADE,
    sport_id INT REFERENCES sports(id) ON DELETE CASCADE,
    venue_id INT REFERENCES venues(id) ON DELETE CASCADE,
    round VARCHAR(50),
    team_a_id INT REFERENCES teams(id) ON DELETE CASCADE,
    team_b_id INT REFERENCES teams(id) ON DELETE CASCADE,
    scheduled_at TIMESTAMP,
    duration_minutes INT DEFAULT 10,
    score_a INT,
    score_b INT,
    score_details JSONB DEFAULT NULL,
    status VARCHAR(20) DEFAULT 'upcoming',
    winner_id INT REFERENCES teams(id) ON DELETE CASCADE,
    notes TEXT,
    submitted_by VARCHAR(150),
    submitted_at TIMESTAMP,
    last_request_id VARCHAR(100),
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS athletics_events (
    id SERIAL PRIMARY KEY,
    organization_id INT REFERENCES organizations(id) ON DELETE CASCADE,
    sport_id INT REFERENCES sports(id) ON DELETE CASCADE,
    venue_id INT REFERENCES venues(id) ON DELETE CASCADE,
    name VARCHAR(50) NOT NULL,
    category VARCHAR(20),
    status VARCHAR(20) DEFAULT 'upcoming',
    scheduled_at TIMESTAMP,
    duration_minutes INT DEFAULT 4,
    is_relay BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS athletics_results (
    id SERIAL PRIMARY KEY,
    event_id INT REFERENCES athletics_events(id) ON DELETE CASCADE,
    team_id INT REFERENCES teams(id) ON DELETE CASCADE,
    placement INT,
    points INT,
    time_ms INT,
    distance_m NUMERIC(8,2),
    tied BOOLEAN DEFAULT FALSE,
    lane_or_position INT,
    status VARCHAR(10) DEFAULT 'OK',
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    organization_id INT REFERENCES organizations(id) ON DELETE SET NULL,
    email VARCHAR(100) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    name VARCHAR(100),
    role VARCHAR(20) DEFAULT 'viewer',
    team_id INT REFERENCES teams(id) ON DELETE SET NULL,
    credit_balance NUMERIC(10, 2) DEFAULT 100.00,
    is_locked BOOLEAN DEFAULT FALSE,
    last_login_at TIMESTAMP,
    token_version INT DEFAULT 1,
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS score_logs (
    id SERIAL PRIMARY KEY,
    fixture_id INT REFERENCES fixtures(id) ON DELETE CASCADE,
    user_id INT REFERENCES users(id) ON DELETE SET NULL,
    old_score_a INT,
    old_score_b INT,
    new_score_a INT,
    new_score_b INT,
    changed_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS settings (
    organization_id INT REFERENCES organizations(id) ON DELETE CASCADE,
    key VARCHAR(50) NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (organization_id, key)
);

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

CREATE TABLE IF NOT EXISTS billing_reminders_sent (
    organization_id INT REFERENCES organizations(id) ON DELETE CASCADE,
    reminder_type VARCHAR(10) NOT NULL,
    sent_at TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (organization_id, reminder_type)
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
    sponsor_tier VARCHAR(30) DEFAULT 'partner',
    voucher_title VARCHAR(150),
    voucher_description VARCHAR(255),
    cta_label VARCHAR(80),
    impressions_count INT DEFAULT 0,
    clicks_count INT DEFAULT 0,
    claims_count INT DEFAULT 0,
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
    platform VARCHAR(20) NOT NULL, -- 'web' or 'mobile'
    followed_type VARCHAR(20) NOT NULL DEFAULT 'team', -- 'team', 'athlete'
    followed_id INT NOT NULL,
    followed_name VARCHAR(100),
    subscription_json TEXT, -- Web Push subscription object { endpoint, keys }
    expo_push_token VARCHAR(200), -- Expo push token for mobile
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW(),
    UNIQUE(organization_id, device_id, platform)
);

CREATE INDEX IF NOT EXISTS idx_push_subs_org_team ON push_subscriptions(organization_id, followed_type, followed_id);
CREATE INDEX IF NOT EXISTS idx_push_subs_device ON push_subscriptions(organization_id, device_id);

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

CREATE TABLE IF NOT EXISTS spectator_feed_posts (
    id SERIAL PRIMARY KEY,
    organization_id INT REFERENCES organizations(id) ON DELETE CASCADE,
    fixture_id INT REFERENCES fixtures(id) ON DELETE SET NULL,
    sport_id INT REFERENCES sports(id) ON DELETE SET NULL,
    author_name VARCHAR(100) DEFAULT 'Official Media Desk',
    caption TEXT,
    media_type VARCHAR(20) NOT NULL DEFAULT 'image', -- 'image', 'video', 'highlight_clip'
    media_url TEXT NOT NULL,
    thumbnail_url TEXT,
    duration_seconds INT DEFAULT 0,
    is_story_highlight BOOLEAN DEFAULT FALSE,
    story_title VARCHAR(50),
    reactions JSONB DEFAULT '{"fire": 0, "clap": 0, "cheer": 0, "trophy": 0}'::jsonb,
    shares_count INT DEFAULT 0,
    created_by_user_id INT REFERENCES users(id) ON DELETE SET NULL,
    created_by_email VARCHAR(100),
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_feed_org_created ON spectator_feed_posts(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feed_org_story ON spectator_feed_posts(organization_id, is_story_highlight);
CREATE INDEX IF NOT EXISTS idx_feed_created_by ON spectator_feed_posts(created_by_user_id);

-- Superadmin Global Platform Settings Key-Value Store
CREATE TABLE IF NOT EXISTS platform_settings (
    key VARCHAR(64) PRIMARY KEY,
    value TEXT NOT NULL,
    category VARCHAR(32) DEFAULT 'general',
    description TEXT,
    updated_at TIMESTAMP DEFAULT NOW(),
    updated_by INT REFERENCES users(id) ON DELETE SET NULL
);

-- Superadmin Action Audit Logs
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

-- Custom Report Templates for User-Defined Reports
CREATE TABLE IF NOT EXISTS spectator_spirit_cheers (
  id SERIAL PRIMARY KEY,
  organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE,
  team_identifier VARCHAR(100) NOT NULL,
  team_name VARCHAR(150),
  cheer_count INTEGER DEFAULT 0,
  updated_at TIMESTAMP DEFAULT NOW(),
  UNIQUE(organization_id, team_identifier)
);
CREATE INDEX IF NOT EXISTS idx_spirit_cheers_org ON spectator_spirit_cheers(organization_id);

CREATE TABLE IF NOT EXISTS report_templates (
    id SERIAL PRIMARY KEY,
    organization_id INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    description TEXT,
    category VARCHAR(50) DEFAULT 'custom',
    data_source VARCHAR(50) NOT NULL,
    orientation VARCHAR(20) DEFAULT 'portrait',
    page_size VARCHAR(10) DEFAULT 'a4',
    is_favorite BOOLEAN DEFAULT false,
    config JSONB NOT NULL,
    created_by INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_report_templates_org ON report_templates(organization_id);
CREATE INDEX IF NOT EXISTS idx_report_templates_fav ON report_templates(organization_id, is_favorite);

-- =========================================================================
-- SEASONS, ARCHIVING & SCHOOL RECORDS (Hall of Fame)
-- =========================================================================

CREATE TABLE IF NOT EXISTS seasons (
    id SERIAL PRIMARY KEY,
    organization_id INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    year INT DEFAULT EXTRACT(YEAR FROM NOW())::int,
    term VARCHAR(40) DEFAULT 'Term 1',
    status VARCHAR(20) DEFAULT 'active', -- active, archived, upcoming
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
CREATE INDEX IF NOT EXISTS idx_seasons_org_current ON seasons(organization_id, is_current);

CREATE TABLE IF NOT EXISTS school_records (
    id SERIAL PRIMARY KEY,
    organization_id INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    season_id INT REFERENCES seasons(id) ON DELETE SET NULL,
    sport_name VARCHAR(80) NOT NULL,
    event_name VARCHAR(120) NOT NULL,
    category VARCHAR(60) DEFAULT 'Open',
    record_type VARCHAR(30) DEFAULT 'time', -- time, distance, points, championship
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

CREATE INDEX IF NOT EXISTS idx_school_records_org ON school_records(organization_id);
CREATE INDEX IF NOT EXISTS idx_school_records_active ON school_records(organization_id, is_active);

-- =========================================================================
-- SCHOOL CRM: CONTACTS & INTERNAL NOTES
-- =========================================================================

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

CREATE INDEX IF NOT EXISTS idx_school_contacts_org ON school_contacts(organization_id);

CREATE TABLE IF NOT EXISTS school_crm_notes (
    id SERIAL PRIMARY KEY,
    organization_id INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    author_id INT REFERENCES users(id) ON DELETE SET NULL,
    author_name VARCHAR(100),
    category VARCHAR(30) DEFAULT 'general', -- general, renewal, support, onboarding, billing
    content TEXT NOT NULL,
    follow_up_date DATE,
    is_pinned BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_school_crm_notes_org ON school_crm_notes(organization_id, created_at DESC);

-- =========================================================================
-- PAID-ONLY ACTIVATION CODES & SINGLE DEMO SANDBOX
-- =========================================================================

CREATE UNIQUE INDEX IF NOT EXISTS idx_single_demo_org
    ON organizations(is_demo) WHERE is_demo = TRUE;

CREATE TABLE IF NOT EXISTS activation_codes (
    id SERIAL PRIMARY KEY,
    code VARCHAR(32) UNIQUE NOT NULL,
    billing_cycle VARCHAR(20) NOT NULL DEFAULT 'term', -- term, annual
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

CREATE INDEX IF NOT EXISTS idx_activation_codes_code ON activation_codes(code);

-- =========================================================================
-- PAYMENT LEDGER, PLATFORM BROADCASTS & SUPPORT TICKETS
-- =========================================================================

CREATE TABLE IF NOT EXISTS payment_ledger (
    id SERIAL PRIMARY KEY,
    organization_id INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    receipt_number VARCHAR(40) UNIQUE NOT NULL,
    billing_cycle VARCHAR(20) NOT NULL DEFAULT 'term', -- term, annual
    amount_usd NUMERIC(10, 2) NOT NULL DEFAULT 150.00,
    duration_days INT NOT NULL DEFAULT 120,
    payment_method VARCHAR(40) DEFAULT 'pop_bank_transfer', -- pop_bank_transfer, activation_code, manual_superadmin
    payment_reference VARCHAR(60),
    pop_file_url VARCHAR(255),
    approved_by INT REFERENCES users(id) ON DELETE SET NULL,
    notes TEXT,
    paid_at TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_payment_ledger_org ON payment_ledger(organization_id, paid_at DESC);

CREATE TABLE IF NOT EXISTS platform_broadcasts (
    id SERIAL PRIMARY KEY,
    title VARCHAR(150) NOT NULL,
    message TEXT NOT NULL,
    target_audience VARCHAR(30) DEFAULT 'all', -- all, active, expiring_30d, off_season, pending_payment
    priority VARCHAR(20) DEFAULT 'info', -- info, warning, urgent
    is_active BOOLEAN DEFAULT TRUE,
    expires_at TIMESTAMP,
    created_by INT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_platform_broadcasts_active ON platform_broadcasts(is_active, created_at DESC);

CREATE TABLE IF NOT EXISTS support_tickets (
    id SERIAL PRIMARY KEY,
    organization_id INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id INT REFERENCES users(id) ON DELETE SET NULL,
    reporter_name VARCHAR(120),
    reporter_email VARCHAR(120),
    subject VARCHAR(180) NOT NULL,
    description TEXT NOT NULL,
    category VARCHAR(40) DEFAULT 'general', -- general, scoring, fixtures, billing, technical
    priority VARCHAR(20) DEFAULT 'normal', -- low, normal, high, urgent
    status VARCHAR(20) DEFAULT 'open', -- open, in_progress, resolved
    admin_reply TEXT,
    resolved_by INT REFERENCES users(id) ON DELETE SET NULL,
    resolved_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_support_tickets_org ON support_tickets(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON support_tickets(status, created_at DESC);

-- =========================================================================
-- AUTHENTICATED NATIONAL & PROVINCIAL DISCIPLINE RANKINGS (CHILD-SAFE)
-- =========================================================================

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
    record_type VARCHAR(20) NOT NULL DEFAULT 'time', -- time, distance, points
    display_value VARCHAR(40) NOT NULL,
    numeric_value NUMERIC(12, 3) NOT NULL,
    athlete_name VARCHAR(150),
    is_athlete_protected BOOLEAN DEFAULT FALSE,
    achieved_at DATE DEFAULT CURRENT_DATE,
    season_year INT DEFAULT EXTRACT(YEAR FROM NOW())::int,
    moderation_status VARCHAR(20) DEFAULT 'approved', -- approved, pending, flagged, rejected
    flag_reason TEXT,
    force_school_only BOOLEAN DEFAULT FALSE,
    verified_by INT REFERENCES users(id) ON DELETE SET NULL,
    verified_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT NOW(),
    UNIQUE(organization_id, source_type, source_id)
);

CREATE INDEX IF NOT EXISTS idx_platform_rankings_filter
    ON platform_rankings(moderation_status, discipline, canonical_event, age_group, gender);
CREATE INDEX IF NOT EXISTS idx_platform_rankings_org ON platform_rankings(organization_id);


