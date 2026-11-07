import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useSettings, useUpdateSettings, useResetDatabase, useVenues, useCreateVenue, useDeleteVenue, useSports, useCreateSport, useDeleteSport } from '../hooks/useFixtures.js';
import { Settings as SettingsIcon, Save, RefreshCw, AlertTriangle, ShieldAlert, Plus, Trash2, Star, ExternalLink, Users, MapPin, Award, Eye, EyeOff, CreditCard, Megaphone, HelpCircle, BookOpen, Trophy, HardDrive } from 'lucide-react';
import ScoringFormatsModal from '../components/ScoringFormatsModal.jsx';
import CreateTournamentModal from '../components/CreateTournamentModal.jsx';
import { SPORT_DISCIPLINE_PRESETS, detectSportScoringSystem, getDefaultSportRules } from '../utils/sportScoringUtils.js';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useOrganization } from '../contexts/OrganizationContext.jsx';
import { settingsApi, authApi, uploadApi, organizationsApi } from '../api.js';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useToast } from '../contexts/ToastContext.jsx';

const resolveUploadUrl = (url) => {
  if (!url) return '';
  if (url === 'uploading') return '';
  if (url.startsWith('http') || url.startsWith('data:')) return url;
  const apiBase = import.meta.env.VITE_API_URL || 'http://localhost:3010/api';
  const backendBase = apiBase.replace(/\/api\/?$/, '');
  return `${backendBase}${url}`;
};

const formatMinutes = (minutes) => {
  if (!minutes || minutes <= 0) return 'Expired';
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hrs === 0) return `${mins}m`;
  return `${hrs}h ${mins}m`;
};

