/**
 * School Health Score & Onboarding Readiness Engine
 * Computes live SaaS customer-success metrics for each school workspace.
 */

export function computeSchoolHealth(org) {
  const teamsCount = Number(org.teams_count || 0);
  const sportsCount = Number(org.sports_count || 0);
  const venuesCount = Number(org.venues_count || 0);
  const staffCount = Number(org.staff_count || 0);
  const fixturesCount = Number(org.fixtures_count || 0);
  const completedFixturesCount = Number(org.completed_fixtures_count || 0);
  const athleticsCount = Number(org.athletics_count || 0);
  const completedAthleticsCount = Number(org.completed_athletics_count || 0);

  const steps = [
    { key: 'teams_configured', label: 'Houses / Teams Added (2+)', done: teamsCount >= 2 },
    { key: 'sports_configured', label: 'Sports Configured', done: sportsCount >= 1 },
    { key: 'venues_configured', label: 'Venues Set Up', done: venuesCount >= 1 },
    { key: 'staff_assigned', label: 'Staff / Scorekeeper Assigned', done: staffCount >= 1 },
    { key: 'fixtures_scheduled', label: 'Fixtures or Events Scheduled', done: (fixturesCount + athleticsCount) >= 1 },
    { key: 'first_score_logged', label: 'First Result Recorded', done: (completedFixturesCount + completedAthleticsCount) >= 1 }
  ];

  const completedSteps = steps.filter((s) => s.done).length;
  const onboardingPercent = Math.round((completedSteps / steps.length) * 100);

  // Days remaining on subscription
  const now = new Date();
  const expiresAt = org.term_expires_at ? new Date(org.term_expires_at) : null;
  const daysRemaining = expiresAt ? Math.ceil((expiresAt - now) / (1000 * 60 * 60 * 24)) : null;

  let renewalUrgency = 'healthy';
  if (org.subscription_status === 'suspended' || (daysRemaining !== null && daysRemaining <= 0)) {
    renewalUrgency = 'expired';
  } else if (daysRemaining !== null && daysRemaining <= 7) {
    renewalUrgency = 'critical_7d';
  } else if (daysRemaining !== null && daysRemaining <= 30) {
    renewalUrgency = 'upcoming_30d';
  }

  // 1. Onboarding component (0 - 25)
  const onboardingScore = Math.round((onboardingPercent / 100) * 25);

  // 2. Subscription / Billing health component (0 - 25)
  let billingScore = 0;
  if (org.subscription_status === 'active') {
    billingScore = daysRemaining !== null && daysRemaining <= 14 ? 16 : 25;
  } else if (org.subscription_status === 'pending_verification') {
    billingScore = 15;
  } else if (org.subscription_status === 'grace_period') {
    billingScore = 8;
  }

  // 3. Operational engagement component (0 - 25)
  const totalScheduled = fixturesCount + athleticsCount;
  const totalCompleted = completedFixturesCount + completedAthleticsCount;
  let engagementScore = 0;
  if (totalScheduled > 0) {
    const completionRatio = totalCompleted / totalScheduled;
    engagementScore = Math.min(25, Math.round(10 + completionRatio * 15));
  } else if (teamsCount > 0 || sportsCount > 0) {
    engagementScore = 6;
  }

  // 4. Recency component (0 - 25)
  const lastLogin = org.last_user_login_at ? new Date(org.last_user_login_at) : null;
  const lastScore = org.last_score_at ? new Date(org.last_score_at) : null;
  const lastActivityDate = lastLogin && lastScore
    ? (lastLogin > lastScore ? lastLogin : lastScore)
    : (lastLogin || lastScore);

  let daysSinceActivity = null;
  let recencyScore = 0;
  if (lastActivityDate) {
    daysSinceActivity = Math.max(0, Math.floor((now - lastActivityDate) / (1000 * 60 * 60 * 24)));
    if (daysSinceActivity <= 7) recencyScore = 25;
    else if (daysSinceActivity <= 30) recencyScore = 18;
    else if (daysSinceActivity <= 60) recencyScore = 10;
    else recencyScore = 3;
  }

  const healthScore = Math.min(100, Math.max(0, onboardingScore + billingScore + engagementScore + recencyScore));

  let healthTier = 'healthy';
  if (org.archive_mode) {
    healthTier = 'off_season';
  } else if (org.subscription_status === 'deactivated') {
    healthTier = 'dormant';
  } else if (healthScore >= 70) {
    healthTier = 'healthy';
  } else if (healthScore >= 40) {
    healthTier = 'attention';
  } else {
    healthTier = 'at_risk';
  }

  return {
    health_score: healthScore,
    health_tier: healthTier,
    days_remaining: daysRemaining,
    renewal_urgency: renewalUrgency,
    last_activity_at: lastActivityDate ? lastActivityDate.toISOString() : null,
    days_since_activity: daysSinceActivity,
    onboarding: {
      completed_count: completedSteps,
      total_count: steps.length,
      percent: onboardingPercent,
      steps
    },
    score_breakdown: {
      onboarding: onboardingScore,
      billing: billingScore,
      engagement: engagementScore,
      recency: recencyScore
    }
  };
}
