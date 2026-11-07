import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { downloadCSV } from './tournamentReports.js';

// Safe instantiation of jsPDF
const createPdf = (orientation = 'portrait', pageSize = 'a4') => {
  if (typeof jsPDF === 'function') {
    return new jsPDF(orientation, 'mm', pageSize);
  }
  if (jsPDF && typeof jsPDF.default === 'function') {
    return new jsPDF.default(orientation, 'mm', pageSize);
  }
  return new jsPDF(orientation, 'mm', pageSize);
};

// Safe autoTable runner
const runAutoTable = (doc, options) => {
  if (typeof autoTable === 'function') {
    autoTable(doc, options);
  } else if (autoTable && typeof autoTable.default === 'function') {
    autoTable.default(doc, options);
  } else if (typeof doc.autoTable === 'function') {
    doc.autoTable(options);
  } else {
    throw new Error('autoTable plugin unavailable');
  }
};

// Domain column definitions with defaults
export const REPORT_DOMAINS = [
  {
    id: 'placement_events',
    label: 'Heats, Galas & Placement Events',
    description: 'Lane sheets, timekeeper cards, race heats, field attempts, and individual event results.',
    defaultOrientation: 'landscape',
    availableColumns: [
      { key: 'event_number', label: 'Event #', defaultWidth: 15, align: 'center' },
      { key: 'event_name', label: 'Event / Discipline', defaultWidth: 40, align: 'left' },
      { key: 'sport_name', label: 'Sport', defaultWidth: 25, align: 'left' },
      { key: 'gender', label: 'Gender', defaultWidth: 16, align: 'center' },
      { key: 'age_category', label: 'Age Category', defaultWidth: 20, align: 'center' },
      { key: 'round', label: 'Round', defaultWidth: 18, align: 'center' },
      { key: 'lane_number', label: 'Lane / Pos', defaultWidth: 14, align: 'center' },
      { key: 'athlete_name', label: 'Athlete / Relay Squad', defaultWidth: 38, align: 'left' },
      { key: 'team_name', label: 'House / Team', defaultWidth: 28, align: 'left' },
      { key: 'seed_time', label: 'Seed Time / Mark', defaultWidth: 20, align: 'center' },
      { key: 'official_time', label: 'Official Time / Dist', defaultWidth: 25, align: 'center' },
      { key: 'place_rank', label: 'Place', defaultWidth: 15, align: 'center' },
      { key: 'points', label: 'Points', defaultWidth: 15, align: 'right' },
      { key: 'status', label: 'Status', defaultWidth: 20, align: 'center' },
      { key: 'venue_name', label: 'Venue / Pool', defaultWidth: 25, align: 'left' },
      { key: 'judge_initials', label: 'Judge Initials', defaultWidth: 20, align: 'center' }
    ],
    groupingOptions: [
      { id: 'none', label: 'No Grouping (Flat Table)' },
      { id: 'event_name', label: 'Group by Event Name' },
      { id: 'team_name', label: 'Group by House / Team' },
      { id: 'age_category', label: 'Group by Age Category' },
      { id: 'gender', label: 'Group by Gender' }
    ]
  },
  {
    id: 'match_fixtures',
    label: 'Match Fixtures & Pitch Schedules',
    description: 'Head-to-head fixtures, referee schedules, court rotations, and league match outcomes.',
    defaultOrientation: 'portrait',
    availableColumns: [
      { key: 'fixture_id', label: 'Match #', defaultWidth: 15, align: 'center' },
      { key: 'sport_name', label: 'Sport', defaultWidth: 25, align: 'left' },
      { key: 'scheduled_date', label: 'Date', defaultWidth: 22, align: 'center' },
      { key: 'scheduled_time', label: 'Time', defaultWidth: 18, align: 'center' },
      { key: 'venue_name', label: 'Pitch / Court', defaultWidth: 30, align: 'left' },
      { key: 'round', label: 'Round / Pool', defaultWidth: 20, align: 'center' },
      { key: 'age_group', label: 'Age Group', defaultWidth: 20, align: 'center' },
      { key: 'team_a_name', label: 'Team A (Home)', defaultWidth: 35, align: 'left' },
      { key: 'score', label: 'Score / Result', defaultWidth: 22, align: 'center' },
      { key: 'team_b_name', label: 'Team B (Away)', defaultWidth: 35, align: 'left' },
      { key: 'status', label: 'Status', defaultWidth: 20, align: 'center' },
      { key: 'winner', label: 'Winner', defaultWidth: 30, align: 'left' }
    ],
    groupingOptions: [
      { id: 'none', label: 'No Grouping (Flat Table)' },
      { id: 'sport_name', label: 'Group by Sport' },
      { id: 'venue_name', label: 'Group by Pitch / Court' },
      { id: 'round', label: 'Group by Round' },
      { id: 'scheduled_date', label: 'Group by Date' }
    ]
  },
  {
    id: 'standings_medals',
    label: 'Championship Standings & Medal Tables',
    description: 'Multi-sport aggregated standings, overall medal rankings, and points breakdown.',
    defaultOrientation: 'portrait',
    availableColumns: [
      { key: 'position_rank', label: 'Rank', defaultWidth: 14, align: 'center' },
      { key: 'team_name', label: 'House / Team', defaultWidth: 45, align: 'left' },
      { key: 'sport_name', label: 'Sport / Division', defaultWidth: 30, align: 'left' },
      { key: 'played', label: 'Played (P)', defaultWidth: 16, align: 'center' },
      { key: 'won', label: 'Won (W)', defaultWidth: 16, align: 'center' },
      { key: 'drawn', label: 'Drawn (D)', defaultWidth: 16, align: 'center' },
      { key: 'lost', label: 'Lost (L)', defaultWidth: 16, align: 'center' },
      { key: 'gold_count', label: 'Gold (1st)', defaultWidth: 18, align: 'center' },
      { key: 'silver_count', label: 'Silver (2nd)', defaultWidth: 18, align: 'center' },
      { key: 'bronze_count', label: 'Bronze (3rd)', defaultWidth: 18, align: 'center' },
      { key: 'total_medals', label: 'Total Medals', defaultWidth: 22, align: 'center' },
      { key: 'total_points', label: 'Total Points', defaultWidth: 22, align: 'right' }
    ],
    groupingOptions: [
      { id: 'none', label: 'No Grouping (Single Aggregate Table)' },
      { id: 'sport_name', label: 'Group by Sport / Discipline' }
    ]
  },
  {
    id: 'rosters_athletes',
    label: 'Athlete Rosters & Delegation Entries',
    description: 'Master list of competitors, bib numbers, house registrations, and entered disciplines.',
    defaultOrientation: 'portrait',
    availableColumns: [
      { key: 'bib_number', label: 'Bib / ID', defaultWidth: 18, align: 'center' },
      { key: 'athlete_name', label: 'Athlete Name', defaultWidth: 40, align: 'left' },
      { key: 'team_name', label: 'House / Team', defaultWidth: 30, align: 'left' },
      { key: 'gender', label: 'Gender', defaultWidth: 16, align: 'center' },
      { key: 'age_category', label: 'Age Group', defaultWidth: 20, align: 'center' },
      { key: 'registered_events', label: 'Entered Disciplines', defaultWidth: 50, align: 'left' },
      { key: 'total_events', label: 'Event Count', defaultWidth: 18, align: 'center' },
      { key: 'best_place', label: 'Best Finish', defaultWidth: 18, align: 'center' }
    ],
    groupingOptions: [
      { id: 'none', label: 'No Grouping (Alphabetical Roster)' },
      { id: 'team_name', label: 'Group by House / Team' },
      { id: 'age_category', label: 'Group by Age Group' },
      { id: 'gender', label: 'Group by Gender' }
    ]
  }
];

