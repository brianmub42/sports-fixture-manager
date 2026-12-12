// Helper script to verify custom report preview endpoints on production
async function verifyReports() {
  for (const slug of ['eland-oak-1', 'demo-tournament']) {
    console.log(`\n=== Testing workspace: ${slug} ===`);
    const tmplRes = await fetch('https://fixturegrid.co.zw/api/reports/templates', {
      headers: { 'X-Organization-Slug': slug }
    });
    const tmpls = await tmplRes.json();
    console.log(`Templates count (${slug}):`, tmpls.length, tmpls.map(t => `${t.id}: ${t.name} [${t.data_source}]`));

    for (const ds of ['placement_events', 'match_fixtures', 'standings_medals', 'rosters_athletes']) {
      const prevRes = await fetch('https://fixturegrid.co.zw/api/reports/preview', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Organization-Slug': slug
        },
        body: JSON.stringify({
          dataSource: ds,
          columns: [
            { key: 'athlete_name' },
            { key: 'team_name' },
            { key: 'gender' },
            { key: 'age_category' },
            { key: 'total_events' }
          ],
          groupBy: 'gender',
          filters: { status: 'all', gender: 'all', ageCategory: 'all', sportId: 'all', teamId: 'all' }
        })
      });
      const prev = await prevRes.json();
      console.log(`  [${ds}] totalCount: ${prev.totalCount}, sample row:`, prev.rows?.[0]);
    }
  }
}

verifyReports().catch(console.error);
