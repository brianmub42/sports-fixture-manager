import { query } from '../db.js';
import { ensureCurrentSeason } from './season-service.js';

export const SCHOOL_BLUEPRINTS = [
  {
    id: 'primary_athletics',
    name: 'Primary Inter-House Athletics Day',
    description: 'Pre-loads Athletics track & field venues and 12 core Boys & Girls events (100m, 200m, 400m, 4x100m Relay, Long Jump, High Jump).',
    badge: 'Track & Field',
    sports: [
      { name: 'Athletics', scoring_type: 'placement', scoring_system: 'placement', win_points: 10, draw_points: 0 }
    ],
    venues: [
      { name: 'Main Athletics Track', type: 'track' },
      { name: 'Long Jump Pit', type: 'field' },
      { name: 'High Jump Apron', type: 'field' },
      { name: 'Shot Put Circle', type: 'field' }
    ],
    athleticsEvents: [
      { name: '100m Sprint', category: 'U12 Boys', venue: 'Main Athletics Track', is_relay: false },
      { name: '100m Sprint', category: 'U12 Girls', venue: 'Main Athletics Track', is_relay: false },
      { name: '200m Sprint', category: 'U13 Boys', venue: 'Main Athletics Track', is_relay: false },
      { name: '200m Sprint', category: 'U13 Girls', venue: 'Main Athletics Track', is_relay: false },
      { name: '400m Run', category: 'Open Boys', venue: 'Main Athletics Track', is_relay: false },
      { name: '400m Run', category: 'Open Girls', venue: 'Main Athletics Track', is_relay: false },
      { name: '4x100m Relay', category: 'Open Boys', venue: 'Main Athletics Track', is_relay: true },
      { name: '4x100m Relay', category: 'Open Girls', venue: 'Main Athletics Track', is_relay: true },
      { name: 'Long Jump', category: 'Open Boys', venue: 'Long Jump Pit', is_relay: false },
      { name: 'Long Jump', category: 'Open Girls', venue: 'Long Jump Pit', is_relay: false },
      { name: 'High Jump', category: 'Open Boys', venue: 'High Jump Apron', is_relay: false },
      { name: 'High Jump', category: 'Open Girls', venue: 'High Jump Apron', is_relay: false }
    ]
  },
  {
    id: 'high_school_winter',
    name: 'High School Winter Sports',
    description: 'Sets up Rugby (with bonus points), Hockey, Netball, Soccer, and Basketball along with dedicated pitches and courts.',
    badge: 'Team Sports',
    sports: [
      { name: 'Rugby', scoring_type: 'points', scoring_system: 'bonus_points', win_points: 4, draw_points: 2 },
      { name: 'Hockey', scoring_type: 'points', scoring_system: 'standard_points', win_points: 3, draw_points: 1 },
      { name: 'Netball', scoring_type: 'points', scoring_system: 'standard_points', win_points: 3, draw_points: 1 },
      { name: 'Soccer', scoring_type: 'points', scoring_system: 'standard_points', win_points: 3, draw_points: 1 },
      { name: 'Basketball', scoring_type: 'points', scoring_system: 'standard_points', win_points: 3, draw_points: 1 }
    ],
    venues: [
      { name: 'Main Rugby Field', type: 'pitch' },
      { name: 'Hockey Astro Turf', type: 'pitch' },
      { name: 'Netball Court A', type: 'court' },
      { name: 'Soccer Pitch A', type: 'pitch' },
      { name: 'Basketball Court', type: 'court' }
    ],
    athleticsEvents: []
  },
  {
    id: 'swimming_gala',
    name: 'Inter-House Swimming Gala',
    description: 'Configures Swimming with placement scoring, Main 25m Pool venue, and 10 Freestyle, Backstroke, Breaststroke & Relay heats.',
    badge: 'Aquatics',
    sports: [
      { name: 'Swimming', scoring_type: 'placement', scoring_system: 'placement', win_points: 10, draw_points: 0 }
    ],
    venues: [
      { name: 'Main 25m Pool', type: 'pool' }
    ],
    athleticsEvents: [
      { name: '50m Freestyle', category: 'Junior Boys', venue: 'Main 25m Pool', is_relay: false },
      { name: '50m Freestyle', category: 'Junior Girls', venue: 'Main 25m Pool', is_relay: false },
      { name: '50m Backstroke', category: 'Senior Boys', venue: 'Main 25m Pool', is_relay: false },
      { name: '50m Backstroke', category: 'Senior Girls', venue: 'Main 25m Pool', is_relay: false },
      { name: '50m Breaststroke', category: 'Open Boys', venue: 'Main 25m Pool', is_relay: false },
      { name: '50m Breaststroke', category: 'Open Girls', venue: 'Main 25m Pool', is_relay: false },
      { name: '50m Butterfly', category: 'Open Boys', venue: 'Main 25m Pool', is_relay: false },
      { name: '50m Butterfly', category: 'Open Girls', venue: 'Main 25m Pool', is_relay: false },
      { name: '4x50m Freestyle Relay', category: 'Open Boys', venue: 'Main 25m Pool', is_relay: true },
      { name: '4x50m Freestyle Relay', category: 'Open Girls', venue: 'Main 25m Pool', is_relay: true }
    ]
  }
];

