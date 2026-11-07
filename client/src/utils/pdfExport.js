import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  buildSportStandingsTable,
  cleanPlacementEventName,
  exportPlacementResultsLedgerCSV,
  exportPlacementResultsLedgerPDF,
  isHeadToHeadMatchFixture,
  resolveSportScoringMode
} from './tournamentReports.js';
import { hasRecordedMatchScore, formatMatchScoreInline } from './sportScoringUtils.js';

// Helper to instantiate jsPDF safely across bundler variations
const createPdf = () => {
  if (typeof jsPDF === 'function') {
    return new jsPDF();
  }
  if (jsPDF && typeof jsPDF.default === 'function') {
    return new jsPDF.default();
  }
  return new jsPDF();
};

const setupPdfDoc = (orgName, eventTitle, reportTitle) => {
  const doc = createPdf();
  const today = new Date().toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });

  // Header Title
  doc.setFontSize(18);
  doc.setTextColor(30, 41, 59); // Slate-800
  doc.text(orgName || 'Sports Manager', 14, 15);

  doc.setFontSize(13);
  doc.setTextColor(100, 116, 139); // Slate-500
  doc.text(eventTitle || 'Tournament Event', 14, 23);

  // Report Title and Date
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42); // Slate-900
  doc.text(reportTitle, 14, 32);

  doc.setFontSize(9);
  doc.setTextColor(148, 163, 184); // Slate-400
  doc.text(`Generated: ${today}`, 196, 32, { align: 'right' });

  return doc;
};

// Safe wrapper for autoTable
const renderTable = (doc, options) => {
  if (typeof autoTable === 'function') {
    autoTable(doc, options);
  } else if (autoTable && typeof autoTable.default === 'function') {
    autoTable.default(doc, options);
  } else if (typeof doc.autoTable === 'function') {
    doc.autoTable(options);
  } else {
    throw new Error('AutoTable plugin could not be initialized');
  }
};

export const exportFixturesToPDF = (fixtures, settings) => {
  if (!fixtures || fixtures.length === 0) {
    alert('No fixtures available to export.');
    return;
  }

  try {
    const isPlacementRow = (f) =>
      resolveSportScoringMode({ scoring_type: f?.scoring_type, scoring_system: f?.scoring_system, name: f?.sport_name || f?.sport || '' }) === 'placement' ||
      !isHeadToHeadMatchFixture(f);

    const allPlacement = fixtures.every(isPlacementRow);
    const anyPlacement = fixtures.some(isPlacementRow);

    // Pure placement meet/gala: use the dedicated chronological Event Results & Podium Summary report
    if (allPlacement) {
      exportPlacementResultsLedgerPDF({ events: fixtures, settings, includeAll: true });
      return;
    }

    const reportTitle = anyPlacement
      ? 'Official Tournament Schedule & Results'
      : 'Match Fixtures & Official Schedule';

    const doc = setupPdfDoc(settings?.org_name, settings?.event_title, reportTitle);

    const tableColumn = ['#', 'Round / Cat', 'Date / Time', 'Sport', 'Venue', anyPlacement ? 'Matchup / Event' : 'Matchup', anyPlacement ? 'Score / Placements' : 'Score', 'Status'];
    const tableRows = [];

    fixtures.forEach((fixture, index) => {
      let formattedTime = 'TBA';
      if (fixture.scheduled_at) {
        try {
          const d = new Date(fixture.scheduled_at);
          formattedTime = d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' +
            d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        } catch {
          formattedTime = String(fixture.scheduled_at).substring(0, 16);
        }
      } else if (fixture.time) {
        formattedTime = String(fixture.time);
      }

      const round = fixture.round || `R${index + 1}`;
      const sport = fixture.sport_name || fixture.sport || 'General';
      const venue = fixture.venue_name || fixture.venue || 'TBA';
      const placementItem = isPlacementRow(fixture);

      let matchup;
      let score;
      if (placementItem) {
        matchup = cleanPlacementEventName(fixture.event_name || fixture.team_a_name || fixture.name || 'Event', round);
        score = fixture.status === 'completed'
          ? (fixture.team_b_name || 'Completed')
          : 'Scheduled';
      } else {
        matchup = `${fixture.team_a_name || fixture.team_a || 'TBD'} vs ${fixture.team_b_name || fixture.team_b || 'TBD'}`;
        score = hasRecordedMatchScore(fixture)
          ? formatMatchScoreInline(fixture)
          : '—';
      }

      const status = (fixture.status || 'upcoming').toUpperCase();

      tableRows.push([index + 1, round, formattedTime, sport, venue, matchup, score, status]);
    });

    renderTable(doc, {
      head: [tableColumn],
      body: tableRows,
      startY: 37,
      theme: 'grid',
      headStyles: {
        fillColor: [37, 99, 235], // Blue-600
        textColor: [255, 255, 255],
        fontSize: 8.5,
        fontStyle: 'bold'
      },
      styles: {
        fontSize: 8,
        cellPadding: 2.3
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252] // Slate-50
      }
    });

    const filename = `${(settings?.org_name || 'fixtures').toLowerCase().replace(/\s+/g, '_')}_schedule.pdf`;
    doc.save(filename);
  } catch (err) {
    console.error('Failed to export PDF:', err);
    alert('Failed to generate PDF: ' + (err.message || 'Unknown error'));
  }
};

