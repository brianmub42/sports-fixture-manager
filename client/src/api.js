import axios from 'axios';

const API_URL = import.meta.env.VITE_API_URL || '/api';

export function getResolvedOrgSlug() {
  if (typeof window !== 'undefined') {
    const tvMatch = window.location.pathname.match(/^\/(?:watch|events)\/([^/]+)\/display\/?$/);
    if (tvMatch && tvMatch[1] && tvMatch[1] !== 'display') {
      return decodeURIComponent(tvMatch[1]);
    }
    const urlParams = new URLSearchParams(window.location.search);
    const urlSlug = urlParams.get('workspace');
    if (urlSlug) {
      return urlSlug.trim();
    }
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem('organization_slug') || '';
    }
  }
  return '';
}

export const api = axios.create({
  baseURL: API_URL,
  headers: { 'Content-Type': 'application/json' }
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;

  const orgSlug = getResolvedOrgSlug();
  if (orgSlug) config.headers['X-Organization-Slug'] = orgSlug;

  // Inject x-bypass-billing header if bypass flag is active
  if (typeof window !== 'undefined') {
    const searchParams = new URLSearchParams(window.location.search);
    if (searchParams.get('bypassBilling') === 'true') {
      sessionStorage.setItem('bypass_billing', 'true');
    }

    if (sessionStorage.getItem('bypass_billing') === 'true') {
      config.headers['X-Bypass-Billing'] = 'true';
    }
  }

  return config;
});

export const publicApi = {
  getPricing: () => api.get('/public/pricing'),
  getEventInfo: (slug) => api.get(`/public/events/${slug}`),
  getFixtures: (slug, params) => api.get(`/public/events/${slug}/fixtures`, { params }),
  getStandings: (slug, params) => api.get(`/public/events/${slug}/standings`, { params }),
  getLatestResult: (slug) => api.get(`/public/events/${slug}/latest-result`),
  getFeed: (slug) => api.get(`/public/events/${slug}/feed`),
  reactFeed: (slug, postId, reaction) => api.post(`/public/events/${slug}/feed/${postId}/react`, { reaction }),
  shareFeed: (slug, postId) => api.post(`/public/events/${slug}/feed/${postId}/share`),
  getVapidPublicKey: () => api.get('/public/push/vapid-public-key'),
  subscribePush: (data) => api.post('/public/push/subscribe', data),
  unsubscribePush: (data) => api.post('/public/push/unsubscribe', data),
  getPushStatus: (params) => api.get('/public/push/status', { params }),
  getSpiritCheers: (slug) => api.get(`/public/events/${slug}/spirit-cheers`),
  cheerSpirit: (slug, data) => api.post(`/public/events/${slug}/spirit-cheers`, data),
  getSponsors: (slug) => api.get(`/public/events/${slug}/sponsors`),
  trackSponsor: (slug, id, action) => api.post(`/public/events/${slug}/sponsors/${id}/track`, { action }),
};

export const fixturesApi = {
  getAll: (params) => api.get('/fixtures', { params }),
  getById: (id) => api.get(`/fixtures/${id}`),
  create: (data) => api.post('/fixtures', data),
  update: (id, data) => api.put(`/fixtures/${id}`, data),
  getTeamSchedule: (code) => api.get(`/fixtures/team/${code}/schedule`),
  getDistrictSchedule: (code) => api.get(`/fixtures/district/${code}/schedule`),
  getLineups: (id) => api.get(`/fixtures/${id}/lineups`),
  saveLineup: (id, data) => api.post(`/fixtures/${id}/lineups`, data),
  delete: (id) => api.delete(`/fixtures/${id}`),
};

export const scoresApi = {
  update: (id, data) => api.patch(`/scores/${id}`, data),
  updateLiveScore: (id, data) => api.patch(`/scores/${id}`, { ...data, is_live: true }),
  correct: (id, data) => api.post(`/scores/${id}/correct`, data),
  updateStatus: (id, status) => api.patch(`/scores/${id}/status`, { status }),
  getLogs: () => api.get('/scores/logs'),
};

export const standingsApi = {
  getBySport: (sport, eventId) => api.get('/standings', { params: { sport, eventId } }),
  getLog: () => api.get('/standings/log'),
  getEvents: (sport) => api.get('/standings/events', { params: { sport } }),
};