export async function applyBlueprintToOrg(organizationId, blueprintId) {
  const bp = SCHOOL_BLUEPRINTS.find((b) => b.id === blueprintId);
  if (!bp) {
    throw new Error('Blueprint not found');
  }

  const currentSeason = await ensureCurrentSeason(organizationId);
  let sportsAdded = 0;
  let venuesAdded = 0;
  let eventsAdded = 0;

  const sportIdMap = new Map();
  for (const sp of bp.sports) {
    const res = await query(
      `INSERT INTO sports (organization_id, name, scoring_type, scoring_system, win_points, draw_points)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (organization_id, name) DO UPDATE SET scoring_type = sports.scoring_type
       RETURNING id, (xmax = 0) AS inserted`,
      [organizationId, sp.name, sp.scoring_type, sp.scoring_system, sp.win_points, sp.draw_points]
    );
    sportIdMap.set(sp.name, res.rows[0].id);
    if (res.rows[0].inserted) sportsAdded++;
  }

  const venueIdMap = new Map();
  for (const v of bp.venues) {
    const res = await query(
      `INSERT INTO venues (organization_id, name, type)
       VALUES ($1, $2, $3)
       ON CONFLICT (organization_id, name) DO UPDATE SET type = venues.type
       RETURNING id, (xmax = 0) AS inserted`,
      [organizationId, v.name, v.type]
    );
    venueIdMap.set(v.name, res.rows[0].id);
    if (res.rows[0].inserted) venuesAdded++;
  }

  const primarySportId = sportIdMap.values().next().value || null;
  for (const ev of bp.athleticsEvents) {
    if (!primarySportId) continue;
    const venueId = venueIdMap.get(ev.venue) || null;
    const exists = await query(
      `SELECT id FROM athletics_events
       WHERE organization_id = $1 AND LOWER(name) = LOWER($2)
         AND LOWER(COALESCE(category, '')) = LOWER($3)
         AND COALESCE(is_archived, FALSE) = FALSE
       LIMIT 1`,
      [organizationId, ev.name, ev.category || '']
    );
    if (exists.rows.length === 0) {
      await query(
        `INSERT INTO athletics_events (organization_id, sport_id, venue_id, season_id, name, category, status, is_relay)
         VALUES ($1, $2, $3, $4, $5, $6, 'upcoming', $7)`,
        [organizationId, primarySportId, venueId, currentSeason.id, ev.name, ev.category, Boolean(ev.is_relay)]
      );
      eventsAdded++;
    }
  }

  return {
    blueprint: bp.name,
    sports_added: sportsAdded,
    venues_added: venuesAdded,
    events_added: eventsAdded
  };
}
