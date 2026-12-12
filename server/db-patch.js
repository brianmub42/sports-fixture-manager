import { query, pool } from './db.js';
import bcrypt from 'bcryptjs';

async function runPatch() {
  console.log('Running database schema patch for billing and POP uploads...');
  try {
    // 1. Add POP file columns
    await query(`
      ALTER TABLE organizations 
      ADD COLUMN IF NOT EXISTS pop_file_url VARCHAR(255),
      ADD COLUMN IF NOT EXISTS pop_uploaded_at TIMESTAMP
    `);

    // 2. Add billing info columns
    await query(`
      ALTER TABLE organizations 
      ADD COLUMN IF NOT EXISTS billing_school_name VARCHAR(150),
      ADD COLUMN IF NOT EXISTS billing_address TEXT,
      ADD COLUMN IF NOT EXISTS billing_contact_person VARCHAR(100),
      ADD COLUMN IF NOT EXISTS billing_contact_number VARCHAR(30)
    `);

    // 2.5 Add submitted_by, submitted_at, and last_request_id to fixtures
    await query(`
      ALTER TABLE fixtures 
      ADD COLUMN IF NOT EXISTS submitted_by VARCHAR(150),
      ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMP,
      ADD COLUMN IF NOT EXISTS last_request_id VARCHAR(100)
    `);

    // 3. Alter term_expires_at column default value to 14 days
    await query(`
      ALTER TABLE organizations 
      ALTER COLUMN term_expires_at SET DEFAULT NOW() + INTERVAL '14 days'
    `);

    // 4. Seed Superadmin account
    const adminEmail = 'admin@etechzim.co.zw';
    const checkAdmin = await query('SELECT id FROM users WHERE email = $1', [adminEmail]);
    if (checkAdmin.rows.length === 0) {
      console.log('Seeding default super-administrator account...');
      let orgId;
      const orgRes = await query('SELECT id FROM organizations LIMIT 1');
      if (orgRes.rows.length > 0) {
        orgId = orgRes.rows[0].id;
      } else {
        const newOrg = await query(
          "INSERT INTO organizations (name, slug, event_title, creator_email) VALUES ($1, $2, $3, $4) RETURNING id",
          ['eTechZim Admin', 'admin', 'System Dashboard', adminEmail]
        );
        orgId = newOrg.rows[0].id;
        await query(
          "INSERT INTO settings (organization_id, key, value) VALUES ($1, 'org_name', $2), ($1, 'event_title', $3)",
          [orgId, 'eTechZim Admin', 'System Dashboard']
        );
      }

      const salt = await bcrypt.genSalt(10);
      const passwordHash = await bcrypt.hash('Etechzim2026!', salt);

      await query(
        'INSERT INTO users (organization_id, email, password_hash, name, role) VALUES ($1, $2, $3, $4, $5)',
        [orgId, adminEmail, passwordHash, 'eTechZim Superadmin', 'superadmin']
      );
      console.log('Super-administrator account seeded successfully!');
    }

    // 5. Add billing_reminders_sent table
    console.log('Creating billing_reminders_sent table if not exists...');
    await query(`
      CREATE TABLE IF NOT EXISTS billing_reminders_sent (
          organization_id INT REFERENCES organizations(id) ON DELETE CASCADE,
          reminder_type VARCHAR(10) NOT NULL,
          sent_at TIMESTAMP DEFAULT NOW(),
          PRIMARY KEY (organization_id, reminder_type)
      )
    `);

    // 6. Add multi-sport & advanced scoring system columns
    console.log('Adding multi-sport scoring columns if not exists...');
    await query(`
      ALTER TABLE sports 
      ADD COLUMN IF NOT EXISTS scoring_system VARCHAR(30) DEFAULT 'standard_points',
      ADD COLUMN IF NOT EXISTS scoring_rules JSONB DEFAULT '{}'::jsonb
    `);

    await query(`
      ALTER TABLE fixtures 
      ADD COLUMN IF NOT EXISTS score_details JSONB DEFAULT NULL
    `);

    await query(`
      ALTER TABLE venues 
      ADD COLUMN IF NOT EXISTS supported_disciplines TEXT[] DEFAULT ARRAY[]::TEXT[]
    `);

    await query(`
      ALTER TABLE athletics_results 
      ADD COLUMN IF NOT EXISTS athlete_name VARCHAR(255),
      ADD COLUMN IF NOT EXISTS notes TEXT,
      ADD COLUMN IF NOT EXISTS lane_or_position INT
    `);

    // 7. Multi-Tournament Account Support: organization_users table
    console.log('Creating organization_users table for multi-tournament account management...');
    await query(`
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

      -- Backfill organization_users from users table
      INSERT INTO organization_users (organization_id, user_id, role)
      SELECT organization_id, id, role 
      FROM users 
      WHERE organization_id IS NOT NULL
      ON CONFLICT (organization_id, user_id) DO NOTHING;

      -- Backfill organization_users from organizations.creator_email
      INSERT INTO organization_users (organization_id, user_id, role)
      SELECT o.id, u.id, 'admin' 
      FROM organizations o
      JOIN users u ON LOWER(TRIM(o.creator_email)) = LOWER(TRIM(u.email))
      ON CONFLICT (organization_id, user_id) DO NOTHING;
    `);

    // Safely update users.organization_id foreign key constraint to ON DELETE SET NULL if not already set
    try {
      await query(`
        ALTER TABLE users DROP CONSTRAINT IF EXISTS users_organization_id_fkey;
        ALTER TABLE users ADD CONSTRAINT users_organization_id_fkey 
          FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE SET NULL;
      `);
    } catch (fkErr) {
      console.warn('Note: users foreign key update notice:', fkErr.message);
    }

    // 8. Spectator FanZone & Media Feed Posts
    console.log('Creating spectator_feed_posts table for multimedia feed...');
    await query(`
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

      ALTER TABLE spectator_feed_posts 
      ADD COLUMN IF NOT EXISTS media_urls JSONB DEFAULT '[]'::jsonb;
    `);

    // 9. Add is_relay to athletics_events & backfill existing relay events
    console.log('Ensuring is_relay column on athletics_events...');
    await query(`
      ALTER TABLE athletics_events 
      ADD COLUMN IF NOT EXISTS is_relay BOOLEAN DEFAULT FALSE;

      UPDATE athletics_events 
      SET is_relay = TRUE 
      WHERE (is_relay IS NULL OR is_relay = FALSE) 
        AND (name ILIKE '%relay%' OR name ILIKE '%4x%');
    `);

    // 10. Custom Report Templates table & starter seeds
    console.log('Creating report_templates table if not exists...');
    await query(`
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
    `);

    // Seed starter templates for each organization if not already seeded
    const orgsRes = await query('SELECT id FROM organizations');
    for (const org of orgsRes.rows) {
      const existing = await query('SELECT count(*) FROM report_templates WHERE organization_id = $1', [org.id]);
      if (parseInt(existing.rows[0].count, 10) === 0) {
        console.log(`Seeding starter report templates for organization ${org.id}...`);
        
        // 1. Gala Lane Timekeeper Sheet (Landscape)
        const galaConfig = {
          title: "Official Gala Lane Timekeeper & Judge Sheet",
          subtitle: "Official Heat/Lane Record Protocol",
          orientation: "landscape",
          density: "compact",
          showSignatureBlock: true,
          signatureLabel: "Chief Timekeeper & Referee Signature",
          groupBy: "event_name",
          showSubtotals: true,
          columns: [
            { key: "event_number", label: "Event #", width: 14, align: "center" },
            { key: "event_name", label: "Event / Stroke", width: 35, align: "left" },
            { key: "age_category", label: "Category", width: 18, align: "center" },
            { key: "gender", label: "Gender", width: 16, align: "center" },
            { key: "lane_number", label: "Lane", width: 12, align: "center" },
            { key: "athlete_name", label: "Athlete / Relay Squad", width: 35, align: "left" },
            { key: "team_name", label: "House / School", width: 25, align: "left" },
            { key: "seed_time", label: "Entry Seed", width: 20, align: "center" },
            { key: "official_time", label: "Official Time", width: 25, align: "center" },
            { key: "place_rank", label: "Place", width: 14, align: "center" },
            { key: "judge_initials", label: "Initials", width: 18, align: "center" }
          ],
          filters: { status: "all" }
        };

        // 2. House Delegation Dossier
        const houseDossierConfig = {
          title: "House Athlete Delegation Dossier",
          subtitle: "Master Athlete Entries by House & Age Category",
          orientation: "portrait",
          density: "standard",
          showSignatureBlock: false,
          groupBy: "team_name",
          showSubtotals: true,
          columns: [
            { key: "team_name", label: "House", width: 25, align: "left" },
            { key: "athlete_name", label: "Athlete Name", width: 35, align: "left" },
            { key: "gender", label: "Gender", width: 15, align: "center" },
            { key: "age_category", label: "Age Group", width: 20, align: "center" },
            { key: "event_name", label: "Registered Event", width: 35, align: "left" },
            { key: "lane_number", label: "Lane / Pos", width: 15, align: "center" },
            { key: "place_rank", label: "Best Place", width: 15, align: "center" }
          ],
          filters: { status: "all" }
        };

        // 3. Official Medal Ceremony Protocol
        const medalCeremonyConfig = {
          title: "Official Medal Ceremony & Points Protocol",
          subtitle: "Aggregate Championship Table & Podium Standings",
          orientation: "portrait",
          density: "spacious",
          showSignatureBlock: true,
          signatureLabel: "Jury of Appeal / Technical Director",
          groupBy: "none",
          showSubtotals: true,
          columns: [
            { key: "position_rank", label: "Rank", width: 15, align: "center" },
            { key: "team_name", label: "House / Team", width: 45, align: "left" },
            { key: "gold_count", label: "Gold (1st)", width: 20, align: "center" },
            { key: "silver_count", label: "Silver (2nd)", width: 20, align: "center" },
            { key: "bronze_count", label: "Bronze (3rd)", width: 20, align: "center" },
            { key: "total_medals", label: "Total Medals", width: 22, align: "center" },
            { key: "total_points", label: "Total Points", width: 25, align: "right" }
          ],
          filters: {}
        };

        await query(`
          INSERT INTO report_templates (organization_id, name, description, category, data_source, orientation, page_size, is_favorite, config)
          VALUES 
            ($1, 'Gala Lane Timekeeper Sheet (Landscape)', 'Multi-lane timekeeper and official judges recording sheet with initials & official times.', 'gala', 'placement_events', 'landscape', 'a4', true, $2),
            ($1, 'House Delegation Dossier', 'Comprehensive athlete entry and event participation breakdown grouped by House.', 'dossier', 'placement_events', 'portrait', 'a4', false, $3),
            ($1, 'Official Medal Ceremony Protocol', 'Final championship standings protocol with gold, silver, bronze counts and total team points.', 'awards', 'standings_medals', 'portrait', 'a4', true, $4)
        `, [org.id, JSON.stringify(galaConfig), JSON.stringify(houseDossierConfig), JSON.stringify(medalCeremonyConfig)]);
      }

      // Ensure "Championship Standings By Gender" exists for every organization
      const genderStandingsCheck = await query(
        "SELECT id FROM report_templates WHERE organization_id = $1 AND LOWER(name) = LOWER('Championship Standings By Gender')",
        [org.id]
      );
      if (genderStandingsCheck.rows.length === 0) {
        const genderStandingsConfig = {
          title: "Championship Standings By Gender",
          subtitle: "Official Boys & Girls Division Points & Medal Standings",
          orientation: "portrait",
          density: "standard",
          showSignatureBlock: true,
          signatureLabel: "Chief Timekeeper & Referee Signature",
          groupBy: "gender",
          showSubtotals: true,
          columns: [
            { key: "position_rank", label: "Rank", width: 14, align: "center" },
            { key: "team_name", label: "House / Team", width: 38, align: "left" },
            { key: "gender", label: "Gender", width: 18, align: "center" },
            { key: "events_entered", label: "Events", width: 16, align: "center" },
            { key: "gold_count", label: "Gold (1st)", width: 18, align: "center" },
            { key: "silver_count", label: "Silver (2nd)", width: 18, align: "center" },
            { key: "bronze_count", label: "Bronze (3rd)", width: 18, align: "center" },
            { key: "total_medals", label: "Total Medals", width: 20, align: "center" },
            { key: "total_points", label: "Total Points", width: 22, align: "right" }
          ],
          filters: { gender: "all", status: "all", teamId: "all", sportId: "all", venueId: "all", ageCategory: "all" }
        };
        await query(`
          INSERT INTO report_templates (organization_id, name, description, category, data_source, orientation, page_size, is_favorite, config)
          VALUES ($1, 'Championship Standings By Gender', 'Division standings broken down by Boys and Girls with events contested, medals, and points.', 'awards', 'standings_medals', 'portrait', 'a4', true, $2)
        `, [org.id, JSON.stringify(genderStandingsConfig)]);
      }
    }

    // Heal any truncated 1-character report titles (e.g. "C" -> full template name)
    await query(`
      UPDATE report_templates
      SET config = jsonb_set(config, '{title}', to_jsonb(name))
      WHERE LENGTH(TRIM(COALESCE(config->>'title', ''))) <= 1
    `);

    // Ensure spectator_spirit_cheers table exists
    await query(`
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
    `);

    // Ensure spectator_feed_posts has audit columns for media_manager attribution
    await query(`
      ALTER TABLE spectator_feed_posts
      ADD COLUMN IF NOT EXISTS created_by_user_id INT REFERENCES users(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS created_by_email VARCHAR(100);
      CREATE INDEX IF NOT EXISTS idx_feed_created_by ON spectator_feed_posts(created_by_user_id);
    `);

    // Ensure tv_adverts has sponsor tier, booth voucher, and ROI telemetry columns
    await query(`
      ALTER TABLE tv_adverts
      ADD COLUMN IF NOT EXISTS sponsor_tier VARCHAR(30) DEFAULT 'partner',
      ADD COLUMN IF NOT EXISTS voucher_title VARCHAR(150),
      ADD COLUMN IF NOT EXISTS voucher_description VARCHAR(255),
      ADD COLUMN IF NOT EXISTS cta_label VARCHAR(80),
      ADD COLUMN IF NOT EXISTS impressions_count INT DEFAULT 0,
      ADD COLUMN IF NOT EXISTS clicks_count INT DEFAULT 0,
      ADD COLUMN IF NOT EXISTS claims_count INT DEFAULT 0;
    `);

    // =========================================================================
    // FEATURE 1 & 2: SEASONS, SCHOOL RECORDS, ARCHIVE MODE & SCHOOL CRM
    // =========================================================================
    console.log('Ensuring seasons, school_records, and School CRM tables exist...');
    await query(`
      ALTER TABLE organizations
      ADD COLUMN IF NOT EXISTS archive_mode BOOLEAN DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS crm_stage VARCHAR(30) DEFAULT 'active_client',
      ADD COLUMN IF NOT EXISTS school_type VARCHAR(40) DEFAULT 'high_school',
      ADD COLUMN IF NOT EXISTS province_region VARCHAR(80);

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
      CREATE INDEX IF NOT EXISTS idx_seasons_org_current ON seasons(organization_id, is_current);

      ALTER TABLE fixtures
      ADD COLUMN IF NOT EXISTS season_id INT REFERENCES seasons(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT FALSE;
      CREATE INDEX IF NOT EXISTS idx_fixtures_org_archived ON fixtures(organization_id, is_archived);
      CREATE INDEX IF NOT EXISTS idx_fixtures_season ON fixtures(season_id);

      ALTER TABLE athletics_events
      ADD COLUMN IF NOT EXISTS season_id INT REFERENCES seasons(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT FALSE;
      CREATE INDEX IF NOT EXISTS idx_athletics_org_archived ON athletics_events(organization_id, is_archived);
      CREATE INDEX IF NOT EXISTS idx_athletics_season ON athletics_events(season_id);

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
      CREATE INDEX IF NOT EXISTS idx_school_records_org ON school_records(organization_id);
      CREATE INDEX IF NOT EXISTS idx_school_records_active ON school_records(organization_id, is_active);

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
          category VARCHAR(30) DEFAULT 'general',
          content TEXT NOT NULL,
          follow_up_date DATE,
          is_pinned BOOLEAN DEFAULT FALSE,
          created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_school_crm_notes_org ON school_crm_notes(organization_id, created_at DESC);
    `);

    // Backfill an initial active season for every organization that doesn't have one yet
    const orgsWithoutSeason = await query(`
      SELECT o.id, o.event_title, o.created_at
      FROM organizations o
      WHERE NOT EXISTS (SELECT 1 FROM seasons s WHERE s.organization_id = o.id)
    `);
    for (const org of orgsWithoutSeason.rows) {
      const yr = org.created_at ? new Date(org.created_at).getFullYear() : new Date().getFullYear();
      const seasonName = org.event_title ? `${org.event_title} (${yr})` : `${yr} Season`;
      const inserted = await query(`
        INSERT INTO seasons (organization_id, name, year, term, status, is_current, start_date)
        VALUES ($1, $2, $3, 'Term 1', 'active', TRUE, COALESCE($4::date, CURRENT_DATE))
        RETURNING id
      `, [org.id, seasonName.slice(0, 120), yr, org.created_at]);
      const seasonId = inserted.rows[0].id;
      await query(
        'UPDATE fixtures SET season_id = $1 WHERE organization_id = $2 AND season_id IS NULL',
        [seasonId, org.id]
      );
      await query(
        'UPDATE athletics_events SET season_id = $1 WHERE organization_id = $2 AND season_id IS NULL',
        [seasonId, org.id]
      );
    }

    // =========================================================================
    // FEATURE 3: PAID-ONLY LOGIN GATE, SINGLE DEMO SANDBOX & ACTIVATION CODES
    // =========================================================================
    console.log('Ensuring single demo sandbox, pricing defaults, and activation_codes table...');
    await query(`
      ALTER TABLE organizations
      ADD COLUMN IF NOT EXISTS is_demo BOOLEAN DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS billing_cycle VARCHAR(20) DEFAULT 'term',
      ADD COLUMN IF NOT EXISTS payment_reference VARCHAR(40);

      CREATE UNIQUE INDEX IF NOT EXISTS idx_single_demo_org
        ON organizations(is_demo) WHERE is_demo = TRUE;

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
      CREATE INDEX IF NOT EXISTS idx_activation_codes_code ON activation_codes(code);

      -- Ensure demo-tournament is marked as the single permanent Demo Sandbox
      UPDATE organizations
      SET is_demo = TRUE, subscription_status = 'active', term_expires_at = NOW() + INTERVAL '10 years'
      WHERE slug = 'demo-tournament'
        AND NOT EXISTS (SELECT 1 FROM organizations WHERE is_demo = TRUE AND slug != 'demo-tournament');

      -- Backfill payment_reference for any organizations missing one
      UPDATE organizations
      SET payment_reference = 'FG-' || LPAD(id::text, 4, '0')
      WHERE payment_reference IS NULL OR TRIM(payment_reference) = '';

      -- Seed fixed Per-Term ($150) & Annual ($400) pricing settings
      INSERT INTO platform_settings (key, value, category, description) VALUES
          ('term_price_usd', '150', 'billing', 'Fixed per-term subscription price per school'),
          ('annual_price_usd', '400', 'billing', 'Fixed annual subscription price per school'),
          ('term_duration_days', '120', 'billing', 'License duration in days for a per-term payment'),
          ('annual_duration_days', '365', 'billing', 'License duration in days for an annual payment'),
          ('currency_symbol', '$', 'billing', 'Currency symbol displayed on payment screens'),
          ('payment_instructions', 'Pay via Bank Transfer / EcoCash / InnBucks using your School Reference Code, then upload your Proof of Payment below for instant activation.', 'billing', 'Payment instructions shown to schools on the registration and login payment gate')
      ON CONFLICT (key) DO NOTHING;

      -- =========================================================================
      -- PAYMENT LEDGER, PLATFORM BROADCASTS & SUPPORT TICKETS
      -- =========================================================================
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
      CREATE INDEX IF NOT EXISTS idx_payment_ledger_org ON payment_ledger(organization_id, paid_at DESC);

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
      CREATE INDEX IF NOT EXISTS idx_platform_broadcasts_active ON platform_broadcasts(is_active, created_at DESC);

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
      CREATE INDEX IF NOT EXISTS idx_support_tickets_org ON support_tickets(organization_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_support_tickets_status ON support_tickets(status, created_at DESC);

      -- =========================================================================
      -- AUTHENTICATED NATIONAL & PROVINCIAL RANKINGS (CHILD-SAFE)
      -- =========================================================================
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
      CREATE INDEX IF NOT EXISTS idx_platform_rankings_org ON platform_rankings(organization_id);
    `);

    console.log('Database schema patch applied successfully!');
  } catch (err) {
    console.error('Error applying database patch:', err);
  }
}

// Run the patch immediately
runPatch();