export const exportFixturesToCSV = (fixtures, settings) => {
  if (!fixtures || fixtures.length === 0) {
    alert('No fixtures available to export.');
    return;
  }

  try {
    const isPlacementRow = (f) =>
      resolveSportScoringMode({ scoring_type: f?.scoring_type, scoring_system: f?.scoring_system, name: f?.sport_name || f?.sport || '' }) === 'placement' ||
      !isHeadToHeadMatchFixture(f);
    const allPlacement = fixtures.every(isPlacementRow);
    if (allPlacement) {
      exportPlacementResultsLedgerCSV({ events: fixtures });
      return;
    }

    const headers = ['#', 'Round', 'Scheduled Time', 'Sport', 'Venue', 'Team A / Event', 'Team B / Podium', 'Score A', 'Score B', 'Status'];

    const rows = fixtures.map((f, i) => {
      let timeStr = f.scheduled_at ? new Date(f.scheduled_at).toLocaleString() : (f.time || '');
      return [
        i + 1,
        `"${f.round || ''}"`,
        `"${timeStr}"`,
        `"${f.sport_name || f.sport || ''}"`,
        `"${f.venue_name || f.venue || ''}"`,
        `"${f.team_a_name || f.team_a || ''}"`,
        `"${f.team_b_name || f.team_b || ''}"`,
        f.score_a !== null && f.score_a !== undefined ? f.score_a : '',
        f.score_b !== null && f.score_b !== undefined ? f.score_b : '',
        `"${f.status || 'upcoming'}"`
      ].join(',');
    });

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    const filename = `${(settings?.org_name || 'fixtures').toLowerCase().replace(/\s+/g, '_')}_schedule.csv`;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } catch (err) {
    console.error('Failed to export CSV:', err);
    alert('Failed to export CSV: ' + err.message);
  }
};

export const exportStandingsToPDF = (standings, settings, currentSport, sportObj = null) => {
  if (!standings || standings.length === 0) {
    alert('No standings available to export.');
    return;
  }

  try {
    const tableConfig = buildSportStandingsTable({
      sportName: currentSport || sportObj?.name || 'Standings',
      scoring_type: sportObj?.scoring_type,
      scoring_system: sportObj?.scoring_system,
      sport: sportObj,
      standings
    });

    const isPlacement = tableConfig.mode === 'placement';
    const sportName = currentSport
      ? `${currentSport} ${isPlacement ? 'Medal Standings' : 'Standings'}`
      : 'Overall Standings';
    const doc = setupPdfDoc(settings?.org_name, settings?.event_title, sportName);

    renderTable(doc, {
      head: [tableConfig.headers],
      body: tableConfig.rows,
      foot: tableConfig.foot,
      showFoot: 'lastPage',
      startY: 37,
      theme: 'striped',
      headStyles: {
        fillColor: [147, 51, 234], // Purple-600
        textColor: [255, 255, 255],
        fontSize: 7.5,
        fontStyle: 'bold'
      },
      footStyles: {
        fillColor: [226, 232, 240],
        textColor: [15, 23, 42],
        fontSize: 7.5,
        fontStyle: 'bold'
      },
      styles: {
        fontSize: 7.5,
        cellPadding: 2.1
      },
      columnStyles: tableConfig.columnStyles
    });

    const filename = `${(currentSport || 'tournament').toLowerCase().replace(/\s+/g, '_')}_standings.pdf`;
    doc.save(filename);
  } catch (err) {
    console.error('Failed to export Standings PDF:', err);
    alert('Failed to generate Standings PDF: ' + (err.message || 'Unknown error'));
  }
};
