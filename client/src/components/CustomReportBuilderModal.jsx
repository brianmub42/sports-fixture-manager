import React, { useState, useEffect, useMemo } from 'react';
import {
  X, Check, ChevronRight, ChevronLeft, ArrowUp, ArrowDown,
  FileText, Sliders, Eye, Download, Save, Layers,
  Table, Star, Sparkles, AlertCircle, RefreshCw, CheckCircle2
} from 'lucide-react';
import {
  REPORT_DOMAINS,
  generateCustomReportPDF,
  generateCustomReportCSV,
  buildCustomReportRowsFromLocalData,
  parseCategoryMetaClient
} from '../utils/customReportEngine.js';
import { reportsApi } from '../api.js';

export default function CustomReportBuilderModal({
  isOpen,
  onClose,
  onSaved,
  initialTemplate = null,
  sports = [],
  teams = [],
  settings = {},
  localData = {}
}) {
  const [step, setStep] = useState(1);
  const [saving, setSaving] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewRows, setPreviewRows] = useState([]);
  const [previewTotal, setPreviewTotal] = useState(0);
  const [previewError, setPreviewError] = useState(null);

  // Template State
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [dataSource, setDataSource] = useState('placement_events');
  const [category, setCategory] = useState('custom');
  const [orientation, setOrientation] = useState('portrait');
  const [density, setDensity] = useState('standard');
  const [isFavorite, setIsFavorite] = useState(false);
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [showSignatureBlock, setShowSignatureBlock] = useState(false);
  const [signatureLabel, setSignatureLabel] = useState('Chief Timekeeper & Referee Signature');
  const [groupBy, setGroupBy] = useState('none');
  const [showSubtotals, setShowSubtotals] = useState(true);

  // Selected Columns & Order
  const [columns, setColumns] = useState([]);

  // Filters State
  const [filters, setFilters] = useState({
    sportId: 'all',
    status: 'all',
    gender: 'all',
    ageCategory: 'all',
    teamId: 'all',
    venueId: 'all'
  });

  // Current domain metadata
  const currentDomain = REPORT_DOMAINS.find(d => d.id === dataSource) || REPORT_DOMAINS[0];

  // Dynamically extract available age divisions from active tournament events + standard divisions
  const availableAgeDivisions = useMemo(() => {
    const set = new Set(['U9', 'U10', 'U11', 'U12', 'U13', 'U14', 'U15', 'U16', 'U17', 'U19', 'All Ages', 'Open']);
    (localData?.athleticsEvents || []).forEach(ev => {
      if (ev.category) {
        const { ageCategory } = parseCategoryMetaClient(ev.category);
        if (ageCategory) set.add(ageCategory);
      }
    });
    return Array.from(set);
  }, [localData?.athleticsEvents]);

  // Initialize or reset form
  useEffect(() => {
    if (initialTemplate) {
      setName(initialTemplate.name || '');
      setDescription(initialTemplate.description || '');
      setDataSource(initialTemplate.data_source || 'placement_events');
      setCategory(initialTemplate.category || 'custom');
      setOrientation(initialTemplate.orientation || 'portrait');
      setIsFavorite(Boolean(initialTemplate.is_favorite));

      const cfg = initialTemplate.config || {};
      setDensity(cfg.density || 'standard');
      const validCfgTitle = (cfg.title && cfg.title.trim().length > 1) ? cfg.title.trim() : '';
      setTitle(validCfgTitle || initialTemplate.name || '');
      setSubtitle(cfg.subtitle || initialTemplate.description || '');
      setShowSignatureBlock(Boolean(cfg.showSignatureBlock));
      setSignatureLabel(cfg.signatureLabel || 'Authorized Official Signature & Stamp');
      setGroupBy(cfg.groupBy || 'none');
      setShowSubtotals(cfg.showSubtotals ?? true);
      setFilters(cfg.filters || { sportId: 'all', status: 'all', gender: 'all', ageCategory: 'all', teamId: 'all', venueId: 'all' });

      if (cfg.columns && cfg.columns.length > 0) {
        setColumns(cfg.columns);
      } else {
        const dom = REPORT_DOMAINS.find(d => d.id === (initialTemplate.data_source || 'placement_events'));
        if (dom) {
          setColumns(dom.availableColumns.slice(0, 6).map(c => ({
            key: c.key,
            label: c.label,
            width: c.defaultWidth,
            align: c.align
          })));
        }
      }
    } else {
      // New template default
      setName('');
      setDescription('');
      setDataSource('placement_events');
      setCategory('custom');
      setOrientation(REPORT_DOMAINS[0].defaultOrientation || 'portrait');
      setDensity('standard');
      setIsFavorite(false);
      setTitle('');
      setSubtitle('');
      setShowSignatureBlock(false);
      setSignatureLabel('Chief Timekeeper & Referee Signature');
      setGroupBy('none');
      setShowSubtotals(true);
      setFilters({ sportId: 'all', status: 'all', gender: 'all', ageCategory: 'all', teamId: 'all', venueId: 'all' });
      setColumns(REPORT_DOMAINS[0].availableColumns.slice(0, 8).map(c => ({
        key: c.key,
        label: c.label,
        width: c.defaultWidth,
        align: c.align
      })));
    }
    setStep(1);
    setPreviewRows([]);
  }, [initialTemplate, isOpen]);

  // Handle Domain Change
  const handleDomainChange = (newDomainId) => {
    setDataSource(newDomainId);
    const newDomain = REPORT_DOMAINS.find(d => d.id === newDomainId);
    if (newDomain) {
      setOrientation(newDomain.defaultOrientation || 'portrait');
      // Set top 7 columns by default
      setColumns(newDomain.availableColumns.slice(0, 7).map(c => ({
        key: c.key,
        label: c.label,
        width: c.defaultWidth,
        align: c.align
      })));
      setGroupBy('none');
    }
  };

  // Toggle Column inclusion
  const toggleColumn = (colDef) => {
    const exists = columns.find(c => c.key === colDef.key);
    if (exists) {
      if (columns.length <= 1) {
        alert('You must have at least one column selected.');
        return;
      }
      setColumns(columns.filter(c => c.key !== colDef.key));
    } else {
      setColumns([...columns, {
        key: colDef.key,
        label: colDef.label,
        width: colDef.defaultWidth,
        align: colDef.align
      }]);
    }
  };

  // Move Column Up/Down
  const moveColumn = (index, direction) => {
    const newCols = [...columns];
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= newCols.length) return;
    const temp = newCols[index];
    newCols[index] = newCols[targetIdx];
    newCols[targetIdx] = temp;
    setColumns(newCols);
  };

  // Update Column label/align
  const updateColumnProp = (index, prop, value) => {
    const newCols = [...columns];
    newCols[index] = { ...newCols[index], [prop]: value };
    setColumns(newCols);
  };

  // Fetch Preview Data (with automatic local fallback)
  const fetchPreviewData = async () => {
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const res = await reportsApi.previewReport({
        dataSource,
        filters,
        columns,
        groupBy,
        limit: 500
      });
      let fetchedRows = res.data?.rows || [];
      if (fetchedRows.length === 0) {
        fetchedRows = buildCustomReportRowsFromLocalData({
          dataSource,
          filters,
          columns,
          groupBy,
          ...localData
        });
      }
      setPreviewRows(fetchedRows);
      setPreviewTotal(fetchedRows.length);
      return fetchedRows;
    } catch (err) {
      console.error('Failed to load report preview, falling back to local data:', err);
      const fallbackRows = buildCustomReportRowsFromLocalData({
        dataSource,
        filters,
        columns,
        groupBy,
        ...localData
      });
      setPreviewRows(fallbackRows);
      setPreviewTotal(fallbackRows.length);
      if (fallbackRows.length === 0) {
        setPreviewError(err.response?.data?.error || err.message || 'Failed to fetch live preview data');
      }
      return fallbackRows;
    } finally {
      setPreviewLoading(false);
    }
  };

  // Auto-fetch preview whenever modal is open and query parameters change
  useEffect(() => {
    if (isOpen) {
      fetchPreviewData();
    }
  }, [isOpen, step, dataSource, filters, groupBy, columns.length]);

  // Save Template Handler
  const handleSave = async () => {
    if (!name.trim()) {
      alert('Please provide a name for this custom report format.');
      setStep(1);
      return;
    }

    setSaving(true);
    try {
      const resolvedTitle = (title && title.trim().length > 1) ? title.trim() : name.trim();
      const payload = {
        name: name.trim(),
        description: description.trim() || null,
        category,
        data_source: dataSource,
        orientation,
        page_size: 'a4',
        is_favorite: isFavorite,
        config: {
          title: resolvedTitle,
          subtitle: subtitle.trim() || description.trim(),
          orientation,
          density,
          showSignatureBlock,
          signatureLabel,
          groupBy,
          showSubtotals,
          columns,
          filters
        }
      };

      if (initialTemplate?.id) {
        await reportsApi.updateTemplate(initialTemplate.id, payload);
      } else {
        await reportsApi.createTemplate(payload);
      }

      if (onSaved) onSaved();
      onClose();
    } catch (err) {
      console.error('Error saving report template:', err);
      alert('Failed to save report format: ' + (err.response?.data?.error || err.message));
    } finally {
      setSaving(false);
    }
  };

  // Export Sample PDF
  const handleExportPDF = async () => {
    let rowsToExport = previewRows;
    if (!rowsToExport || rowsToExport.length === 0) {
      rowsToExport = await fetchPreviewData();
    }
    const resolvedTitle = (title && title.trim().length > 1) ? title.trim() : (name.trim() || 'Official Custom Report');
    const templateObj = {
      name: name || 'Custom Report',
      description,
      orientation,
      config: {
        title: resolvedTitle,
        subtitle: subtitle || description || '',
        orientation,
        density,
        showSignatureBlock,
        signatureLabel,
        groupBy,
        showSubtotals,
        columns,
        filters
      }
    };
    generateCustomReportPDF(templateObj, rowsToExport, {
      eventTitle: settings?.event_title || 'Official Tournament Grid',
      orgName: settings?.org_name || ''
    });
  };

  // Export Sample CSV
  const handleExportCSV = async () => {
    let rowsToExport = previewRows;
    if (!rowsToExport || rowsToExport.length === 0) {
      rowsToExport = await fetchPreviewData();
    }
    const resolvedTitle = (title && title.trim().length > 1) ? title.trim() : (name.trim() || 'Custom Report');
    const templateObj = {
      name: name || 'Custom Report',
      config: { title: resolvedTitle, columns }
    };
    generateCustomReportCSV(templateObj, rowsToExport);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-fade-in">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-5xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">

        {/* Modal Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600/30 border border-blue-500/40 flex items-center justify-center text-blue-400">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                {initialTemplate ? 'Edit Report Template' : 'Custom Report & Format Builder'}
                <span className="text-xs px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-300 border border-blue-400/30">
                  {currentDomain.label}
                </span>
              </h2>
              <p className="text-xs text-slate-400">
                Design bespoke report layouts, select custom fields, re-order columns, and save for recurring use.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Wizard Step Progress Tracker */}
        <div className="px-6 py-3 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
          {[
            { num: 1, label: '1. Domain & Name', icon: FileText },
            { num: 2, label: '2. Columns & Order', icon: Table },
            { num: 3, label: '3. Filters & Grouping', icon: Sliders },
            { num: 4, label: '4. Layout & Preview', icon: Eye }
          ].map((s) => {
            const Icon = s.icon;
            const isActive = step === s.num;
            const isDone = step > s.num;
            return (
              <button
                key={s.num}
                onClick={() => setStep(s.num)}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-lg font-medium transition-all ${isActive
                  ? 'bg-blue-600 text-white shadow-sm'
                  : isDone
                    ? 'text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-slate-700/50'
                    : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
                  }`}
              >
                {isDone ? <Check className="w-3.5 h-3.5 text-blue-500" /> : <Icon className="w-3.5 h-3.5" />}
                <span>{s.label}</span>
              </button>
            );
          })}
        </div>

        {/* Modal Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">

          {/* STEP 1: Data Domain & Template Identity */}
          {step === 1 && (
            <div className="space-y-6">
              <div>
                <label className="block text-sm font-bold text-slate-800 dark:text-slate-200 mb-2">
                  Select Data Source / Reporting Domain
                </label>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {REPORT_DOMAINS.map((domain) => {
                    const isSelected = dataSource === domain.id;
                    return (
                      <div
                        key={domain.id}
                        onClick={() => handleDomainChange(domain.id)}
                        className={`p-4 rounded-xl border-2 cursor-pointer transition-all ${isSelected
                          ? 'border-blue-500 bg-blue-50/50 dark:bg-blue-950/20 shadow-md'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-800/40'
                          }`}
                      >
                        <div className="flex items-start justify-between">
                          <div className="font-bold text-slate-900 dark:text-white text-sm">
                            {domain.label}
                          </div>
                          {isSelected && (
                            <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center">
                              <Check className="w-3 h-3" />
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                          {domain.description}
                        </p>
                        <div className="mt-2 flex items-center gap-2">
                          <span className="text-[10px] uppercase font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            {domain.availableColumns.length} Available Columns
                          </span>
                          <span className="text-[10px] uppercase font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            Default: {domain.defaultOrientation}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Template Name & Details */}
              <div className="bg-slate-50 dark:bg-slate-800/50 p-5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-4">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Template Identity & Metadata
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Report Format Name *
                    </label>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => {
                        setName(e.target.value);
                        setTitle(e.target.value);
                      }}
                      placeholder="e.g. 50m Freestyle Heat Recording Sheet"
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Folder / Category
                    </label>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
                    >
                      <option value="custom">Custom Format</option>
                      <option value="gala">Galas & Aquatics</option>
                      <option value="athletics">Track & Field</option>
                      <option value="fixtures">Matches & Fixtures</option>
                      <option value="awards">Ceremonies & Awards</option>
                      <option value="dossier">House & Team Dossiers</option>
                    </select>
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Description / Usage Instructions
                    </label>
                    <input
                      type="text"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="e.g. Distributed to lane timekeepers and finish judges prior to Session 1 heats."
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <input
                    type="checkbox"
                    id="favToggle"
                    checked={isFavorite}
                    onChange={(e) => setIsFavorite(e.target.checked)}
                    className="w-4 h-4 text-blue-600 rounded border-slate-300 focus:ring-blue-500 cursor-pointer"
                  />
                  <label htmlFor="favToggle" className="text-xs font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1.5 cursor-pointer">
                    <Star className={`w-3.5 h-3.5 ${isFavorite ? 'text-amber-500 fill-amber-500' : 'text-slate-400'}`} />
                    Pin to quick-export favorites tab
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* STEP 2: Columns Selection & Customization */}
          {step === 2 && (
            <div className="space-y-6">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1">
                  Selected Columns & Ordering ({columns.length} active)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
                  Re-order columns using the arrows, customize column labels for printed headers, and set alignment.
                </p>

                {/* Ordered Columns List */}
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden divide-y divide-slate-200 dark:divide-slate-800">
                  {columns.map((col, index) => (
                    <div key={col.key} className="p-3 bg-white dark:bg-slate-900/80 flex items-center gap-3">
                      {/* Move controls */}
                      <div className="flex flex-col gap-1">
                        <button
                          disabled={index === 0}
                          onClick={() => moveColumn(index, -1)}
                          className="p-1 text-slate-400 hover:text-blue-500 disabled:opacity-20 transition-colors"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          disabled={index === columns.length - 1}
                          onClick={() => moveColumn(index, 1)}
                          className="p-1 text-slate-400 hover:text-blue-500 disabled:opacity-20 transition-colors"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Index badge */}
                      <span className="w-6 h-6 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold flex items-center justify-center">
                        {index + 1}
                      </span>

                      {/* Header input */}
                      <div className="flex-1">
                        <input
                          type="text"
                          value={col.label}
                          onChange={(e) => updateColumnProp(index, 'label', e.target.value)}
                          placeholder="Header Label"
                          className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md font-semibold text-slate-800 dark:text-slate-200 outline-none focus:ring-1 focus:ring-blue-500"
                        />
                        <span className="text-[10px] text-slate-400 font-mono">key: {col.key}</span>
                      </div>

                      {/* Alignment */}
                      <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
                        {['left', 'center', 'right'].map((align) => (
                          <button
                            key={align}
                            onClick={() => updateColumnProp(index, 'align', align)}
                            className={`px-2 py-1 text-[11px] font-semibold rounded capitalize ${col.align === align
                              ? 'bg-white dark:bg-slate-900 text-blue-600 shadow-xs'
                              : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
                              }`}
                          >
                            {align}
                          </button>
                        ))}
                      </div>

                      {/* Remove column */}
                      <button
                        onClick={() => toggleColumn(col)}
                        className="p-1.5 text-slate-400 hover:text-red-500 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/20 transition-colors"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Available Columns Pool */}
              <div>
                <h4 className="text-xs font-bold uppercase text-slate-500 tracking-wider mb-2">
                  Add More Columns from {currentDomain.label}
                </h4>
                <div className="flex flex-wrap gap-2">
                  {currentDomain.availableColumns.map((colDef) => {
                    const isSelected = columns.some(c => c.key === colDef.key);
                    return (
                      <button
                        key={colDef.key}
                        onClick={() => toggleColumn(colDef)}
                        className={`text-xs px-3 py-1.5 rounded-lg border font-medium flex items-center gap-1.5 transition-all ${isSelected
                          ? 'bg-blue-50 border-blue-400 text-blue-700 dark:bg-blue-950/40 dark:border-blue-600 dark:text-blue-300'
                          : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-blue-400'
                          }`}
                      >
                        {isSelected ? <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" /> : <span className="text-slate-400">+</span>}
                        <span>{colDef.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: Multi-Criteria Filters & Grouping */}
          {step === 3 && (
            <div className="space-y-6">
              {/* Grouping */}
              <div className="bg-slate-50 dark:bg-slate-800/50 p-5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-4">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Layers className="w-4 h-4 text-blue-500" />
                  Table Grouping & Section Breaks
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Organize report rows into sections with banner headers (e.g. group all lanes by Race Event, or all athletes by House).
                </p>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Group Rows By
                    </label>
                    <select
                      value={groupBy}
                      onChange={(e) => setGroupBy(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
                    >
                      {currentDomain.groupingOptions.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-2 pt-6">
                    <input
                      type="checkbox"
                      id="subtotalsToggle"
                      checked={showSubtotals}
                      onChange={(e) => setShowSubtotals(e.target.checked)}
                      className="w-4 h-4 text-blue-600 rounded border-slate-300 focus:ring-blue-500 cursor-pointer"
                    />
                    <label htmlFor="subtotalsToggle" className="text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                      Show participant count / entry tally on group headers
                    </label>
                  </div>
                </div>
              </div>

              {/* Filters */}
              <div className="bg-slate-50 dark:bg-slate-800/50 p-5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-4">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-blue-500" />
                  Data Scope & Query Filters
                </h3>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {/* Sport Filter */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Sport Discipline
                    </label>
                    <select
                      value={filters.sportId || 'all'}
                      onChange={(e) => setFilters({ ...filters, sportId: e.target.value })}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg outline-none"
                    >
                      <option value="all">All Sports</option>
                      {sports.map((sp) => (
                        <option key={sp.id} value={sp.id}>
                          {sp.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Status Filter */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Event / Match Status
                    </label>
                    <select
                      value={filters.status || 'all'}
                      onChange={(e) => setFilters({ ...filters, status: e.target.value })}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg outline-none"
                    >
                      <option value="all">All Statuses (Scheduled & Completed)</option>
                      <option value="completed">Completed / Scored Only</option>
                      <option value="scheduled">Scheduled / Ready Only</option>
                      <option value="in_progress">In Progress</option>
                    </select>
                  </div>

                  {/* Gender Filter */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Gender Category
                    </label>
                    <select
                      value={filters.gender || 'all'}
                      onChange={(e) => setFilters({ ...filters, gender: e.target.value })}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg outline-none"
                    >
                      <option value="all">All Genders</option>
                      <option value="boys">Boys / Male</option>
                      <option value="girls">Girls / Female</option>
                      <option value="mixed">Mixed / Co-ed</option>
                    </select>
                  </div>

                  {/* Team / House Filter */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      House / Team Delegation
                    </label>
                    <select
                      value={filters.teamId || 'all'}
                      onChange={(e) => setFilters({ ...filters, teamId: e.target.value })}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg outline-none"
                    >
                      <option value="all">All Houses & Teams</option>
                      {teams.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.code})
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Age Category Filter */}
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Age Division
                    </label>
                    <select
                      value={filters.ageCategory || 'all'}
                      onChange={(e) => setFilters({ ...filters, ageCategory: e.target.value })}
                      className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg outline-none"
                    >
                      <option value="all">All Age Divisions</option>
                      {availableAgeDivisions.map((div) => (
                        <option key={div} value={div}>
                          {div}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* STEP 4: Layout & Finishing & Live Preview */}
          {step === 4 && (
            <div className="space-y-6">
              {/* Document Header & Signature Settings */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                  <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                    Page Layout & Density
                  </h4>
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Page Orientation
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setOrientation('portrait')}
                          className={`px-3 py-2 rounded-lg border text-xs font-semibold flex items-center justify-center gap-2 ${orientation === 'portrait'
                            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                            }`}
                        >
                          <FileText className="w-3.5 h-3.5" />
                          Portrait (A4)
                        </button>
                        <button
                          type="button"
                          onClick={() => setOrientation('landscape')}
                          className={`px-3 py-2 rounded-lg border text-xs font-semibold flex items-center justify-center gap-2 ${orientation === 'landscape'
                            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                            }`}
                        >
                          <FileText className="w-3.5 h-3.5 rotate-90" />
                          Landscape (A4)
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Row Padding & Spacing
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        {['compact', 'standard', 'spacious'].map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => setDensity(d)}
                            className={`px-2 py-1.5 rounded-lg border text-xs font-semibold capitalize ${density === d
                              ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                              }`}
                          >
                            {d}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
                  <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                    Signatures & Headers
                  </h4>
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Document Subtitle
                      </label>
                      <input
                        type="text"
                        value={subtitle}
                        onChange={(e) => setSubtitle(e.target.value)}
                        placeholder="e.g. Official Heat Results Sheet"
                        className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg outline-none"
                      />
                    </div>

                    <div className="space-y-2 pt-1">
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          id="sigBlockToggle"
                          checked={showSignatureBlock}
                          onChange={(e) => setShowSignatureBlock(e.target.checked)}
                          className="w-4 h-4 text-blue-600 rounded border-slate-300 focus:ring-blue-500 cursor-pointer"
                        />
                        <label htmlFor="sigBlockToggle" className="text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                          Include Official Sign-off Signature Block
                        </label>
                      </div>

                      {showSignatureBlock && (
                        <input
                          type="text"
                          value={signatureLabel}
                          onChange={(e) => setSignatureLabel(e.target.value)}
                          placeholder="e.g. Chief Timekeeper & Referee Signature"
                          className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg outline-none"
                        />
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Live Preview Table */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">
                      Live Data Preview ({previewRows.length} matching rows)
                    </h4>
                    {previewLoading && <RefreshCw className="w-3.5 h-3.5 text-blue-500 animate-spin" />}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={fetchPreviewData}
                      className="px-2.5 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Refresh
                    </button>
                    <button
                      type="button"
                      onClick={handleExportPDF}
                      className="px-2.5 py-1 text-xs rounded bg-red-600 text-white font-semibold flex items-center gap-1 hover:bg-red-700 shadow-xs"
                    >
                      <Download className="w-3 h-3" />
                      Sample PDF
                    </button>
                    <button
                      type="button"
                      onClick={handleExportCSV}
                      className="px-2.5 py-1 text-xs rounded bg-emerald-600 text-white font-semibold flex items-center gap-1 hover:bg-emerald-700 shadow-xs"
                    >
                      <Download className="w-3 h-3" />
                      Sample CSV
                    </button>
                  </div>
                </div>

                {previewError && (
                  <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{previewError}</span>
                  </div>
                )}

                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto max-h-72">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-800 text-white sticky top-0">
                      <tr>
                        {columns.map((c) => (
                          <th
                            key={c.key}
                            style={{ textAlign: c.align || 'left' }}
                            className="px-3 py-2 font-bold whitespace-nowrap"
                          >
                            {c.label || c.key}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-slate-900">
                      {previewRows.length === 0 ? (
                        <tr>
                          <td colSpan={columns.length} className="px-4 py-8 text-center text-slate-400">
                            {previewLoading ? 'Loading preview rows...' : 'No data rows found matching current filters.'}
                          </td>
                        </tr>
                      ) : (
                        previewRows.slice(0, 30).map((row, rIdx) => (
                          <tr key={rIdx} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                            {columns.map((c) => (
                              <td
                                key={c.key}
                                style={{ textAlign: c.align || 'left' }}
                                className="px-3 py-2 whitespace-nowrap text-slate-700 dark:text-slate-300"
                              >
                                {row[c.key] != null ? String(row[c.key]) : '-'}
                              </td>
                            ))}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

        </div>

        {/* Modal Footer Controls */}
        <div className="px-6 py-4 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            {step > 1 && (
              <button
                type="button"
                onClick={() => setStep(step - 1)}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
                Previous Step
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-slate-600 dark:text-slate-400 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              Cancel
            </button>

            {step < 4 ? (
              <button
                type="button"
                onClick={() => {
                  if (step === 1 && !name.trim()) {
                    alert('Please enter a name for this custom report format.');
                    return;
                  }
                  setStep(step + 1);
                }}
                className="px-5 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold flex items-center gap-1.5 hover:bg-blue-700 transition-colors shadow-sm"
              >
                Next Step
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="px-6 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold flex items-center gap-1.5 hover:bg-emerald-700 transition-colors shadow-md disabled:opacity-50"
              >
                {saving ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    Saving Template...
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    Save Report Format
                  </>
                )}
              </button>
            )}
          </div>
        </div>

      </div>
    </div>
  );
}