export const uploadApi = {
  uploadFixtures: (file) => {
    const formData = new FormData();
    formData.append('file', file);
    return api.post('/upload/fixtures', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },
  uploadLogo: (districtCode, file) => {
    const formData = new FormData();
    formData.append('districtCode', districtCode);
    formData.append('logo', file);
    return api.post('/upload/logo', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },
  downloadTemplate: (type = 'fixtures') => api.get('/upload/template', { params: { type }, responseType: 'blob' }),
  downloadPlacementTemplate: () => api.get('/upload/template/placement', { responseType: 'blob' }),
  uploadPop: (file) => {
    const formData = new FormData();
    formData.append('pop', file);
    return api.post('/upload/pop', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },
  uploadPopPublic: (file, popUploadToken, billingCycle) => {
    const formData = new FormData();
    formData.append('pop', file);
    formData.append('pop_upload_token', popUploadToken);
    if (billingCycle) formData.append('billing_cycle', billingCycle);
    return api.post('/upload/pop-public', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },
  uploadSponsorLogo: (file) => {
    const formData = new FormData();
    formData.append('sponsorLogo', file);
    return api.post('/upload/sponsor-logo', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },
  uploadAdvertBanner: (file) => {
    const formData = new FormData();
    formData.append('banner', file);
    return api.post('/upload/advert-banner', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
  },
  uploadFeedMedia: (file, config = {}) => {
    const formData = new FormData();
    formData.append('media', file);
    return api.post('/upload/feed-media', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      ...config
    });
  },
  uploadFeedMediaBatch: (files, config = {}) => {
    const formData = new FormData();
    Array.from(files).forEach((file) => {
      formData.append('media', file);
    });
    return api.post('/upload/feed-media-batch', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      ...config
    });
  },
  trimVideo: (data) => api.post('/upload/trim-video', data),
};

export const generateApi = {
  preview: (data) => api.post('/generate', { ...data, saveToDb: false }),
  generateAndSave: (data) => api.post('/generate', { ...data, saveToDb: true }),
  saveCustom: (data) => api.post('/generate', { ...data, saveCustom: true }),
  previewMultiSport: (data) => api.post('/generate/multi-sport', { ...data, saveToDb: false }),
  generateAndSaveMultiSport: (data) => api.post('/generate/multi-sport', { ...data, saveToDb: true }),
};

export const teamsApi = {
  getAll: () => api.get('/teams'),
  create: (data) => api.post('/teams', data),
  getPlayers: (id) => api.get(`/teams/${id}/players`),
  addPlayer: (id, data) => api.post(`/teams/${id}/players`, data),
  deletePlayer: (id, playerId) => api.delete(`/teams/${id}/players/${playerId}`),
};

export const districtsApi = teamsApi;

export const analyticsApi = {
  getStats: (params) => api.get('/analytics', { params }),
};

export const athleticsApi = {
  getSports: () => api.get('/athletics/sports'),
  getEvents: () => api.get('/athletics/events'),
  getIndividualMedals: (params) => api.get('/athletics/individual-medals', { params }),
  createEvent: (data) => api.post('/athletics/events', data),
  updateEvent: (id, data) => api.put(`/athletics/events/${id}`, data),
  deleteEvent: (id) => api.delete(`/athletics/events/${id}`),
  saveResults: (id, results) => api.post(`/athletics/events/${id}/results`, { results }),
  getLatestResult: () => api.get('/athletics/latest-result'),
};

export const settingsApi = {
  get: () => api.get('/settings'),
  update: (data) => api.post('/settings', data),
  reset: (type) => api.post('/settings/reset', { type }),
  saveSponsors: (sponsors) => api.post('/settings/sponsors', { sponsors }),
  requestInvoice: (schoolName, billingAddress, contactPerson, contactNumber) => api.post('/settings/billing/request-invoice', { schoolName, billingAddress, contactPerson, contactNumber }),
  simulateExpiry: () => api.post('/settings/billing/simulate-expiry'),
  simulateRenewal: () => api.post('/settings/billing/simulate-renewal'),
};

export const venuesApi = {
  getAll: () => api.get('/venues'),
  create: (data) => api.post('/venues', data),
  delete: (id) => api.delete(`/venues/${id}`),
};

export const sportsApi = {
  getAll: () => api.get('/sports'),
  create: (data) => api.post('/sports', data),
  update: (id, data) => api.put(`/sports/${id}`, data),
  delete: (id) => api.delete(`/sports/${id}`),
};

export const organizationsApi = {
  getAll: () => api.get('/organizations'),
  getMyTournaments: () => api.get('/organizations/my-tournaments'),
  getQuota: () => api.get('/organizations/current/quota'),
  create: (data) => api.post('/organizations', data),
  createTournament: (data) => api.post('/organizations/create-tournament', data),
};

export const authApi = {
  login: (credentials) => api.post('/auth/login', credentials),
  register: (userData) => api.post('/auth/register', userData),
  switchTournament: (slug) => api.post('/auth/switch-tournament', { slug }),
  forgotPassword: (data) => api.post('/auth/forgot-password', data),
  verifyResetCode: (data) => api.post('/auth/verify-reset-code', data),
  resetPassword: (data) => api.post('/auth/reset-password', data),
  me: () => api.get('/auth/me'),
  getUsers: () => api.get('/auth/users'),
  createUser: (userData) => api.post('/auth/users', userData),
  updateUser: (id, userData) => api.put(`/auth/users/${id}`, userData),
  deleteUser: (id) => api.delete(`/auth/users/${id}`),
};

export const superadminApi = {
  // Workspace / Tenant Management
  getTenants: () => api.get('/superadmin/tenants'),
  createTenant: (data) => api.post('/superadmin/tenants', data),
  updateTenant: (id, data) => api.put(`/superadmin/tenants/${id}`, data),
  getTenantStats: (id) => api.get(`/superadmin/tenants/${id}/stats`),
  impersonateTenant: (id) => api.post(`/superadmin/tenants/${id}/impersonate`),
  approveTenant: (id, days) => api.post(`/superadmin/tenants/${id}/approve`, { days }),
  suspendTenant: (id) => api.post(`/superadmin/tenants/${id}/suspend`),
  extendTenant: (id, expiresAt) => api.post(`/superadmin/tenants/${id}/extend`, { expiresAt }),
  deactivateTenant: (id) => api.post(`/superadmin/tenants/${id}/deactivate`),
  activateTenant: (id) => api.post(`/superadmin/tenants/${id}/activate`),
  deleteTenant: (id) => api.delete(`/superadmin/tenants/${id}`),
  runBillingCheck: () => api.post('/superadmin/billing/run-reminder-check'),

  // Global Users Management
  getUsers: (params) => api.get('/superadmin/users', { params }),
  createUser: (userData) => api.post('/superadmin/users', userData),
  updateUser: (id, userData) => api.put(`/superadmin/users/${id}`, userData),
  resetUserPassword: (id, new_password) => api.post(`/superadmin/users/${id}/reset-password`, { new_password }),
  getUserWorkspaces: (id) => api.get(`/superadmin/users/${id}/workspaces`),
  setUserWorkspaces: (id, data) => api.post(`/superadmin/users/${id}/workspaces`, data),
  deleteUser: (id) => api.delete(`/superadmin/users/${id}`),

  // Platform Parameters & Settings
  getSettings: () => api.get('/superadmin/settings'),
  updateSettings: (settings) => api.put('/superadmin/settings', { settings }),

  // Audit Logs & System Health
  getAuditLogs: (params) => api.get('/superadmin/audit-logs', { params }),
  getSystemHealth: () => api.get('/superadmin/system/health'),

  // School CRM, Health Scores, Onboarding & Season Rollover
  getCrmOverview: () => api.get('/superadmin/crm/overview'),
  getTenantCrm: (id) => api.get(`/superadmin/tenants/${id}/crm`),
  updateTenantCrm: (id, data) => api.patch(`/superadmin/tenants/${id}/crm`, data),
  addTenantContact: (id, data) => api.post(`/superadmin/tenants/${id}/contacts`, data),
  deleteTenantContact: (id, contactId) => api.delete(`/superadmin/tenants/${id}/contacts/${contactId}`),
  addTenantNote: (id, data) => api.post(`/superadmin/tenants/${id}/notes`, data),
  deleteTenantNote: (id, noteId) => api.delete(`/superadmin/tenants/${id}/notes/${noteId}`),
  rolloverTenantSeason: (id, data) => api.post(`/superadmin/tenants/${id}/rollover`, data),
  setTenantArchiveMode: (id, archive_mode) => api.patch(`/superadmin/tenants/${id}/archive-mode`, { archive_mode }),

  // Single-Use Activation Codes
  getActivationCodes: () => api.get('/superadmin/activation-codes'),
  createActivationCode: (data) => api.post('/superadmin/activation-codes', data),
  revokeActivationCode: (id) => api.delete(`/superadmin/activation-codes/${id}`),

  // Revenue Ledger, Bulk Actions, Blueprints, Broadcasts & Support Desk
  getLedger: () => api.get('/superadmin/ledger'),
  bulkTenantAction: (data) => api.post('/superadmin/tenants/bulk', data),
  applyTenantBlueprint: (id, blueprint_id) => api.post(`/superadmin/tenants/${id}/apply-blueprint`, { blueprint_id }),
  getBroadcasts: () => api.get('/superadmin/broadcasts'),
  createBroadcast: (data) => api.post('/superadmin/broadcasts', data),
  toggleBroadcast: (id, is_active) => api.patch(`/superadmin/broadcasts/${id}`, { is_active }),
  deleteBroadcast: (id) => api.delete(`/superadmin/broadcasts/${id}`),
  getTickets: () => api.get('/superadmin/tickets'),
  updateTicket: (id, data) => api.patch(`/superadmin/tickets/${id}`, data),

  // National Rankings Moderation
  getRankingsModeration: (status = 'all') => api.get('/superadmin/rankings', { params: { status } }),
  syncAllRankings: () => api.post('/superadmin/rankings/sync-all'),
  moderateRanking: (id, data) => api.patch(`/superadmin/rankings/${id}`, data),
};

export const rankingsApi = {
  getFilters: () => api.get('/rankings/filters'),
  getRankings: (params) => api.get('/rankings', { params }),
  updatePrivacy: (rankings_privacy_mode) => api.patch('/rankings/privacy', { rankings_privacy_mode }),
  toggleProtect: (id, is_athlete_protected) => api.patch(`/rankings/${id}/protect`, { is_athlete_protected }),
  sync: () => api.post('/rankings/sync'),
};

export const supportApi = {
  getBroadcasts: () => api.get('/support/broadcasts'),
  getTickets: () => api.get('/support/tickets'),
  createTicket: (data) => api.post('/support/tickets', data),
  getReceipts: () => api.get('/support/receipts'),
  getBlueprints: () => api.get('/support/blueprints'),
  applyBlueprint: (blueprint_id) => api.post('/support/blueprints/apply', { blueprint_id }),
};

export const seasonsApi = {
  getAll: () => api.get('/seasons'),
  getById: (id) => api.get(`/seasons/${id}`),
  rollover: (data) => api.post('/seasons/rollover', data),
  setArchiveMode: (archive_mode) => api.patch('/seasons/archive-mode', { archive_mode }),
  getRecords: (params) => api.get('/seasons/records/all', { params }),
  createRecord: (data) => api.post('/seasons/records', data),
  syncRecords: () => api.post('/seasons/records/sync'),
  deleteRecord: (recordId) => api.delete(`/seasons/records/${recordId}`),
};

export const mediaApi = {
  getAdverts: (activeOnly = false) => api.get('/media/adverts', { params: { activeOnly } }),
  createAdvert: (data) => api.post('/media/adverts', data),
  updateAdvert: (id, data) => api.put(`/media/adverts/${id}`, data),
  deleteAdvert: (id) => api.delete(`/media/adverts/${id}`),

  getAnnouncements: (activeOnly = false) => api.get('/media/announcements', { params: { activeOnly } }),
  createAnnouncement: (data) => api.post('/media/announcements', data),
  deleteAnnouncement: (id) => api.delete(`/media/announcements/${id}`),

  setLayoutOverride: (mode) => api.post('/media/tv-layout-override', { mode }),
  forceCompleteFixture: (id) => api.post(`/media/force-complete-fixture/${id}`),

  getFeed: () => api.get('/media/feed'),
  createFeedPost: (data) => api.post('/media/feed', data),
  deleteFeedPost: (id) => api.delete(`/media/feed/${id}`),
};

export const reportsApi = {
  getTemplates: () => api.get('/reports/templates'),
  getTemplateById: (id) => api.get(`/reports/templates/${id}`),
  createTemplate: (data) => api.post('/reports/templates', data),
  updateTemplate: (id, data) => api.put(`/reports/templates/${id}`, data),
  deleteTemplate: (id) => api.delete(`/reports/templates/${id}`),
  previewReport: (data) => api.post('/reports/preview', data),
};