export default function Settings() {
  const { data: settings, isLoading, refetch } = useSettings();
  const { showToast } = useToast();
  const [isFormatModalOpen, setIsFormatModalOpen] = useState(false);
  const updateSettings = useUpdateSettings();
  const resetDb = useResetDatabase();
  const { isAdmin, isAuthenticated } = useAuth();
  const { currentOrgSlug } = useOrganization();
  const isInitializedRef = useRef(false);
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState('general');

  const tabs = [
    { id: 'general', name: 'General Setup', icon: SettingsIcon },
    { id: 'points', name: 'Points & Ranks', icon: Award },
    { id: 'sports_venues', name: 'Sports & Venues', icon: MapPin },
    { id: 'users', name: 'Official Users', icon: Users },
    { id: 'billing', name: 'Billing & License', icon: CreditCard },
    { id: 'reset', name: 'Danger Zone', icon: ShieldAlert },
  ];

  const visibleTabs = settings?.billing?.status === 'suspended' ? tabs.filter(t => t.id === 'billing') : tabs;

  const [form, setForm] = useState({ org_name: '', event_title: '', enable_player_registration: false, enable_tv_adverts: true, enable_tv_post_event_beam: true });
  const [resetType, setResetType] = useState('results_only');
  const [confirmText, setConfirmText] = useState('');
  const [resetSuccess, setResetSuccess] = useState(null);
  const [updateSuccess, setUpdateSuccess] = useState(false);
  const [showCreateTournamentModal, setShowCreateTournamentModal] = useState(false);

  const [sponsors, setSponsors] = useState([]);
  const [sponsorSaving, setSponsorSaving] = useState(false);
  const [sponsorSuccess, setSponsorSuccess] = useState(false);
  const [newSponsor, setNewSponsor] = useState({ name: '', logoUrl: '', tag: '', website: '' });

  const [pointsAllocation, setPointsAllocation] = useState([]);
  const [relayPointsAllocation, setRelayPointsAllocation] = useState([]);
  const [pointsSubTab, setPointsSubTab] = useState('individual'); // 'individual' | 'relays'
  const [pointsSaving, setPointsSaving] = useState(false);
  const [pointsSuccess, setPointsSuccess] = useState(false);
  const [newPoint, setNewPoint] = useState({ position: '', points: '' });
  const [newRelayPoint, setNewRelayPoint] = useState({ position: '', points: '' });

  // Billing & License State
  const [schoolName, setSchoolName] = useState('');
  const [billingAddress, setBillingAddress] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().split('T')[0]);
  const [selectedFile, setSelectedFile] = useState(null);
  const [isUploading, setIsUploading] = useState(false);
  const [billingInvoiceSuccess, setBillingInvoiceSuccess] = useState(false);
  const [billingPopSuccess, setBillingPopSuccess] = useState(false);
  const [isSimulating, setIsSimulating] = useState(false);

  // Workspace Resource Quota & Usage
  const { data: quotaStats, isLoading: loadingQuota } = useQuery({
    queryKey: ['workspace_quota', currentOrgSlug],
    queryFn: () => organizationsApi.getQuota().then(r => r.data),
    enabled: Boolean(currentOrgSlug)
  });

  // Team Management State
  const { data: teamUsers, isLoading: loadingUsers } = useQuery({
    queryKey: ['users'],
    queryFn: async () => {
      const res = await authApi.getUsers();
      return res.data;
    },
    enabled: isAuthenticated && isAdmin
  });
  const [newUser, setNewUser] = useState({ name: '', email: '', password: '', role: 'scorekeeper' });
  const [createdUserCredentials, setCreatedUserCredentials] = useState(null);
  const [editingUser, setEditingUser] = useState(null);
  const [editForm, setEditForm] = useState({ name: '', email: '', password: '', role: 'scorekeeper' });
  const [showEditPassword, setShowEditPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);

  const createUserMutation = useMutation({
    mutationFn: (data) => authApi.createUser(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      setCreatedUserCredentials({
        name: newUser.name,
        email: newUser.email,
        password: newUser.password,
        role: newUser.role
      });
      setNewUser({ name: '', email: '', password: '', role: 'scorekeeper' });
    }
  });

  const updateUserMutation = useMutation({
    mutationFn: ({ id, data }) => authApi.updateUser(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      setEditingUser(null);
      setEditForm({ name: '', email: '', password: '', role: 'scorekeeper' });
      showToast('User updated successfully!', 'success');
    }
  });

  const deleteUserMutation = useMutation({
    mutationFn: (id) => authApi.deleteUser(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      showToast('User deleted successfully!', 'success');
    }
  });

  const handleEditUserClick = (u) => {
    setEditingUser(u);
    setEditForm({
      name: u.name,
      email: u.email,
      password: '',
      role: u.role
    });
  };

  const handleUpdateUserSubmit = async (e) => {
    e.preventDefault();
    if (!editingUser) return;
    try {
      await updateUserMutation.mutateAsync({
        id: editingUser.id,
        data: {
          name: editForm.name,
          email: editForm.email,
          password: editForm.password,
          role: editForm.role
        }
      });
    } catch (err) {
      alert('Failed to update user: ' + (err.response?.data?.error || err.message));
    }
  };

  const handleDeleteUserClick = async (id) => {
    if (!confirm('Are you sure you want to delete this user? This cannot be undone.')) return;
    try {
      await deleteUserMutation.mutateAsync(id);
    } catch (err) {
      alert('Failed to delete user: ' + (err.response?.data?.error || err.message));
    }
  };

  // Venue Management State
  const { data: venues, isLoading: loadingVenues } = useVenues();
  const [newVenue, setNewVenue] = useState({ name: '', type: 'court' });
  const createVenueMutation = useCreateVenue();
  const deleteVenueMutation = useDeleteVenue();

  // Sport Management State
  const { data: sports, isLoading: loadingSports } = useSports();
  const [newSport, setNewSport] = useState({
    name: '',
    scoring_type: 'points',
    scoring_system: 'standard_points',
    scoring_rules: { win_points: 3, draw_points: 1, loss_points: 0 },
    win_points: 3,
    draw_points: 1,
    system_manually_set: false
  });
  const createSportMutation = useCreateSport();
  const deleteSportMutation = useDeleteSport();

  const handleSportNameChange = (nameVal) => {
    setNewSport((prev) => {
      if (prev.system_manually_set) {
        return { ...prev, name: nameVal };
      }
      const detectedSystem = detectSportScoringSystem(nameVal);
      const rules = getDefaultSportRules(detectedSystem, nameVal);
      const nextScoringType = detectedSystem === 'placement'
        ? 'placement'
        : (prev.scoring_type === 'placement' ? 'points' : prev.scoring_type);
      const nextWin = rules.win_points ?? (detectedSystem === 'placement' ? 0 : 3);
      const nextDraw = rules.tie_points ?? rules.draw_points ?? 0;
      return {
        ...prev,
        name: nameVal,
        scoring_type: nextScoringType,
        scoring_system: detectedSystem,
        scoring_rules: rules,
        win_points: nextWin,
        draw_points: nextDraw
      };
    });
  };

  const handleApplySportPreset = (preset) => {
    setNewSport({
      name: preset.name,
      scoring_type: preset.scoring_type,
      scoring_system: preset.scoring_system,
      scoring_rules: { ...preset.scoring_rules },
      win_points: preset.win_points,
      draw_points: preset.draw_points,
      system_manually_set: false
    });
  };

  const handleCreateSport = async (e) => {
    e.preventDefault();
    if (!newSport.name.trim()) return;
    try {
      const sportName = newSport.name.trim();
      const finalSystem = newSport.scoring_type === 'placement'
        ? 'placement'
        : (newSport.scoring_system || detectSportScoringSystem(sportName));
      const finalRules = finalSystem === 'placement'
        ? {}
        : {
          ...getDefaultSportRules(finalSystem, sportName),
          ...(newSport.scoring_rules || {}),
          win_points: newSport.win_points,
          draw_points: newSport.draw_points,
          ...(finalSystem === 'cricket_runs' ? { tie_points: newSport.draw_points } : {})
        };

      await createSportMutation.mutateAsync({
        name: sportName,
        scoring_type: newSport.scoring_type,
        scoring_system: finalSystem,
        scoring_rules: finalRules,
        win_points: newSport.win_points,
        draw_points: newSport.draw_points
      });
      setNewSport({
        name: '',
        scoring_type: 'points',
        scoring_system: 'standard_points',
        scoring_rules: { win_points: 3, draw_points: 1, loss_points: 0 },
        win_points: 3,
        draw_points: 1,
        system_manually_set: false
      });
      showToast(`Sport "${sportName}" added successfully!`, 'success');
    } catch (err) {
      alert('Failed to add sport: ' + (err.response?.data?.error || err.message));
    }
  };

  const handleDeleteSport = async (id) => {
    if (!confirm('Are you sure you want to delete this sport? All fixtures associated with it will also be deleted.')) return;
    try {
      await deleteSportMutation.mutateAsync(id);
      showToast('Sport deleted successfully!', 'success');
    } catch (err) {
      alert('Failed to delete sport: ' + (err.response?.data?.error || err.message));
    }
  };

  const handleCreateVenue = async (e) => {
    e.preventDefault();
    if (!newVenue.name.trim()) return;
    try {
      const venueName = newVenue.name;
      await createVenueMutation.mutateAsync(newVenue);
      setNewVenue({ name: '', type: 'court' });
      showToast(`Venue "${venueName}" added successfully!`, 'success');
    } catch (err) {
      alert('Failed to add venue: ' + (err.response?.data?.error || err.message));
    }
  };

  const handleDeleteVenue = async (id) => {
    if (!confirm('Are you sure you want to delete this venue?')) return;
    try {
      await deleteVenueMutation.mutateAsync(id);
      showToast('Venue deleted successfully!', 'success');
    } catch (err) {
      alert('Failed to delete venue: ' + (err.response?.data?.error || err.message));
    }
  };

  const handleRequestInvoice = async (e) => {
    e.preventDefault();
    if (!schoolName.trim()) return;
    setIsUploading(true);
    setBillingInvoiceSuccess(false);
    try {
      await settingsApi.requestInvoice(schoolName, billingAddress, contactPerson, contactNumber);
      setBillingInvoiceSuccess(true);
      refetch();
      setTimeout(() => setBillingInvoiceSuccess(false), 3000);
      showToast('Invoice details saved successfully!', 'success');
    } catch (err) {
      alert('Failed to save invoice details: ' + (err.response?.data?.error || err.message));
    } finally {
      setIsUploading(false);
    }
  };

  const handlePrintInvoice = () => {
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      alert('Pop-up blocker is active. Please enable pop-ups to print the invoice.');
      return;
    }
    printWindow.document.write(`
      <html>
        <head>
          <title>Proforma Invoice - ${schoolName || 'Organization'}</title>
          <style>
            @page {
              size: A4;
              margin: 15mm 20mm 15mm 20mm;
            }
            body {
              font-family: system-ui, -apple-system, sans-serif;
              color: #1e293b;
              margin: 0;
              padding: 0;
              line-height: 1.5;
              font-size: 14px;
            }
            .invoice-box {
              max-width: 800px;
              margin: auto;
              padding: 10px;
            }
            .header {
              display: flex;
              justify-content: space-between;
              align-items: center;
              border-bottom: 2px solid #e2e8f0;
              padding-bottom: 20px;
              margin-bottom: 30px;
            }
            .logo-area {
              display: flex;
              flex-direction: column;
            }
            .logo {
              font-size: 24px;
              font-weight: 800;
              color: #0f172a;
              letter-spacing: -0.025em;
            }
            .subtitle {
              font-size: 12px;
              color: #64748b;
              margin-top: 4px;
            }
            .invoice-title-area {
              text-align: right;
            }
            .invoice-title {
              font-size: 28px;
              font-weight: 800;
              color: #2563eb;
              letter-spacing: -0.025em;
            }
            .meta-details {
              font-size: 13px;
              color: #475569;
              margin-top: 5px;
              line-height: 1.4;
            }
            .details-grid {
              display: grid;
              grid-template-columns: 1fr 1fr;
              gap: 40px;
              margin-bottom: 40px;
            }
            .bill-section h3 {
              font-size: 12px;
              text-transform: uppercase;
              color: #64748b;
              margin: 0 0 10px 0;
              letter-spacing: 0.05em;
              border-bottom: 1px solid #e2e8f0;
              padding-bottom: 5px;
            }
            .bill-section p {
              margin: 0;
              line-height: 1.5;
            }
            .bill-to-section {
              text-align: left;
            }
            .bill-from-section {
              text-align: right;
            }
            table {
              width: 100%;
              border-collapse: collapse;
              margin-bottom: 30px;
              text-align: justify;
            }
            th {
              background: #f8fafc;
              text-align: left;
              padding: 12px;
              border-bottom: 2px solid #cbd5e1;
              color: #475569;
              font-weight: 600;
              font-size: 13px;
              text-transform: uppercase;
              letter-spacing: 0.05em;
            }
            td {
              padding: 14px 12px;
              border-bottom: 1px solid #e2e8f0;
              vertical-align: top;
            }
            .amount-col {
              text-align: right;
              font-weight: 600;
            }
            .total-section {
              display: flex;
              justify-content: flex-end;
              margin-bottom: 40px;
            }
            .total-box {
              width: 250px;
              border-top: 2px solid #2563eb;
              padding-top: 10px;
              display: flex;
              justify-content: space-between;
              align-items: center;
            }
            .total-label {
              font-weight: 600;
              color: #475569;
            }
            .total-val {
              font-size: 20px;
              font-weight: 800;
              color: #0f172a;
            }
            .payment-section {
              background: #f8fafc;
              border: 1px solid #e2e8f0;
              border-radius: 12px;
              padding: 20px;
              font-size: 13px;
            }
            .payment-section h4 {
              font-size: 13px;
              text-transform: uppercase;
              color: #1e293b;
              margin: 0 0 15px 0;
              letter-spacing: 0.05em;
              border-bottom: 1px solid #cbd5e1;
              padding-bottom: 8px;
            }
            .payment-grid {
              display: grid;
              grid-template-columns: 1.2fr 0.9fr 0.9fr;
              gap: 30px;
            }
            .bank-label {
              color: #64748b;
              font-weight: 500;
              display: inline-block;
              width: 120px;
            }
            .bank-value {
              color: #0f172a;
              font-weight: 600;
            }
            .footer-note {
              margin-top: 15px;
              font-size: 11px;
              color: #64748b;
              text-align: center;
              line-height: 1.4;
            }
            .btn-area {
              margin-top: 30px;
              text-align: center;
            }
            .btn-print {
              padding: 10px 24px;
              font-weight: bold;
              background: #2563eb;
              color: white;
              border: none;
              border-radius: 8px;
              cursor: pointer;
              font-size: 14px;
              transition: background 0.2s;
              box-shadow: 0 4px 6px -1px rgba(37, 99, 235, 0.2);
            }
            .btn-print:hover {
              background: #1d4ed8;
            }
            @media print {
              @page {
                size: A4;
                margin: 15mm 20mm 15mm 20mm;
              }
              body {
                color: #000;
              }
              .no-print {
                display: none;
              }
              .invoice-box {
                padding: 0;
              }
              .payment-section {
                background: none !important;
                border: 1px solid #cbd5e1 !important;
              }
            }
          </style>
        </head>
        <body>
          <div class="invoice-box">
            <div class="header">
              <div class="logo-area">
                <div class="logo">FixtureGrid Sports Manager</div>
                <div class="subtitle">Powered by eTechZim</div>
              </div>
              <div class="invoice-title-area">
                <div class="invoice-title">PROFORMA INVOICE</div>
                <div class="meta-details">
                  <strong>Invoice #:</strong> ${invoiceNumber}<br />
                  <strong>Date:</strong> ${new Date(invoiceDate).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}
                </div>
              </div>
            </div>

            <div class="details-grid">
              <div class="bill-section bill-to-section">
                <h3>Bill To</h3>
                <p>
                  <strong style="font-size: 15px; color: #0f172a;">${schoolName}</strong><br />
                  <span style="color: #475569; display: block; margin-top: 4px; white-space: pre-line;">${billingAddress}</span>
                </p>
                <p style="margin-top: 12px; font-size: 13px;">
                  <strong style="color: #475569;">Contact Person:</strong> ${contactPerson || 'N/A'}<br />
                  <strong style="color: #475569;">Contact Number:</strong> ${contactNumber || 'N/A'}
                </p>
              </div>
              <div class="bill-section bill-from-section">
                <h3>Remit To</h3>
                <p>
                  <strong style="font-size: 15px; color: #0f172a;">Etechzim PVT LTD</strong><br />
                  5 Bristol Road, Workington<br />
                  Harare, Zimbabwe
                </p>
                <p style="margin-top: 12px; font-size: 13px;">
                  <strong style="color: #475569;">TIN NUMBER:</strong> 2001255366<br />
                  <strong style="color: #475569;">Contact:</strong> +263773257425<br />
                  <strong style="color: #475569;">Email:</strong> info@etechzim.co.zw
                </p>
              </div>
            </div>

            <table>
              <thead>
                <tr>
                  <th>Description</th>
                  <th style="text-align: right; width: 120px;">Amount</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>
                    <strong style="color: #0f172a;">Sports Fixture Manager - 1 Term License Subscription</strong><br />
                    <span style="font-size: 12px; color: #64748b; margin-top: 4px; display: block; text-align: justify;">
                      Provides full unrestricted cloud workspace access, including custom points systems, unlimited brackets generation, fixture scheduling, scorekeeper accounts, digital standings boards, and responsive team registration configurations for this academic term.
                    </span>
                  </td>
                  <td class="amount-col" style="vertical-align: middle;">$150.00 USD</td>
                </tr>
              </tbody>
            </table>

            <div class="total-section">
              <div class="total-box">
                <span class="total-label">Total Due:</span>
                <span class="total-val">$150.00 USD</span>
              </div>
            </div>

            <div class="payment-section">
              <h4>Payment Instructions</h4>
              <div class="payment-grid">
                <div>
                  <div style="font-weight: 700; margin-bottom: 10px; color: #475569; font-size: 12px; text-transform: uppercase;">USD Nostro Bank Transfer</div>
                  <div style="margin-bottom: 4px;"><span class="bank-label">Bank Name:</span><span class="bank-value">NMB Bank</span></div>
                  <div style="margin-bottom: 4px;"><span class="bank-label">Account Name:</span><span class="bank-value">ETECHZIM PVT LTD</span></div>
                  <div style="margin-bottom: 4px;"><span class="bank-label">Branch Code:</span><span class="bank-value">11101</span></div>
                  <div style="margin-bottom: 4px;"><span class="bank-label">Account No:</span><span class="bank-value">31196507</span></div>
                </div>
                <div>
                  <div style="font-weight: 700; margin-bottom: 10px; color: #475569; font-size: 12px; text-transform: uppercase;">InnBucks Transfer</div>
                  <div style="margin-bottom: 4px;"><span class="bank-label">Account/No:</span><span class="bank-value">0773257425</span></div>
                  <div style="margin-bottom: 4px;"><span class="bank-label">Account Name:</span><span class="bank-value">ETECHZIM PVT LTD</span></div>
                </div>
                <div>
                  <div style="font-weight: 700; margin-bottom: 10px; color: #475569; font-size: 12px; text-transform: uppercase;">EcoCash Transfer</div>
                  <div style="margin-bottom: 4px;"><span class="bank-label">EcoCash No:</span><span class="bank-value">0773257425</span></div>
                  <div style="margin-bottom: 4px;"><span class="bank-label">Account Name:</span><span class="bank-value">ETECHZIM PVT LTD</span></div>
                </div>
              </div>
              <div class="footer-note">
                <strong>Important Notice:</strong> Once transfer is completed, please screenshot or save the bank proof of payment (POP) receipt and upload it in your Sports Manager settings under the **Billing &amp; License** tab to immediately refresh subscription license validity.
              </div>
            </div>

            <div class="btn-area no-print">
              <button class="btn-print" onclick="window.print()">Print Invoice / Save as PDF</button>
            </div>
          </div>
        </body>
      </html>
    `);
    printWindow.document.close();
  };

  const handlePopUploadSubmit = async (e) => {
    e.preventDefault();
    if (!selectedFile) return;
    setIsUploading(true);
    setBillingPopSuccess(false);
    try {
      await uploadApi.uploadPop(selectedFile);
      setBillingPopSuccess(true);
      setSelectedFile(null);
      refetch();
      queryClient.invalidateQueries();
      showToast('Proof of Payment uploaded successfully! Pending verification.', 'success');
    } catch (err) {
      alert('Failed to upload proof of payment: ' + (err.response?.data?.error || err.message));
    } finally {
      setIsUploading(false);
    }
  };

  const handleSimulateExpiry = async () => {
    if (!confirm('Are you sure you want to simulate license expiry? This will lock down the workspace.')) return;
    setIsSimulating(true);
    try {
      await settingsApi.simulateExpiry();
      await refetch();
      queryClient.invalidateQueries();
      showToast('Workspace expired simulation active!', 'success');
    } catch (err) {
      alert('Failed to simulate expiry: ' + err.message);
    } finally {
      setIsSimulating(false);
    }
  };

  const handleSimulateRenewal = async () => {
    setIsSimulating(true);
    try {
      await settingsApi.simulateRenewal();
      await refetch();
      queryClient.invalidateQueries();
      showToast('Workspace renewal simulated successfully!', 'success');
    } catch (err) {
      alert('Failed to simulate renewal: ' + err.message);
    } finally {
      setIsSimulating(false);
    }
  };

  useEffect(() => {
    if (settings && !isInitializedRef.current) {
      setForm({
        org_name: settings.org_name || '',
        event_title: settings.event_title || '',
        enable_player_registration: !!settings.enable_player_registration,
        enable_tv_adverts: settings.enable_tv_adverts !== false,
        enable_tv_post_event_beam: settings.enable_tv_post_event_beam !== false
      });
      setSponsors(settings.sponsors || []);

      if (settings.points_allocation) {
        const arr = Object.entries(settings.points_allocation).map(([pos, pts]) => ({
          position: parseInt(pos),
          points: parseInt(pts)
        })).sort((a, b) => a.position - b.position);
        setPointsAllocation(arr);
      } else {
        setPointsAllocation([]);
      }

      if (settings.relay_points_allocation) {
        const arr = Object.entries(settings.relay_points_allocation).map(([pos, pts]) => ({
          position: parseInt(pos),
          points: parseInt(pts)
        })).sort((a, b) => a.position - b.position);
        setRelayPointsAllocation(arr);
      } else {
        setRelayPointsAllocation([]);
      }
      setSchoolName(settings.billing?.billing_school_name || settings.org_name || '');
      setBillingAddress(settings.billing?.billing_address || '');
      setContactPerson(settings.billing?.billing_contact_person || '');
      setContactNumber(settings.billing?.billing_contact_number || '');

      const generatedInvNum = `INV-${(currentOrgSlug || 'kalife').toUpperCase()}-${new Date().getFullYear()}${String(new Date().getMonth() + 1).padStart(2, '0')}-${Math.floor(1000 + Math.random() * 9000)}`;
      setInvoiceNumber(generatedInvNum);

      if (settings?.billing?.status === 'suspended') {
        setActiveTab('billing');
      }

      isInitializedRef.current = true;
    }
  }, [settings]);

  const handleSave = async (e) => {
    e.preventDefault();
    setUpdateSuccess(false);
    try {
      isInitializedRef.current = false;
      await updateSettings.mutateAsync(form);
      setUpdateSuccess(true);
      setTimeout(() => setUpdateSuccess(false), 3000);
      showToast('General settings saved successfully!', 'success');
    } catch (err) {
      console.error(err);
    }
  };

  const handleReset = async (e) => {
    e.preventDefault();
    if (confirmText !== 'RESET') {
      alert('Please type RESET in the confirmation box to proceed.');
      return;
    }
    setResetSuccess(null);
    try {
      await resetDb.mutateAsync(resetType);
      setResetSuccess('Database reset completed successfully! You can now generate a new setup.');
      setConfirmText('');
    } catch (err) {
      console.error(err);
      alert('Reset failed: ' + err.message);
    }
  };

  const handleAddSponsor = () => {
    if (!newSponsor.name.trim()) return;
    setSponsors(prev => [...prev, { ...newSponsor, name: newSponsor.name.trim() }]);
    setNewSponsor({ name: '', logoUrl: '', tag: '', website: '' });
  };

  const handleRemoveSponsor = (idx) => {
    setSponsors(prev => prev.filter((_, i) => i !== idx));
  };

  const handleSaveSponsors = async () => {
    setSponsorSaving(true);
    setSponsorSuccess(false);
    try {
      isInitializedRef.current = false;
      await settingsApi.saveSponsors(sponsors);
      setSponsorSuccess(true);
      setTimeout(() => setSponsorSuccess(false), 3000);
      showToast('Sponsors saved successfully!', 'success');
    } catch (err) {
      console.error(err);
      alert('Failed to save sponsors: ' + err.message);
    } finally {
      setSponsorSaving(false);
    }
  };

  const handleCreateUser = async (e) => {
    e.preventDefault();
    try {
      await createUserMutation.mutateAsync(newUser);
      showToast('User account created successfully!', 'success');
    } catch (err) {
      alert('Failed to create user: ' + (err.response?.data?.error || err.message));
    }
  };

  if (isLoading) {
    return <div className="text-center py-8 text-gray-400">Loading settings...</div>;
  }

  if (!isAuthenticated || !isAdmin) {
    return (
      <div className="p-8 text-center bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 rounded-xl max-w-lg mx-auto mt-12 shadow-lg">
        <ShieldAlert className="w-12 h-12 mx-auto mb-3 text-red-500" />
        <h2 className="text-xl font-bold mb-1">Access Denied</h2>
        <p className="text-sm">You must be logged in as an official administrator to view or edit workspace settings.</p>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4">
      <div className="flex flex-col md:flex-row gap-8 items-start">
        {/* Sidebar Nav */}
        <div className="w-full md:w-64 shrink-0 flex flex-row md:flex-col overflow-x-auto md:overflow-x-visible pb-3 md:pb-0 gap-1.5 border-b md:border-b-0 md:border-r border-gray-200 dark:border-gray-800 pr-0 md:pr-6 scrollbar-none">
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-3 px-4 py-3 rounded-xl text-xs sm:text-sm font-semibold transition-all duration-205 whitespace-nowrap cursor-pointer ${isActive
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-950 shadow-md transform translate-x-0 md:translate-x-1'
                    : 'text-gray-500 dark:text-gray-400 hover:bg-gray-150/50 dark:hover:bg-gray-800/40'
                  }`}
              >
                <Icon size={16} className={isActive ? 'text-amber-500' : 'text-gray-400'} />
                <span>{tab.name}</span>
              </button>
            );
          })}
        </div>

        {/* Tab Content Panels */}
        <div className="flex-1 w-full space-y-6 animate-in fade-in slide-in-from-bottom-2 duration-300">
          {settings?.billing?.status === 'grace_period' && (
            <div className="p-4 bg-amber-500/10 border border-amber-500/20 text-amber-800 dark:text-amber-400 rounded-xl flex items-start gap-3 shadow-sm">
              <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
              <div>
                <h3 className="font-semibold text-sm">License Renewal Required</h3>
                <p className="text-xs mt-1 text-amber-700 dark:text-amber-300">
                  Your license expired on <strong>{settings.billing.expires_at ? new Date(settings.billing.expires_at).toLocaleDateString() : 'N/A'}</strong>. You are currently in a grace period and have <strong>{settings.billing.grace_days_remaining || 0} day(s)</strong> remaining to renew before system access is restricted.
                </p>
              </div>
            </div>
          )}
          {activeTab === 'general' && (
            <>
              {/* Edit Organization Info */}
              <form onSubmit={handleSave} className="k-card">
                <div className="flex items-center gap-2 mb-4">
                  <SettingsIcon size={18} className="text-blue-500" />
                  <h2 className="text-lg font-semibold">Organization Setup</h2>
                </div>
                <p className="text-sm text-gray-500 dark:text-gray-400 mb-6">
                  Configure the headers and details displayed across the entire Sports Manager interface.
                </p>

                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium mb-1.5">Organization / Host Name</label>
                    <input
                      type="text"
                      required
                      value={form.org_name}
                      onChange={(e) => setForm({ ...form, org_name: e.target.value })}
                      className="w-full px-3 py-2.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm"
                      placeholder="e.g. Oakridge High Sports"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium mb-1.5">Event / Tournament Title</label>
                    <input
                      type="text"
                      required
                      value={form.event_title}
                      onChange={(e) => setForm({ ...form, event_title: e.target.value })}
                      className="w-full px-3 py-2.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm"
                      placeholder="e.g. Inter-District Championship"
                    />
                  </div>

                  <div className="flex items-center gap-2 mt-4 pt-2 border-t border-gray-100 dark:border-gray-800">
                    <input
                      type="checkbox"
                      id="enable_player_registration"
                      checked={form.enable_player_registration}
                      onChange={(e) => setForm({ ...form, enable_player_registration: e.target.checked })}
                      className="w-4 h-4 text-blue-600 rounded border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 cursor-pointer"
                    />
                    <label htmlFor="enable_player_registration" className="text-sm font-medium select-none cursor-pointer">
                      Enable Player Registration & Team Sheets (Lineups)
                    </label>
                  </div>

                  <div className="flex items-center gap-2 mt-3 pt-2 border-t border-gray-100 dark:border-gray-800">
                    <input
                      type="checkbox"
                      id="enable_tv_adverts"
                      checked={form.enable_tv_adverts}
                      onChange={(e) => setForm({ ...form, enable_tv_adverts: e.target.checked })}
                      className="w-4 h-4 text-purple-600 rounded border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 cursor-pointer"
                    />
                    <label htmlFor="enable_tv_adverts" className="text-sm font-medium select-none cursor-pointer">
                      Enable TV Mode Adverts &amp; Live Announcements
                    </label>
                  </div>

                  <div className="flex items-start gap-2 mt-3 pt-2 border-t border-gray-100 dark:border-gray-800">
                    <input
                      type="checkbox"
                      id="enable_tv_post_event_beam"
                      checked={form.enable_tv_post_event_beam}
                      onChange={(e) => setForm({ ...form, enable_tv_post_event_beam: e.target.checked })}
                      className="w-4 h-4 mt-0.5 text-amber-500 rounded border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 cursor-pointer"
                    />
                    <div>
                      <label htmlFor="enable_tv_post_event_beam" className="text-sm font-medium select-none cursor-pointer">
                        Beam Heat / Event Results in TV Mode (2-Minute Spotlight)
                      </label>
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                        When placement results are logged (e.g. Athletics heats, Swimming finals), prominently beam them on TV mode for 2 minutes before returning to slideshow.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3 mt-6">
                  <button
                    type="submit"
                    disabled={updateSettings.isLoading}
                    className="k-btn k-btn-primary flex items-center gap-2 disabled:opacity-50"
                  >
                    <Save size={14} />
                    {updateSettings.isLoading ? 'Saving...' : 'Save Settings'}
                  </button>
                  {updateSuccess && (
                    <span className="text-sm text-green-600 dark:text-green-400 font-medium">Settings saved successfully!</span>
                  )}
                </div>
              </form>

              {/* Multi-Tournament Next Championship Setup Card */}
              <div className="k-card bg-gradient-to-br from-blue-50/70 to-indigo-50/50 dark:from-blue-950/25 dark:to-indigo-950/20 border-blue-200/90 dark:border-blue-900/40 shadow-sm">
                <div className="flex items-start justify-between gap-4 flex-wrap sm:flex-nowrap">
                  <div>
                    <div className="flex items-center gap-2 mb-1.5">
                      <div className="p-1.5 rounded-lg bg-blue-600/10 dark:bg-blue-400/10 text-blue-600 dark:text-blue-400">
                        <Trophy className="w-5 h-5" />
                      </div>
                      <h3 className="text-base font-bold text-slate-900 dark:text-white">Create Next Tournament Workspace</h3>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 max-w-xl leading-relaxed">
                      Hosting the next tournament or derby for <strong>{form.org_name || 'your school'}</strong>? Create a dedicated workspace within this account with instant cloning of participating teams, sports rules, and venues.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowCreateTournamentModal(true)}
                    className="shrink-0 flex items-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 rounded-xl shadow-sm shadow-blue-500/20 transition-all cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Create Next Tournament</span>
                  </button>
                </div>
              </div>

              {/* Create Tournament Modal */}
              <CreateTournamentModal
                isOpen={showCreateTournamentModal}
                onClose={() => setShowCreateTournamentModal(false)}
              />

              {/* Sponsors & Partners Ribbon */}
              <div className="k-card">
                <div className="flex items-center gap-2 mb-1">
                  <Star size={18} className="text-yellow-500" />
                  <h2 className="text-lg font-semibold">Sponsors &amp; Partners Ribbon</h2>
                </div>
                <p className="text-sm text-gray-500 dark:text-gray-400 mb-4">
                  Add event sponsors and partners. They will scroll across the bottom ribbon visible to all visitors.
                </p>

                {/* Media Manager Cross-reference banner */}
                <div className="mb-6 p-3.5 rounded-xl bg-purple-500/10 border border-purple-500/20 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2.5">
                    <Megaphone className="w-4 h-4 text-purple-600 dark:text-purple-400 shrink-0" />
                    <span className="text-gray-700 dark:text-gray-300 font-medium">
                      Looking for <strong>TV Mode High-Def 16:9 Posters, QR Codes, and Custom Dwell Times</strong>?
                    </span>
                  </div>
                  <Link
                    to="/media"
                    className="px-3 py-1.5 bg-purple-600 hover:bg-purple-700 text-white rounded-lg font-semibold transition-colors whitespace-nowrap inline-flex items-center gap-1.5 shrink-0"
                  >
                    <span>Open Media &amp; Adverts</span>
                    <ExternalLink size={12} />
                  </Link>
                </div>

                {/* Existing sponsors list */}
                <h3 className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-2">Current Sponsors ({sponsors.length})</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 mb-6">
                  {sponsors.length === 0 ? (
                    <p className="col-span-full text-xs text-gray-400 italic py-6 border border-dashed border-gray-250 dark:border-gray-800 rounded-xl text-center">
                      No sponsors added yet — default placeholders will be shown.
                    </p>
                  ) : (
                    sponsors.map((s, i) => (
                      <div key={i} className="flex items-center gap-3 p-3 rounded-xl bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-800 relative group">
                        {s.logoUrl ? (
                          <img
                            src={resolveUploadUrl(s.logoUrl)}
                            alt={s.name}
                            className="h-8 w-16 object-contain rounded"
                            onError={(e) => { e.target.style.display = 'none'; }}
                          />
                        ) : (
                          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-yellow-400 to-orange-500 flex items-center justify-center shrink-0">
                            <Star className="w-4 h-4 text-white" />
                          </div>
                        )}
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold truncate text-gray-900 dark:text-gray-100">{s.name}</p>
                          <p className="text-xs text-gray-450 dark:text-gray-400 truncate">{s.tag || 'Sponsor'}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveSponsor(i)}
                          className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/20 transition-colors"
                          title="Remove"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))
                  )}
                </div>

                {/* Add new sponsor form */}
                <div className="border border-dashed border-gray-300 dark:border-gray-700 rounded-xl p-4 space-y-4 bg-gray-50/30 dark:bg-gray-900/10">
                  <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Add New Sponsor</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-500 dark:text-gray-400">Name *</label>
                      <input
                        type="text"
                        value={newSponsor.name}
                        onChange={(e) => setNewSponsor(s => ({ ...s, name: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm"
                        placeholder="Acme Corp"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-500 dark:text-gray-400">Tag / Category</label>
                      <input
                        type="text"
                        value={newSponsor.tag}
                        onChange={(e) => setNewSponsor(s => ({ ...s, tag: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm"
                        placeholder="Gold Partner"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-500 dark:text-gray-400">Website URL (optional)</label>
                      <input
                        type="url"
                        value={newSponsor.website}
                        onChange={(e) => setNewSponsor(s => ({ ...s, website: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm"
                        placeholder="https://example.com"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-500 dark:text-gray-400">Logo Image</label>
                      {newSponsor.logoUrl ? (
                        <div className="flex items-center gap-2 p-2 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-lg relative">
                          <img
                            src={resolveUploadUrl(newSponsor.logoUrl)}
                            alt="Preview"
                            className="h-8 w-16 object-contain rounded"
                          />
                          <button
                            type="button"
                            onClick={() => setNewSponsor(s => ({ ...s, logoUrl: '' }))}
                            className="text-[10px] text-red-500 font-semibold hover:underline"
                          >
                            Remove
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-center p-2 border border-dashed border-gray-300 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-900 hover:bg-gray-50 dark:hover:bg-gray-850 cursor-pointer relative min-h-[38px]">
                          <input
                            type="file"
                            accept="image/*"
                            onChange={async (e) => {
                              const file = e.target.files[0];
                              if (!file) return;
                              setNewSponsor(s => ({ ...s, logoUrl: 'uploading' }));
                              try {
                                const res = await uploadApi.uploadSponsorLogo(file);
                                setNewSponsor(s => ({ ...s, logoUrl: res.data.logoUrl }));
                              } catch (err) {
                                alert('Upload failed: ' + err.message);
                                setNewSponsor(s => ({ ...s, logoUrl: '' }));
                              }
                            }}
                            className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                          />
                          <span className="text-[10px] font-semibold text-purple-600 dark:text-purple-400">
                            {newSponsor.logoUrl === 'uploading' ? 'Uploading Logo...' : 'Upload Image File'}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddSponsor}
                    disabled={!newSponsor.name.trim() || newSponsor.logoUrl === 'uploading'}
                    className="k-btn flex items-center gap-2 disabled:opacity-40"
                  >
                    <Plus size={14} />
                    Add to List
                  </button>
                </div>

                {/* Save sponsors button */}
                <div className="flex items-center gap-3 mt-6 pt-4 border-t border-gray-100 dark:border-gray-800">
                  <button
                    type="button"
                    onClick={handleSaveSponsors}
                    disabled={sponsorSaving}
                    className="k-btn k-btn-primary flex items-center gap-2 disabled:opacity-50"
                  >
                    <Save size={14} />
                    {sponsorSaving ? 'Saving...' : 'Save Sponsors'}
                  </button>
                  {sponsorSuccess && (
                    <span className="text-sm text-green-600 dark:text-green-400 font-medium">Sponsors saved! Ribbon updated.</span>
                  )}
                </div>
              </div>
            </>
          )}

          {activeTab === 'points' && (
            <div className="k-card">
              <div className="flex items-center gap-2 mb-1">
                <Award size={18} className="text-amber-500" />
                <h2 className="text-lg font-semibold">Points Allocation &amp; Positions</h2>
              </div>
              <p className="text-sm text-gray-500 dark:text-gray-400 mb-5">
                Configure the points awarded to teams based on their position/placement in Athletics and Swimming events. You can define separate point schedules for Individual events and Relay events.
              </p>

              {/* Sub-tab navigation: Individual vs Relays */}
              <div className="flex items-center gap-2 p-1 bg-gray-100 dark:bg-gray-800 rounded-xl mb-5">
                <button
                  type="button"
                  onClick={() => setPointsSubTab('individual')}
                  className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${pointsSubTab === 'individual'
                      ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 shadow-sm'
                      : 'text-gray-500 hover:text-gray-900 dark:hover:text-gray-200'
                    }`}
                >
                  <span>🏃 Individual Events Points</span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 font-mono">
                    {pointsAllocation.length} positions
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setPointsSubTab('relays')}
                  className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer ${pointsSubTab === 'relays'
                      ? 'bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 shadow-sm'
                      : 'text-gray-500 hover:text-gray-900 dark:hover:text-gray-200'
                    }`}
                >
                  <span>🤝 Relay Events Points</span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono ${relayPointsAllocation.length > 0
                      ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                      : 'bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-400'
                    }`}>
                    {relayPointsAllocation.length > 0 ? `${relayPointsAllocation.length} positions` : 'Uses Individual'}
                  </span>
                </button>
              </div>

              {/* TAB 1: INDIVIDUAL POINTS */}
              {pointsSubTab === 'individual' && (
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-gray-500">
                      Standard / Individual Event Placements
                    </p>
                    <span className="text-[11px] text-gray-400">
                      Applies to individual sprints, field events, and individual swims
                    </span>
                  </div>

                  {pointsAllocation.length === 0 ? (
                    <div className="p-3.5 bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-400 rounded-xl text-sm mb-4">
                      <strong>Not Configured:</strong> No points allocation has been configured yet. Administrators must set this up from the onset.
                    </div>
                  ) : (
                    <div className="space-y-2 mb-5">
                      {pointsAllocation.map((p, idx) => (
                        <div key={p.position} className="flex items-center gap-3 p-3 rounded-xl bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-800">
                          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-amber-400 to-orange-500 flex items-center justify-center shrink-0">
                            <span className="text-white text-xs font-bold font-mono">#{p.position}</span>
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-semibold">Position {p.position}</p>
                            <p className="text-xs text-gray-400 flex items-center gap-1">
                              Awards <strong className="text-gray-800 dark:text-gray-200">{p.points}</strong> point{p.points !== 1 ? 's' : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type="number"
                              min={0}
                              value={p.points}
                              onChange={(e) => {
                                const raw = e.target.value;
                                const val = raw === '' ? '' : (isNaN(parseInt(raw, 10)) ? 0 : Math.max(0, parseInt(raw, 10)));
                                setPointsAllocation(prev => prev.map((item, i) => i === idx ? { ...item, points: val } : item));
                              }}
                              className="w-20 px-2 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm text-center font-semibold"
                              placeholder="0"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                setPointsAllocation(prev => prev.filter((_, i) => i !== idx));
                              }}
                              className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/20 transition-colors cursor-pointer"
                              title="Remove position"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Add new position form */}
                  <div className="border border-dashed border-gray-300 dark:border-gray-700 rounded-xl p-4 space-y-3 bg-gray-50/50 dark:bg-gray-900/10">
                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Add Position Allocation (Individual)</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium mb-1 text-gray-500">Position * (e.g. 1, 2, 3)</label>
                        <input
                          type="number"
                          min={1}
                          value={newPoint.position}
                          onChange={(e) => setNewPoint(s => ({ ...s, position: parseInt(e.target.value) || '' }))}
                          className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-semibold"
                          placeholder="1"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium mb-1 text-gray-500">Points * (e.g. 10, 7, 5, 0)</label>
                        <input
                          type="number"
                          min={0}
                          value={newPoint.points}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setNewPoint(s => ({
                              ...s,
                              points: raw === '' ? '' : (isNaN(parseInt(raw, 10)) ? '' : Math.max(0, parseInt(raw, 10)))
                            }));
                          }}
                          className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-semibold"
                          placeholder="0"
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (!newPoint.position || newPoint.points === '' || isNaN(newPoint.points)) return;
                        const parsedPoints = Number(newPoint.points);
                        if (parsedPoints < 0) return;
                        if (pointsAllocation.some(p => p.position === newPoint.position)) {
                          alert(`Position ${newPoint.position} is already configured.`);
                          return;
                        }
                        setPointsAllocation(prev => [...prev, { position: newPoint.position, points: parsedPoints }].sort((a, b) => a.position - b.position));
                        setNewPoint({ position: '', points: '' });
                      }}
                      disabled={!newPoint.position || newPoint.points === '' || isNaN(newPoint.points) || Number(newPoint.points) < 0}
                      className="k-btn flex items-center gap-2 disabled:opacity-40 cursor-pointer"
                    >
                      <Plus size={14} />
                      Add Position
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 2: RELAY POINTS */}
              {pointsSubTab === 'relays' && (
                <div>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                        Relay Events Point Schedule
                      </p>
                      <p className="text-[11px] text-gray-400">
                        Applies to 4x100m, 4x25m, 4x50m, 4x400m, and Medley Relays
                      </p>
                    </div>

                    {/* Quick Presets for Relays */}
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => {
                          if (pointsAllocation.length === 0) {
                            alert('Please configure Individual Events Points first.');
                            return;
                          }
                          setRelayPointsAllocation(pointsAllocation.map(p => ({
                            position: p.position,
                            points: Math.round(Number(p.points) * 2)
                          })));
                          showToast('Relay points set to 2x Individual points!', 'success');
                        }}
                        className="px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-900/60 border border-emerald-300 dark:border-emerald-800 transition-colors cursor-pointer"
                        title="Double points standard for team relays"
                      >
                        ⚡ 2x Individual (Double)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (pointsAllocation.length === 0) {
                            alert('Please configure Individual Events Points first.');
                            return;
                          }
                          setRelayPointsAllocation(pointsAllocation.map(p => ({
                            position: p.position,
                            points: Math.round(Number(p.points) * 1.5)
                          })));
                          showToast('Relay points set to 1.5x Individual points!', 'success');
                        }}
                        className="px-2.5 py-1 rounded-lg text-xs font-bold bg-blue-50 text-blue-700 hover:bg-blue-100 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-900/60 border border-blue-300 dark:border-blue-800 transition-colors cursor-pointer"
                      >
                        ⚡ 1.5x
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (pointsAllocation.length === 0) {
                            alert('Please configure Individual Events Points first.');
                            return;
                          }
                          setRelayPointsAllocation(pointsAllocation.map(p => ({ ...p })));
                          showToast('Copied individual points to relays!', 'success');
                        }}
                        className="px-2.5 py-1 rounded-lg text-xs font-medium bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 transition-colors cursor-pointer"
                      >
                        Copy Individual
                      </button>
                      {relayPointsAllocation.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            if (confirm('Clear custom relay points? Relays will automatically fall back to Individual Event Points.')) {
                              setRelayPointsAllocation([]);
                            }
                          }}
                          className="px-2 py-1 rounded-lg text-xs text-red-500 hover:bg-red-50 dark:hover:bg-red-950/20 transition-colors cursor-pointer"
                          title="Reset to Individual Points fallback"
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  </div>

                  {relayPointsAllocation.length === 0 ? (
                    <div className="p-4 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/50 text-blue-800 dark:text-blue-300 rounded-xl text-xs mb-4">
                      <div className="font-semibold mb-1">ℹ️ Currently using Individual Event Points for Relays</div>
                      <div>
                        Relays currently award the exact same points as individual events. To award higher points (e.g. double points for relays), click <strong className="underline cursor-pointer" onClick={() => {
                          if (pointsAllocation.length > 0) {
                            setRelayPointsAllocation(pointsAllocation.map(p => ({ position: p.position, points: p.points * 2 })));
                          }
                        }}>⚡ 2x Individual (Double)</strong> above or add custom position allocations below.
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2 mb-5">
                      {relayPointsAllocation.map((p, idx) => (
                        <div key={p.position} className="flex items-center gap-3 p-3 rounded-xl bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-800">
                          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-emerald-400 to-teal-500 flex items-center justify-center shrink-0">
                            <span className="text-white text-xs font-bold font-mono">#{p.position}</span>
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-semibold">Relay Position {p.position}</p>
                            <p className="text-xs text-gray-400 flex items-center gap-1">
                              Awards <strong className="text-emerald-700 dark:text-emerald-300">{p.points}</strong> point{p.points !== 1 ? 's' : ''} in Relays
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type="number"
                              min={0}
                              value={p.points}
                              onChange={(e) => {
                                const raw = e.target.value;
                                const val = raw === '' ? '' : (isNaN(parseInt(raw, 10)) ? 0 : Math.max(0, parseInt(raw, 10)));
                                setRelayPointsAllocation(prev => prev.map((item, i) => i === idx ? { ...item, points: val } : item));
                              }}
                              className="w-20 px-2 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm text-center font-semibold"
                              placeholder="0"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                setRelayPointsAllocation(prev => prev.filter((_, i) => i !== idx));
                              }}
                              className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/20 transition-colors cursor-pointer"
                              title="Remove position"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Add new relay position form */}
                  <div className="border border-dashed border-gray-300 dark:border-gray-700 rounded-xl p-4 space-y-3 bg-gray-50/50 dark:bg-gray-900/10">
                    <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">Add Position Allocation (Relays)</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium mb-1 text-gray-500">Position * (e.g. 1, 2, 3)</label>
                        <input
                          type="number"
                          min={1}
                          value={newRelayPoint.position}
                          onChange={(e) => setNewRelayPoint(s => ({ ...s, position: parseInt(e.target.value) || '' }))}
                          className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-semibold"
                          placeholder="1"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium mb-1 text-gray-500">Points * (e.g. 20, 14, 10, 0)</label>
                        <input
                          type="number"
                          min={0}
                          value={newRelayPoint.points}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setNewRelayPoint(s => ({
                              ...s,
                              points: raw === '' ? '' : (isNaN(parseInt(raw, 10)) ? '' : Math.max(0, parseInt(raw, 10)))
                            }));
                          }}
                          className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-semibold"
                          placeholder="0"
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (!newRelayPoint.position || newRelayPoint.points === '' || isNaN(newRelayPoint.points)) return;
                        const parsedPoints = Number(newRelayPoint.points);
                        if (parsedPoints < 0) return;
                        if (relayPointsAllocation.some(p => p.position === newRelayPoint.position)) {
                          alert(`Relay Position ${newRelayPoint.position} is already configured.`);
                          return;
                        }
                        setRelayPointsAllocation(prev => [...prev, { position: newRelayPoint.position, points: parsedPoints }].sort((a, b) => a.position - b.position));
                        setNewRelayPoint({ position: '', points: '' });
                      }}
                      disabled={!newRelayPoint.position || newRelayPoint.points === '' || isNaN(newRelayPoint.points) || Number(newRelayPoint.points) < 0}
                      className="k-btn flex items-center gap-2 disabled:opacity-40 cursor-pointer"
                    >
                      <Plus size={14} />
                      Add Relay Position
                    </button>
                  </div>
                </div>
              )}

              {/* Save button (Saves both Individual and Relay points) */}
              <div className="flex items-center gap-3 mt-5 pt-4 border-t border-gray-150 dark:border-gray-800">
                <button
                  type="button"
                  onClick={async () => {
                    setPointsSaving(true);
                    setPointsSuccess(false);
                    try {
                      const obj = {};
                      pointsAllocation.forEach(p => {
                        obj[p.position] = p.points === '' ? 0 : Number(p.points);
                      });
                      const relayObj = {};
                      relayPointsAllocation.forEach(p => {
                        relayObj[p.position] = p.points === '' ? 0 : Number(p.points);
                      });
                      isInitializedRef.current = false;
                      await updateSettings.mutateAsync({
                        points_allocation: pointsAllocation.length > 0 ? obj : null,
                        relay_points_allocation: relayPointsAllocation.length > 0 ? relayObj : null
                      });
                      setPointsSuccess(true);
                      setTimeout(() => setPointsSuccess(false), 3000);
                      showToast('Points allocation saved successfully!', 'success');
                    } catch (err) {
                      console.error(err);
                      alert('Failed to save points allocation: ' + err.message);
                    } finally {
                      setPointsSaving(false);
                    }
                  }}
                  disabled={pointsSaving}
                  className="k-btn k-btn-primary flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  <Save size={14} />
                  {pointsSaving ? 'Saving...' : 'Save Points Allocation'}
                </button>
                {pointsSuccess && (
                  <span className="text-sm text-green-600 dark:text-green-400 font-medium">Points allocation saved successfully!</span>
                )}
              </div>
            </div>
          )}

          {activeTab === 'sports_venues' && (
            <>
              {/* Sport Management */}
              <div className="k-card">
                <div className="flex items-center gap-2 mb-1">
                  <Award size={18} className="text-blue-500" />
                  <h2 className="text-lg font-semibold">Sporting Disciplines</h2>
                </div>
                <p className="text-sm text-gray-500 dark:text-gray-400 mb-5">
                  Configure sporting disciplines and custom scoring formats (Points-based or Placement-based) for this organization.
                </p>

                {/* Existing Sports List */}
                <div className="space-y-2 mb-6">
                  {loadingSports ? (
                    <div className="text-xs text-gray-400 italic py-2">Loading sports...</div>
                  ) : sports?.length === 0 ? (
                    <p className="text-xs text-gray-400 italic py-3 border border-dashed border-gray-200 dark:border-gray-800 rounded-lg text-center">
                      No sports registered yet. Add a new sport below to get started.
                    </p>
                  ) : (
                    sports?.map((s) => {
                      const sys = detectSportScoringSystem(s.name, s);
                      const rules = s.scoring_rules || {};
                      return (
                        <div key={s.id} className="flex justify-between items-center p-3 rounded-xl bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-800">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="text-sm font-semibold">{s.name}</p>
                              {sys === 'sets_games' && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-lime-100 text-lime-800 dark:bg-lime-950/50 dark:text-lime-300 border border-lime-200 dark:border-lime-800">
                                  🎾 Sets &amp; Games (Best of {rules.max_sets || 3} · {rules.games_per_set || 6}g/set)
                                </span>
                              )}
                              {sys === 'cricket_runs' && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
                                  🏏 Runs, Wickets &amp; ICC NRR ({rules.default_overs || 20} Overs)
                                </span>
                              )}
                              {sys === 'bonus_points' && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 dark:bg-purple-950/50 dark:text-purple-300 border border-purple-200 dark:border-purple-800">
                                  🏉 Bonus Points
                                </span>
                              )}
                              {sys === 'placement' && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                                  🏅 Placement &amp; Medals
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-gray-400 mt-0.5">
                              {sys === 'placement'
                                ? 'Placement / Heats & Medals'
                                : sys === 'sets_games'
                                  ? `Win: ${rules.win_points ?? s.win_points ?? 2} pts · Loss: ${rules.loss_points ?? 0} pts — Ranked by Sets & Games Differential`
                                  : sys === 'cricket_runs'
                                    ? `Win: ${rules.win_points ?? s.win_points ?? 2} pts · Tie/NR: ${rules.tie_points ?? s.draw_points ?? 1} pt — Ranked by Points & Net Run Rate (NRR)`
                                    : `Points (Win: ${s.win_points} pts, Draw: ${s.draw_points} pts) — ${s.scoring_type === 'single' ? 'Single Round-Robin' :
                                      s.scoring_type === 'double' ? 'Double Round-Robin' :
                                        s.scoring_type === 'group' ? 'Group Stage' :
                                          s.scoring_type === 'playoff' ? 'Single Elimination Playoff' : 'Points-based'
                                    }`}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeleteSport(s.id)}
                            className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/20 transition-colors"
                            title="Delete Sport"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Add Sport Form */}
                <form onSubmit={handleCreateSport} className="border border-dashed border-gray-300 dark:border-gray-700 rounded-xl p-4 space-y-3.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-gray-555 uppercase tracking-wider">Add New Sport</p>
                    <span className="text-[11px] text-gray-400">Quick select a discipline preset or type any custom sport name</span>
                  </div>

                  {/* Quick 1-Click Discipline Presets */}
                  <div className="flex flex-wrap gap-1.5">
                    {SPORT_DISCIPLINE_PRESETS.map((preset) => {
                      const active = newSport.name.trim().toLowerCase() === preset.name.toLowerCase();
                      return (
                        <button
                          key={preset.key}
                          type="button"
                          onClick={() => handleApplySportPreset(preset)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all cursor-pointer ${active
                              ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                              : 'bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:border-blue-400 hover:bg-blue-50/40 dark:hover:bg-blue-950/30'
                            }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-550">Sport Name *</label>
                      <input
                        type="text"
                        required
                        value={newSport.name}
                        onChange={(e) => handleSportNameChange(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm"
                        placeholder="e.g. Tennis, Cricket, Boys T20, Netball"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-550">Scoring Engine</label>
                      <select
                        value={newSport.scoring_type === 'placement' ? 'placement' : (newSport.scoring_system || 'standard_points')}
                        onChange={(e) => {
                          const val = e.target.value;
                          const rules = getDefaultSportRules(val, newSport.name);
                          setNewSport((s) => ({
                            ...s,
                            scoring_system: val,
                            scoring_type: val === 'placement' ? 'placement' : (s.scoring_type === 'placement' ? 'points' : s.scoring_type),
                            scoring_rules: rules,
                            win_points: rules.win_points ?? (val === 'placement' ? 0 : 3),
                            draw_points: rules.tie_points ?? rules.draw_points ?? 0,
                            system_manually_set: true
                          }));
                        }}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-medium"
                      >
                        <option value="standard_points">Standard Goals / Points (Soccer, Netball, Basketball)</option>
                        <option value="sets_games">🎾 Tennis / Racquet — Sets &amp; Games</option>
                        <option value="cricket_runs">🏏 Cricket — Runs, Wickets, Overs &amp; NRR</option>
                        <option value="bonus_points">🏉 Rugby — Try &amp; Losing Bonus Points</option>
                        <option value="placement">🏅 Placement / Heats (Athletics &amp; Swimming)</option>
                      </select>
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-xs font-medium text-gray-550">Competition Structure</label>
                        <button
                          type="button"
                          onClick={() => setIsFormatModalOpen(true)}
                          className="inline-flex items-center gap-1 text-[11px] text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 hover:underline font-medium cursor-pointer"
                        >
                          <HelpCircle size={12} />
                          <span>Guide</span>
                        </button>
                      </div>
                      <select
                        value={newSport.scoring_type}
                        onChange={(e) => {
                          const val = e.target.value;
                          setNewSport((s) => ({
                            ...s,
                            scoring_type: val,
                            scoring_system: val === 'placement' ? 'placement' : (s.scoring_system === 'placement' ? detectSportScoringSystem(s.name) : s.scoring_system)
                          }));
                        }}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-medium"
                      >
                        <option value="points">Points-based (Flexible)</option>
                        <option value="single">Single Round-Robin — Each pair plays once</option>
                        <option value="double">Double Round-Robin — Home &amp; Away</option>
                        <option value="group">Group Stage — Multi-pool Round-Robin</option>
                        <option value="playoff">Single Elimination Knockout</option>
                        <option value="placement">Placement-Based (Athletics &amp; Aquatics)</option>
                      </select>
                    </div>
                  </div>

                  {/* Tennis (Sets & Games) Specific Configuration */}
                  {newSport.scoring_type !== 'placement' && newSport.scoring_system === 'sets_games' && (
                    <div className="p-3 rounded-xl bg-lime-50/70 dark:bg-lime-950/20 border border-lime-200 dark:border-lime-900/50 space-y-2.5">
                      <div className="flex items-center justify-between text-xs font-bold text-lime-800 dark:text-lime-300">
                        <span>🎾 Tennis / Sets &amp; Games Scoring Active</span>
                        <span className="text-[10px] font-medium opacity-80">Set-by-set scorepad + live 15-30-40-AD tracker</span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-[11px] font-medium mb-1 text-gray-600 dark:text-gray-300">Match Format</label>
                          <select
                            value={newSport.scoring_rules?.max_sets || 3}
                            onChange={(e) => {
                              const maxSets = parseInt(e.target.value, 10) || 3;
                              const setsToWin = Math.ceil(maxSets / 2);
                              setNewSport((s) => ({
                                ...s,
                                scoring_rules: { ...(s.scoring_rules || {}), max_sets: maxSets, sets_to_win: setsToWin }
                              }));
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-semibold"
                          >
                            <option value={3}>Best of 3 Sets (First to 2)</option>
                            <option value={5}>Best of 5 Sets (First to 3)</option>
                            <option value={1}>Single Pro Set (1 Set)</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium mb-1 text-gray-600 dark:text-gray-300">Games / Points per Set</label>
                          <input
                            type="number"
                            min={1}
                            max={30}
                            value={newSport.scoring_rules?.games_per_set ?? 6}
                            onChange={(e) => {
                              const gps = Math.max(1, parseInt(e.target.value, 10) || 6);
                              setNewSport((s) => ({
                                ...s,
                                scoring_rules: { ...(s.scoring_rules || {}), games_per_set: gps }
                              }));
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-semibold"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium mb-1 text-gray-600 dark:text-gray-300">Match Win Points</label>
                          <input
                            type="number"
                            min={0}
                            value={newSport.win_points}
                            onChange={(e) => setNewSport((s) => ({ ...s, win_points: Math.max(0, parseInt(e.target.value, 10) || 0) }))}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-semibold"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Cricket (Runs, Wickets, Overs & NRR) Specific Configuration */}
                  {newSport.scoring_type !== 'placement' && newSport.scoring_system === 'cricket_runs' && (
                    <div className="p-3 rounded-xl bg-sky-50/70 dark:bg-sky-950/20 border border-sky-200 dark:border-sky-900/50 space-y-2.5">
                      <div className="flex items-center justify-between text-xs font-bold text-sky-800 dark:text-sky-300">
                        <span>🏏 Cricket Scoring &amp; ICC Net Run Rate (NRR) Active</span>
                        <span className="text-[10px] font-medium opacity-80">Runs/Wickets/Overs + ball-by-ball pad</span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <div>
                          <label className="block text-[11px] font-medium mb-1 text-gray-600 dark:text-gray-300">Overs per Innings</label>
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={newSport.scoring_rules?.default_overs ?? 20}
                            onChange={(e) => {
                              const ov = Math.max(1, parseInt(e.target.value, 10) || 20);
                              setNewSport((s) => ({
                                ...s,
                                scoring_rules: { ...(s.scoring_rules || {}), default_overs: ov }
                              }));
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-semibold"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium mb-1 text-gray-600 dark:text-gray-300">Max Wickets</label>
                          <input
                            type="number"
                            min={1}
                            max={15}
                            value={newSport.scoring_rules?.max_wickets ?? 10}
                            onChange={(e) => {
                              const w = Math.max(1, parseInt(e.target.value, 10) || 10);
                              setNewSport((s) => ({
                                ...s,
                                scoring_rules: { ...(s.scoring_rules || {}), max_wickets: w }
                              }));
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-semibold"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium mb-1 text-gray-600 dark:text-gray-300">Win Points</label>
                          <input
                            type="number"
                            min={0}
                            value={newSport.win_points}
                            onChange={(e) => setNewSport((s) => ({ ...s, win_points: Math.max(0, parseInt(e.target.value, 10) || 0) }))}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-semibold"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium mb-1 text-gray-600 dark:text-gray-300">Tie / No Result Pts</label>
                          <input
                            type="number"
                            min={0}
                            value={newSport.draw_points}
                            onChange={(e) => setNewSport((s) => ({ ...s, draw_points: Math.max(0, parseInt(e.target.value, 10) || 0) }))}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-semibold"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Standard / Bonus Points Win/Draw Configuration */}
                  {newSport.scoring_type !== 'placement' && newSport.scoring_system !== 'sets_games' && newSport.scoring_system !== 'cricket_runs' && (
                    <div className="grid grid-cols-2 gap-3 pt-1">
                      <div>
                        <label className="block text-xs font-medium mb-1 text-gray-550">Win Points</label>
                        <input
                          type="number"
                          min={0}
                          value={newSport.win_points}
                          onChange={(e) => setNewSport(s => ({ ...s, win_points: parseInt(e.target.value, 10) || 0 }))}
                          className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium mb-1 text-gray-555">Draw Points</label>
                        <input
                          type="number"
                          min={0}
                          value={newSport.draw_points}
                          onChange={(e) => setNewSport(s => ({ ...s, draw_points: parseInt(e.target.value, 10) || 0 }))}
                          className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm"
                        />
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={createSportMutation.isLoading || !newSport.name.trim()}
                    className="k-btn flex items-center gap-2 disabled:opacity-40 mt-2"
                  >
                    <Plus size={14} />
                    {createSportMutation.isLoading ? 'Adding...' : 'Add Sport'}
                  </button>
                </form>
              </div>

              {/* Venue Management */}
              <div className="k-card">
                <div className="flex items-center gap-2 mb-1">
                  <MapPin size={18} className="text-emerald-500" />
                  <h2 className="text-lg font-semibold">Venue Management</h2>
                </div>
                <p className="text-sm text-gray-500 dark:text-gray-400 mb-5">
                  Configure physical courts, fields, and pitches available for scheduling fixtures in this organization.
                </p>

                {/* Existing Venues List */}
                <div className="space-y-2 mb-6">
                  {loadingVenues ? (
                    <div className="text-xs text-gray-400 italic py-2">Loading venues...</div>
                  ) : venues?.length === 0 ? (
                    <p className="text-xs text-gray-400 italic py-3 border border-dashed border-gray-200 dark:border-gray-800 rounded-lg text-center">
                      No venues registered yet. Generate fixtures to create them or add new ones below.
                    </p>
                  ) : (
                    venues?.map((v) => (
                      <div key={v.id} className="flex justify-between items-center p-3 rounded-xl bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-800">
                        <div>
                          <p className="text-sm font-semibold">{v.name}</p>
                          <p className="text-xs text-gray-400 capitalize">{v.type}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteVenue(v.id)}
                          className="p-1.5 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/20 transition-colors"
                          title="Delete Venue"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))
                  )}
                </div>

                {/* Add Venue Form */}
                <form onSubmit={handleCreateVenue} className="border border-dashed border-gray-300 dark:border-gray-700 rounded-xl p-4 space-y-3">
                  <p className="text-xs font-semibold text-gray-555 uppercase tracking-wider">Add New Venue</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-550">Venue Name *</label>
                      <input
                        type="text"
                        required
                        value={newVenue.name}
                        onChange={(e) => setNewVenue(s => ({ ...s, name: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm"
                        placeholder="e.g. Soccer Pitch A, VB Court 1"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-550">Venue Type</label>
                      <select
                        value={newVenue.type}
                        onChange={(e) => setNewVenue(s => ({ ...s, type: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm"
                      >
                        <option value="court">Court (Tennis / Basketball / Netball)</option>
                        <option value="oval">Cricket Oval</option>
                        <option value="pitch">Pitch (Soccer / Rugby / Hockey)</option>
                        <option value="field">Field</option>
                        <option value="track">Track</option>
                        <option value="pool">Pool</option>
                        <option value="area">Area</option>
                      </select>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={createVenueMutation.isLoading || !newVenue.name.trim()}
                    className="k-btn flex items-center gap-2 disabled:opacity-40 mt-2"
                  >
                    <Plus size={14} />
                    {createVenueMutation.isLoading ? 'Adding...' : 'Add Venue'}
                  </button>
                </form>
              </div>
            </>
          )}

          {activeTab === 'users' && (
            <div className="k-card">
              <div className="flex items-center gap-2 mb-1">
                <Users size={18} className="text-purple-500" />
                <h2 className="text-lg font-semibold">Team Management</h2>
              </div>
              <p className="text-sm text-gray-500 dark:text-gray-400 mb-5">
                Manage access for your organization. Scorekeepers can update live scores but cannot change settings or generate fixtures.
              </p>

              {/* Existing Users List */}
              <div className="space-y-2 mb-6">
                {loadingUsers ? (
                  <div className="text-xs text-gray-400 italic py-2">Loading users...</div>
                ) : (
                  teamUsers?.map((u) => (
                    <div key={u.id} className="flex justify-between items-center p-3 rounded-xl bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-800 flex-wrap sm:flex-nowrap gap-2">
                      <div>
                        <p className="text-sm font-semibold">{u.name}</p>
                        <p className="text-xs text-gray-400">{u.email}</p>
                      </div>
                      <div className="flex items-center gap-3 ml-auto sm:ml-0">
                        <div className={`px-2 py-1 rounded text-xs font-medium ${u.role === 'admin'
                            ? 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400'
                            : u.role === 'media_manager'
                              ? 'bg-pink-100 text-pink-700 dark:bg-pink-900/30 dark:text-pink-400'
                              : u.role === 'scorekeeper'
                                ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400'
                                : 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-400'
                          }`}>
                          {u.role === 'media_manager' ? 'MEDIA MANAGER' : u.role.toUpperCase()}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleEditUserClick(u)}
                          className="p-1 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
                          title="Edit User"
                        >
                          <SettingsIcon className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteUserClick(u.id)}
                          className="p-1 rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-950/20 transition-colors cursor-pointer"
                          title="Delete User"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Edit/Add User Form Toggle */}
              {editingUser ? (
                <form onSubmit={handleUpdateUserSubmit} className="border border-solid border-blue-500 dark:border-blue-700 rounded-xl p-4 space-y-3 bg-blue-500/5">
                  <div className="flex justify-between items-center mb-1">
                    <p className="text-xs font-semibold text-blue-700 dark:text-blue-400 uppercase tracking-wider">Edit User: {editingUser.name}</p>
                    <button
                      type="button"
                      onClick={() => setEditingUser(null)}
                      className="text-xs text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-555">Name *</label>
                      <input
                        type="text"
                        required
                        value={editForm.name}
                        onChange={(e) => setEditForm(s => ({ ...s, name: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-555">Email *</label>
                      <input
                        type="email"
                        required
                        value={editForm.email}
                        onChange={(e) => setEditForm(s => ({ ...s, email: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-555">New Password (leave blank to keep current)</label>
                      <div className="relative">
                        <input
                          type={showEditPassword ? "text" : "password"}
                          value={editForm.password}
                          onChange={(e) => setEditForm(s => ({ ...s, password: e.target.value }))}
                          className="w-full px-3 py-2 pr-10 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm"
                          placeholder="••••••••"
                        />
                        <button
                          type="button"
                          onClick={() => setShowEditPassword(!showEditPassword)}
                          className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-650 dark:hover:text-gray-300 cursor-pointer"
                        >
                          {showEditPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-555">Role</label>
                      <select
                        value={editForm.role}
                        onChange={(e) => setEditForm(s => ({ ...s, role: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm"
                      >
                        <option value="scorekeeper">Scorekeeper</option>
                        <option value="media_manager">Media &amp; Sponsor Manager</option>
                        <option value="admin">Admin</option>
                        <option value="viewer">Viewer</option>
                      </select>
                    </div>
                  </div>
                  <div className="flex gap-2 pt-2">
                    <button
                      type="submit"
                      disabled={updateUserMutation.isLoading}
                      className="k-btn k-btn-primary flex items-center gap-2 text-xs font-semibold py-1.5 px-3 rounded-lg cursor-pointer"
                    >
                      {updateUserMutation.isLoading ? 'Saving...' : 'Save Changes'}
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleCreateUser} className="border border-dashed border-gray-300 dark:border-gray-700 rounded-xl p-4 space-y-3">
                  <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Add New User</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-500">Name *</label>
                      <input
                        type="text"
                        required
                        value={newUser.name}
                        onChange={(e) => setNewUser(s => ({ ...s, name: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm"
                        placeholder="John Doe"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-500">Email *</label>
                      <input
                        type="email"
                        required
                        value={newUser.email}
                        onChange={(e) => setNewUser(s => ({ ...s, email: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm"
                        placeholder="john@example.com"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-500">Password *</label>
                      <div className="relative">
                        <input
                          type={showNewPassword ? "text" : "password"}
                          required
                          value={newUser.password}
                          onChange={(e) => setNewUser(s => ({ ...s, password: e.target.value }))}
                          className="w-full px-3 py-2 pr-10 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 text-sm"
                          placeholder="••••••••"
                        />
                        <button
                          type="button"
                          onClick={() => setShowNewPassword(!showNewPassword)}
                          className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-650 dark:hover:text-gray-300 cursor-pointer"
                        >
                          {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-500">Role</label>
                      <select
                        value={newUser.role}
                        onChange={(e) => setNewUser(s => ({ ...s, role: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm"
                      >
                        <option value="scorekeeper">Scorekeeper</option>
                        <option value="media_manager">Media &amp; Sponsor Manager</option>
                        <option value="admin">Admin</option>
                        <option value="viewer">Viewer</option>
                      </select>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={createUserMutation.isLoading || !newUser.name || !newUser.email || !newUser.password}
                    className="k-btn flex items-center gap-2 disabled:opacity-40 mt-2 cursor-pointer"
                  >
                    <Plus size={14} />
                    {createUserMutation.isLoading ? 'Creating...' : 'Create User'}
                  </button>
                </form>
              )}

              {createdUserCredentials && (
                <div className="mt-4 p-4 rounded-xl bg-blue-500/10 border border-blue-500/20 space-y-3">
                  <p className="text-sm font-semibold text-blue-700 dark:text-blue-400">User Created Successfully!</p>
                  <p className="text-xs text-gray-600 dark:text-gray-400">
                    Copy the invitation details below to share with <strong>{createdUserCredentials.name}</strong>:
                  </p>
                  <div className="p-3 bg-gray-50 dark:bg-gray-950 rounded-lg border border-gray-200 dark:border-gray-800 text-xs font-mono select-all whitespace-pre-wrap">
                    {`Hello ${createdUserCredentials.name}!

You have been added as a ${createdUserCredentials.role.toUpperCase()} for the "${form.org_name}" workspace.

Workspace Link: ${window.location.origin}/login?workspace=${currentOrgSlug}
Email: ${createdUserCredentials.email}
Password: ${createdUserCredentials.password}

Please log in to manage fixtures and scores.`}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const text = `Hello ${createdUserCredentials.name}!\n\nYou have been added as a ${createdUserCredentials.role.toUpperCase()} for the "${form.org_name}" workspace.\n\nWorkspace Link: ${window.location.origin}/login?workspace=${currentOrgSlug}\nEmail: ${createdUserCredentials.email}\nPassword: ${createdUserCredentials.password}\n\nPlease log in to manage fixtures and scores.`;
                      navigator.clipboard.writeText(text);
                      showToast('Invitation copied to clipboard!', 'success');
                    }}
                    className="k-btn bg-blue-600 hover:bg-blue-505 text-white text-xs font-semibold py-1.5 px-3 rounded-lg cursor-pointer"
                  >
                    Copy Invitation Text
                  </button>
                </div>
              )}
            </div>
          )}

          {activeTab === 'billing' && (
            <>
              {/* License Status Card */}
              <div className="k-card">
                <div className="flex items-center gap-2 mb-2">
                  <CreditCard size={18} className="text-blue-500" />
                  <h2 className="text-lg font-semibold">Billing &amp; Subscription</h2>
                </div>
                <p className="text-sm text-gray-500 dark:text-gray-400 mb-6">
                  Manage your workspace subscription license, request invoices, and upload receipts.
                </p>

                <div className="p-4 rounded-xl bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-800 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <p className="text-xs text-gray-400 font-semibold uppercase tracking-wider">License Status</p>
                      <div className="mt-1 flex items-center gap-2">
                        {settings?.billing?.status === 'active' ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-green-100 text-green-700 dark:bg-green-950/30 dark:text-green-400">
                            <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />
                            Active Trial / License
                          </span>
                        ) : settings?.billing?.status === 'grace_period' ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-700 dark:bg-amber-950/30 dark:text-amber-400">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                            Grace Period
                          </span>
                        ) : settings?.billing?.status === 'pending_verification' ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-blue-100 text-blue-700 dark:bg-blue-950/30 dark:text-blue-400">
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
                            Pending Review
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-rose-100 text-rose-700 dark:bg-rose-950/30 dark:text-rose-400">
                            <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                            Suspended
                          </span>
                        )}
                      </div>
                    </div>

                    <div>
                      <p className="text-xs text-gray-400 font-semibold uppercase tracking-wider">License Period Remaining</p>
                      <p className="text-sm font-bold mt-1 text-slate-800 dark:text-slate-200">
                        {settings?.billing?.minutes_remaining && settings?.billing?.minutes_remaining > 0 ? (
                          <>
                            {formatMinutes(settings.billing.minutes_remaining)}
                            <span className="text-xs font-normal text-slate-400 ml-1">
                              (expires {new Date(settings.billing.expires_at).toLocaleDateString()})
                            </span>
                          </>
                        ) : (
                          "0 minutes (License Expired)"
                        )}
                      </p>
                    </div>
                  </div>

                  {settings?.billing?.pop_file_url && (
                    <div className="pt-3 border-t border-gray-200 dark:border-gray-800">
                      <p className="text-xs text-gray-400 font-semibold uppercase tracking-wider">Last Uploaded Receipt</p>
                      <div className="mt-1 flex items-center gap-3">
                        <a
                          href={settings.billing.pop_file_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs text-blue-500 hover:underline font-medium"
                        >
                          <ExternalLink size={12} />
                          View uploaded receipt
                        </a>
                        <span className="text-xs text-gray-400">
                          Uploaded on {new Date(settings.billing.pop_uploaded_at).toLocaleString()}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Workspace Resource Quota Meter */}
              <div className="k-card">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <HardDrive size={18} className="text-indigo-500" />
                    <h2 className="text-lg font-semibold">Workspace Resource Quotas</h2>
                  </div>
                  {quotaStats?.organization?.maintenance_mode && (
                    <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400 flex items-center gap-1">
                      <AlertTriangle size={12} /> Maintenance Mode
                    </span>
                  )}
                </div>
                <p className="text-sm text-gray-500 dark:text-gray-400 mb-6">
                  Real-time resource utilization and limits enforced by platform governance.
                </p>

                {loadingQuota ? (
                  <div className="flex items-center justify-center py-6 text-xs text-gray-400">
                    <RefreshCw className="w-4 h-4 animate-spin mr-2" />
                    Loading workspace quotas...
                  </div>
                ) : quotaStats ? (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {/* Teams Quota */}
                    <div className="p-4 rounded-xl bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-800 flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between text-xs text-gray-400 font-semibold uppercase tracking-wider mb-1">
                          <span className="flex items-center gap-1.5"><Users size={14} className="text-blue-500" /> Teams</span>
                          <span className="font-mono text-slate-800 dark:text-slate-200 font-bold">{quotaStats.teams.current} / {quotaStats.teams.limit}</span>
                        </div>
                        <div className="w-full bg-gray-200 dark:bg-gray-800 rounded-full h-2 mt-2 overflow-hidden">
                          <div
                            className={`h-2 rounded-full transition-all duration-500 ${quotaStats.teams.percentage >= 100
                                ? 'bg-red-500'
                                : quotaStats.teams.percentage >= 80
                                  ? 'bg-amber-500'
                                  : 'bg-blue-600'
                              }`}
                            style={{ width: `${Math.min(100, quotaStats.teams.percentage)}%` }}
                          />
                        </div>
                      </div>
                      <div className="mt-3 text-[11px] text-gray-400 flex justify-between items-center">
                        <span>{quotaStats.teams.percentage}% allocated</span>
                        {quotaStats.teams.isExceeded && (
                          <span className="text-red-500 font-bold">Quota Maxed</span>
                        )}
                      </div>
                    </div>

                    {/* Sports Quota */}
                    <div className="p-4 rounded-xl bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-800 flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between text-xs text-gray-400 font-semibold uppercase tracking-wider mb-1">
                          <span className="flex items-center gap-1.5"><Award size={14} className="text-indigo-500" /> Disciplines</span>
                          <span className="font-mono text-slate-800 dark:text-slate-200 font-bold">{quotaStats.sports.current} / {quotaStats.sports.limit}</span>
                        </div>
                        <div className="w-full bg-gray-200 dark:bg-gray-800 rounded-full h-2 mt-2 overflow-hidden">
                          <div
                            className={`h-2 rounded-full transition-all duration-500 ${quotaStats.sports.percentage >= 100
                                ? 'bg-red-500'
                                : quotaStats.sports.percentage >= 80
                                  ? 'bg-amber-500'
                                  : 'bg-indigo-600'
                              }`}
                            style={{ width: `${Math.min(100, quotaStats.sports.percentage)}%` }}
                          />
                        </div>
                      </div>
                      <div className="mt-3 text-[11px] text-gray-400 flex justify-between items-center">
                        <span>{quotaStats.sports.percentage}% allocated</span>
                        {quotaStats.sports.isExceeded && (
                          <span className="text-red-500 font-bold">Quota Maxed</span>
                        )}
                      </div>
                    </div>

                    {/* Media Storage Quota */}
                    <div className="p-4 rounded-xl bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-800 flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between text-xs text-gray-400 font-semibold uppercase tracking-wider mb-1">
                          <span className="flex items-center gap-1.5"><HardDrive size={14} className="text-emerald-500" /> Media Storage</span>
                          <span className="font-mono text-slate-800 dark:text-slate-200 font-bold">{quotaStats.storage.usedMb} / {quotaStats.storage.limitMb} MB</span>
                        </div>
                        <div className="w-full bg-gray-200 dark:bg-gray-800 rounded-full h-2 mt-2 overflow-hidden">
                          <div
                            className={`h-2 rounded-full transition-all duration-500 ${quotaStats.storage.percentage >= 100
                                ? 'bg-red-500'
                                : quotaStats.storage.percentage >= 80
                                  ? 'bg-amber-500'
                                  : 'bg-emerald-600'
                              }`}
                            style={{ width: `${Math.min(100, quotaStats.storage.percentage)}%` }}
                          />
                        </div>
                      </div>
                      <div className="mt-3 text-[11px] text-gray-400 flex justify-between items-center">
                        <span>{quotaStats.storage.fileCount} media asset{quotaStats.storage.fileCount !== 1 ? 's' : ''}</span>
                        <span>{quotaStats.storage.percentage}% used</span>
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Offline Invoice Request Form */}
              <div className="k-card">
                <div className="flex items-center gap-2 mb-2">
                  <Star size={18} className="text-amber-500" />
                  <h2 className="text-lg font-semibold">Generate Proforma Invoice</h2>
                </div>
                <p className="text-sm text-gray-500 dark:text-gray-400 mb-6">
                  Institutions requiring formal proforma quotations can generate one here. You can then print it or save it as a PDF for your school bursar.
                </p>

                <form onSubmit={handleRequestInvoice} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-550">Customer Name *</label>
                      <input
                        type="text"
                        required
                        value={schoolName}
                        onChange={(e) => setSchoolName(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-semibold"
                        placeholder="e.g. Oakridge High School"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-555">Customer Address *</label>
                      <input
                        type="text"
                        required
                        value={billingAddress}
                        onChange={(e) => setBillingAddress(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-semibold"
                        placeholder="e.g. 12 Highfield Road, Harare"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-555">Contact Person *</label>
                      <input
                        type="text"
                        required
                        value={contactPerson}
                        onChange={(e) => setContactPerson(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-semibold"
                        placeholder="e.g. Mr. S. Moyo"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-555">Contact Number *</label>
                      <input
                        type="text"
                        required
                        value={contactNumber}
                        onChange={(e) => setContactNumber(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-semibold"
                        placeholder="e.g. +263 77 123 4567"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-555">Invoice Number (Auto-Generated)</label>
                      <input
                        type="text"
                        readOnly
                        value={invoiceNumber}
                        className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-950 text-sm font-mono text-gray-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1 text-gray-555">Invoice Date</label>
                      <input
                        type="date"
                        required
                        value={invoiceDate}
                        onChange={(e) => setInvoiceDate(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-semibold"
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-3 mt-4 pt-2">
                    <button
                      type="submit"
                      disabled={isUploading}
                      className="k-btn k-btn-primary flex items-center gap-2 disabled:opacity-50"
                    >
                      <Save size={14} />
                      {isUploading ? 'Saving...' : 'Save Details'}
                    </button>
                    <button
                      type="button"
                      onClick={handlePrintInvoice}
                      disabled={!schoolName}
                      className="k-btn border border-gray-200 dark:border-gray-800 flex items-center gap-2 disabled:opacity-50 hover:bg-gray-50 dark:hover:bg-gray-800"
                    >
                      <ExternalLink size={14} />
                      Print / Download Invoice
                    </button>
                    {billingInvoiceSuccess && (
                      <span className="text-sm text-green-600 dark:text-green-400 font-medium">Invoice details saved!</span>
                    )}
                  </div>
                </form>
              </div>

              {/* Upload Proof of Payment (POP) */}
              <div className="k-card">
                <div className="flex items-center gap-2 mb-2">
                  <Star size={18} className="text-green-500" />
                  <h2 className="text-lg font-semibold">Upload Payment Receipt / POP</h2>
                </div>
                <p className="text-sm text-gray-500 dark:text-gray-400 mb-6">
                  Upload a screenshot or scan of your bank transfer receipt (ZIPIT/RTGS/USD) or EcoCash transaction statement to renew the license.
                </p>

                <form onSubmit={handlePopUploadSubmit} className="space-y-4">
                  <div className="border-2 border-dashed border-gray-300 dark:border-gray-700 rounded-xl p-6 text-center hover:bg-gray-50 dark:hover:bg-gray-900/40 transition-colors">
                    <input
                      type="file"
                      id="pop-file-upload"
                      required
                      accept="image/*,.pdf"
                      onChange={(e) => setSelectedFile(e.target.files[0])}
                      className="hidden"
                    />
                    <label htmlFor="pop-file-upload" className="cursor-pointer flex flex-col items-center">
                      <div className="w-12 h-12 rounded-full bg-blue-500/10 text-blue-500 flex items-center justify-center mb-3">
                        <CreditCard size={24} />
                      </div>
                      {selectedFile ? (
                        <p className="text-sm font-semibold text-gray-800 dark:text-gray-200">
                          Selected: <span className="underline">{selectedFile.name}</span>
                        </p>
                      ) : (
                        <>
                          <p className="text-sm font-semibold text-gray-800 dark:text-gray-200">Click to upload file</p>
                          <p className="text-xs text-gray-400 mt-1">PNG, JPG, JPEG, or PDF up to 5MB</p>
                        </>
                      )}
                    </label>
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      type="submit"
                      disabled={isUploading || !selectedFile}
                      className="k-btn bg-green-600 hover:bg-green-700 text-white flex items-center gap-2 disabled:opacity-50"
                    >
                      {isUploading ? 'Uploading...' : 'Submit Receipt'}
                    </button>
                    {billingPopSuccess && (
                      <span className="text-sm text-green-600 dark:text-green-400 font-medium">Receipt uploaded! Pending review.</span>
                    )}
                  </div>
                </form>
              </div>

              {/* Developer Test Tools */}
              <div className="k-card border border-blue-200 dark:border-blue-900/50 bg-blue-50/10">
                <div className="flex items-center gap-2 mb-2">
                  <ShieldAlert size={18} className="text-blue-500" />
                  <h2 className="text-lg font-semibold text-blue-700 dark:text-blue-400">Developer Testing Tools</h2>
                </div>
                <p className="text-sm text-gray-500 dark:text-gray-400 mb-5">
                  Use these buttons to manually trigger and test the subscription warnings and lockouts in real-time.
                </p>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleSimulateExpiry}
                    disabled={isSimulating || settings?.billing?.status === 'suspended'}
                    className="k-btn bg-rose-600 hover:bg-rose-700 text-white flex items-center gap-2 disabled:opacity-50 text-xs font-semibold"
                  >
                    <RefreshCw size={12} className={isSimulating ? 'animate-spin' : ''} />
                    Simulate License Expiration
                  </button>
                  <button
                    type="button"
                    onClick={handleSimulateRenewal}
                    disabled={isSimulating || (settings?.billing?.status === 'active' && !settings?.billing?.pop_file_url)}
                    className="k-btn border border-gray-200 dark:border-gray-800 flex items-center gap-2 disabled:opacity-50 hover:bg-gray-50 dark:hover:bg-gray-800 text-xs font-semibold"
                  >
                    <RefreshCw size={12} className={isSimulating ? 'animate-spin' : ''} />
                    Simulate Active Renewal
                  </button>
                </div>
              </div>
            </>
          )}

          {activeTab === 'reset' && (
            <div className="k-card border border-red-200 dark:border-red-900/50 bg-red-50/10">
              <div className="flex items-center gap-2 mb-4">
                <ShieldAlert size={18} className="text-red-500" />
                <h2 className="text-lg font-semibold text-red-700 dark:text-red-400">Fresh Organization Reset</h2>
              </div>
              <p className="text-sm text-gray-500 dark:text-gray-400 mb-6">
                Clear existing data to start fresh for a new organization, tournament, or season.
              </p>

              <form onSubmit={handleReset} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium mb-2">Select Reset Scope</label>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <label className={`flex flex-col p-3 border rounded-lg cursor-pointer ${resetType === 'results_only'
                        ? 'border-red-500 bg-red-50/30 dark:bg-red-950/20'
                        : 'border-gray-200 dark:border-gray-800'
                      }`}>
                      <div className="flex items-center gap-2 font-semibold text-sm">
                        <input
                          type="radio"
                          name="reset_type"
                          value="results_only"
                          checked={resetType === 'results_only'}
                          onChange={() => setResetType('results_only')}
                          className="text-red-600 cursor-pointer"
                        />
                        Clear Results Only
                      </div>
                      <span className="text-xs text-gray-400 mt-1">Resets scores and event placements. Keeps fixtures, teams, venues, and custom sports intact.</span>
                    </label>

                    <label className={`flex flex-col p-3 border rounded-lg cursor-pointer ${resetType === 'fixtures_only'
                        ? 'border-red-500 bg-red-50/30 dark:bg-red-950/20'
                        : 'border-gray-200 dark:border-gray-800'
                      }`}>
                      <div className="flex items-center gap-2 font-semibold text-sm">
                        <input
                          type="radio"
                          name="reset_type"
                          value="fixtures_only"
                          checked={resetType === 'fixtures_only'}
                          onChange={() => setResetType('fixtures_only')}
                          className="text-red-650 cursor-pointer"
                        />
                        Reset Fixtures & Teams
                      </div>
                      <span className="text-xs text-gray-400 mt-1">Clears all fixtures, results, venues, and custom teams. Keeps existing sports config.</span>
                    </label>

                    <label className={`flex flex-col p-3 border rounded-lg cursor-pointer ${resetType === 'full'
                        ? 'border-red-500 bg-red-50/30 dark:bg-red-950/20'
                        : 'border-gray-200 dark:border-gray-800'
                      }`}>
                      <div className="flex items-center gap-2 font-semibold text-sm">
                        <input
                          type="radio"
                          name="reset_type"
                          value="full"
                          checked={resetType === 'full'}
                          onChange={() => setResetType('full')}
                          className="text-red-655 cursor-pointer"
                        />
                        Full Reset
                      </div>
                      <span className="text-xs text-gray-400 mt-1">Clears everything including fixtures, teams, venues, and custom sports configs.</span>
                    </label>
                  </div>
                </div>

                <div className="p-3 bg-red-50/50 dark:bg-red-950/10 border border-red-200/50 dark:border-red-900/30 rounded-lg">
                  <div className="flex gap-2 text-red-800 dark:text-red-400 text-xs">
                    <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                    <div>
                      <strong>Warning:</strong> This action is permanent and cannot be undone. All matches, points, and standings for this scope will be deleted.
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium mb-1.5">
                    Confirm by typing <span className="font-mono bg-red-100 dark:bg-red-900/50 text-red-700 dark:text-red-300 px-1.5 py-0.5 rounded text-xs font-bold">RESET</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={confirmText}
                    onChange={(e) => setConfirmText(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm font-mono"
                    placeholder="Type RESET here"
                  />
                </div>

                <button
                  type="submit"
                  disabled={resetDb.isLoading || confirmText !== 'RESET'}
                  className="k-btn bg-red-600 hover:bg-red-700 text-white flex items-center gap-2 disabled:opacity-50"
                >
                  <RefreshCw size={14} className={resetDb.isLoading ? 'animate-spin' : ''} />
                  {resetDb.isLoading ? 'Resetting...' : 'Execute Reset'}
                </button>

                {resetSuccess && (
                  <div className="mt-3 p-3 bg-green-50 dark:bg-green-950/20 border border-green-200 dark:border-green-800 text-sm text-green-700 dark:text-green-400 rounded-lg">
                    {resetSuccess}
                  </div>
                )}
              </form>
            </div>
          )}
        </div>
      </div>

      <ScoringFormatsModal
        isOpen={isFormatModalOpen}
        onClose={() => setIsFormatModalOpen(false)}
        currentFormat={newSport.scoring_type}
        onSelectFormat={(fKey) => setNewSport(s => ({ ...s, scoring_type: fKey }))}
      />
    </div>
  );
}


