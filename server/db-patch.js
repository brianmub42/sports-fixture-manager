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
    }

    console.log('Database schema patch applied successfully!');
  } catch (err) {
    console.error('Error applying database patch:', err);
  }
}

// Run the patch immediately
runPatch();