/**
 * Generate and download a Custom Report in PDF format
 */
export function generateCustomReportPDF(template, rows = [], metadata = {}) {
  const config = template.config || {};
  const orientation = template.orientation || config.orientation || 'portrait';
  const pageSize = template.page_size || config.pageSize || 'a4';
  const density = config.density || 'standard';
  const title = config.title || template.name || 'Custom Report';
  const subtitle = config.subtitle || template.description || '';
  const eventTitle = metadata.eventTitle || 'Official Tournament Grid';
  const orgName = metadata.orgName || '';
  const showSignOff = config.showSignatureBlock ?? false;
  const signatureLabel = config.signatureLabel || 'Authorized Official Signature & Stamp';

  const doc = createPdf(orientation, pageSize);
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Typography & Density sizing
  const fontSizeMap = {
    compact: { body: 7.5, head: 8, padding: 1.8 },
    standard: { body: 8.5, head: 9, padding: 2.8 },
    spacious: { body: 9.5, head: 10, padding: 3.8 }
  };
  const sizes = fontSizeMap[density] || fontSizeMap.standard;

  // Selected Columns
  const activeCols = (config.columns && config.columns.length > 0)
    ? config.columns
    : [{ key: 'event_name', label: 'Event' }, { key: 'team_name', label: 'Team' }];

  const tableHeaders = activeCols.map(c => c.label || c.key);
  const columnStyles = {};
  activeCols.forEach((c, idx) => {
    columnStyles[idx] = {
      halign: c.align || 'left',
      cellWidth: c.width ? Number(c.width) : 'auto'
    };
  });

  // Header drawing function for each page
  const drawHeader = (data) => {
    // Top banner bar
    doc.setFillColor(15, 23, 42); // slate-900
    doc.rect(0, 0, pageWidth, 20, 'F');

    // Accent line
    doc.setFillColor(59, 130, 246); // blue-500
    doc.rect(0, 20, pageWidth, 1.5, 'F');

    // Header text
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(eventTitle.toUpperCase(), 14, 9);

    if (orgName) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(148, 163, 184); // slate-400
      doc.text(orgName, 14, 15);
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(248, 250, 252);
    doc.text(title, pageWidth - 14, 9, { align: 'right' });

    if (subtitle) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(148, 163, 184);
      doc.text(subtitle, pageWidth - 14, 15, { align: 'right' });
    }
  };

  // Grouping logic
  const groupBy = config.groupBy || 'none';
  const tableData = [];

  if (groupBy && groupBy !== 'none') {
    // Group rows by key
    const groups = {};
    rows.forEach(r => {
      const gVal = r[groupBy] || 'Uncategorized';
      if (!groups[gVal]) groups[gVal] = [];
      groups[gVal].push(r);
    });

    Object.entries(groups).forEach(([groupName, groupRows]) => {
      // Banner row spanning all columns
      const bannerRow = [
        {
          content: `${groupName.toUpperCase()} (${groupRows.length} ${groupRows.length === 1 ? 'Entry' : 'Entries'})`,
          colSpan: activeCols.length,
          styles: {
            fillColor: [241, 245, 249],
            textColor: [30, 41, 59],
            fontStyle: 'bold',
            halign: 'left',
            fontSize: sizes.body + 0.5
          }
        }
      ];
      tableData.push(bannerRow);

      // Add group rows
      groupRows.forEach(row => {
        tableData.push(activeCols.map(c => row[c.key] != null ? String(row[c.key]) : ''));
      });
    });
  } else {
    // Flat rows
    rows.forEach(row => {
      tableData.push(activeCols.map(c => row[c.key] != null ? String(row[c.key]) : ''));
    });
  }

  // Generate table
  runAutoTable(doc, {
    head: [tableHeaders],
    body: tableData,
    startY: 26,
    margin: { top: 26, right: 12, bottom: showSignOff ? 36 : 18, left: 12 },
    styles: {
      fontSize: sizes.body,
      cellPadding: sizes.padding,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.1
    },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontSize: sizes.head,
      fontStyle: 'bold',
      halign: 'center'
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    },
    columnStyles: columnStyles,
    didDrawPage: (data) => {
      drawHeader(data);

      // Footer
      const totalPages = doc.internal.getNumberOfPages();
      const currentPage = data.pageNumber;

      // Page numbers
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(148, 163, 184);
      doc.text(
        `Generated: ${new Date().toLocaleDateString()} ${new Date().toLocaleTimeString()} | Page ${currentPage} of ${totalPages}`,
        14,
        pageHeight - 8
      );
      doc.text(
        `FixtureGrid Official Tournament Protocol`,
        pageWidth - 14,
        pageHeight - 8,
        { align: 'right' }
      );
    }
  });

  // Append Signature Block if enabled on the last page
  if (showSignOff) {
    const finalY = doc.lastAutoTable ? doc.lastAutoTable.finalY + 8 : pageHeight - 30;
    
    // Check if enough space remains on page, otherwise add page
    let sigY = finalY;
    if (sigY + 22 > pageHeight - 12) {
      doc.addPage();
      drawHeader();
      sigY = 32;
    }

    doc.setDrawColor(148, 163, 184);
    doc.setLineDashPattern([1, 1], 0);

    // Left Signature
    doc.line(14, sigY + 12, 90, sigY + 12);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text(signatureLabel, 14, sigY + 16);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text('Date: ________________________', 14, sigY + 20);

    // Right Signature / Referee
    doc.line(pageWidth - 90, sigY + 12, pageWidth - 14, sigY + 12);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text('Chief Recording Judge / Scrutineer', pageWidth - 90, sigY + 16);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text('Date: ________________________', pageWidth - 90, sigY + 20);

    doc.setLineDashPattern([], 0); // reset pattern
  }

  const safeFilename = `${title.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${Date.now()}`;
  doc.save(`${safeFilename}.pdf`);
}

/**
 * Generate and download a Custom Report in CSV format
 */
export function generateCustomReportCSV(template, rows = []) {
  const config = template.config || {};
  const title = config.title || template.name || 'custom_report';
  const activeCols = (config.columns && config.columns.length > 0)
    ? config.columns
    : [{ key: 'event_name', label: 'Event' }, { key: 'team_name', label: 'Team' }];

  const headers = activeCols.map(c => c.label || c.key);
  const csvRows = rows.map(r => activeCols.map(c => r[c.key] != null ? String(r[c.key]) : ''));

  const safeFilename = `${title.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${Date.now()}`;
  downloadCSV(safeFilename, headers, csvRows);
}

