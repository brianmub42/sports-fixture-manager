import { useState, useEffect } from 'react';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useOrganization } from '../contexts/OrganizationContext.jsx';
import { useNavigate } from 'react-router-dom';
import { useSettings } from '../hooks/useFixtures.js';
import { authApi, uploadApi } from '../api.js';
import { downloadProFormaInvoicePdf } from '../utils/bursarAndSeasonPdf.js';
import { Lock, Mail, User, ShieldAlert, ArrowLeft, Loader2, Eye, EyeOff, KeyRound, CheckCircle2, RefreshCw, Upload, CreditCard } from 'lucide-react';
import ThemeToggle from '../components/ThemeToggle.jsx';

export default function Login() {
  const { login, register, user } = useAuth();
  const { activeOrg, setActiveOrgSlug } = useOrganization();
  const navigate = useNavigate();
  const isRealActiveOrg = Boolean(activeOrg && activeOrg.slug !== 'demo-tournament');
  const { data: settings } = useSettings({ enabled: Boolean(activeOrg) });

  // If already logged in, open the user's console / workspace straight away
  useEffect(() => {
    if (user?.role === 'superadmin') {
      navigate('/superadmin', { replace: true });
    } else if (user?.role === 'media_manager') {
      if (user?.organization_slug) setActiveOrgSlug(user.organization_slug);
      navigate('/media', { replace: true });
    } else if (user?.organization_slug) {
      setActiveOrgSlug(user.organization_slug);
      navigate('/', { replace: true });
    }
  }, [user, navigate, setActiveOrgSlug]);

  const [isRegister, setIsRegister] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('register') === 'true' && params.get('existing') !== 'true';
  });

  const [infoMessage, setInfoMessage] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('existing') === 'true') {
      return 'This tournament workspace has been added to your existing account. Please sign in with your password to manage it.';
    }
    return '';
  });

  // Auth form states
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // Paid-Only Login Gate state (when login returns 402 PAYMENT_REQUIRED)
  const [paymentGate, setPaymentGate] = useState(null);
  const [gateCycle, setGateCycle] = useState('term');
  const [popFile, setPopFile] = useState(null);
  const [popUploading, setPopUploading] = useState(false);
  const [popMessage, setPopMessage] = useState('');

  // Forgot Password Modal / Workflow states
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotStep, setForgotStep] = useState('request'); // 'request' | 'otp' | 'success'
  const [forgotOtp, setForgotOtp] = useState('');
  const [forgotNewPassword, setForgotNewPassword] = useState('');
  const [forgotConfirmPassword, setForgotConfirmPassword] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotError, setForgotError] = useState('');
  const [forgotSuccessMessage, setForgotSuccessMessage] = useState('');

  // If a tenant already has users registered (or no workspace is selected), disable public registration.
  useEffect(() => {
    if (isRegister && (!activeOrg || settings?.has_users)) {
      setIsRegister(false);
      if (activeOrg && settings?.has_users) {
        setError('Registration is closed for this workspace. Please sign in or contact your administrator.');
      }
    }
  }, [activeOrg, settings, isRegister]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsLoading(true);
    setError('');

    try {
      let res;
      const cleanInput = email.trim();
      if (isRegister) {
        res = await register(name.trim(), cleanInput.toLowerCase(), password);
      } else {
        res = await login(cleanInput, password);
      }

      // If user is Superadmin, go directly to Superadmin Console
      if (res?.user?.role === 'superadmin') {
        navigate('/superadmin', { replace: true });
        return;
      }

      const resolvedSlug = res?.organization?.slug || res?.user?.organization_slug;
      if (resolvedSlug && setActiveOrgSlug) {
        setActiveOrgSlug(resolvedSlug, res?.organization || null);
      }
      if (res?.user?.role === 'media_manager') {
        navigate('/media', { replace: true });
      } else {
        navigate('/', { replace: true });
      }
    } catch (err) {
      if (err.response?.data?.code === 'PAYMENT_REQUIRED') {
        const data = err.response.data;
        setPaymentGate(data);
        setGateCycle(data.school?.billing_cycle || 'term');
        setPopMessage('');
        setPopFile(null);
        setError('');
      } else if (err.response?.data?.code === 'USER_ALREADY_EXISTS') {
        setIsRegister(false);
        setError('You already have an account with this email. Please enter your password to sign in and manage this tournament.');
      } else {
        setError(err.response?.data?.error || 'Authentication failed. Please check your credentials.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleGatePopUpload = async (e) => {
    e.preventDefault();
    if (!popFile || !paymentGate?.pop_upload_token) return;
    setPopUploading(true);
    setError('');
    try {
      const res = await uploadApi.uploadPopPublic(popFile, paymentGate.pop_upload_token, gateCycle);
      setPopMessage(res.data?.message || 'Proof of Payment uploaded! Your school will be unlocked once confirmed.');
      setPaymentGate((prev) => prev ? { ...prev, subscription_status: 'pending_verification' } : prev);
      setPopFile(null);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to upload Proof of Payment. Please try again.');
    } finally {
      setPopUploading(false);
    }
  };

  const handleRequestReset = async (e) => {
    e.preventDefault();
    if (!forgotEmail) {
      setForgotError('Please enter your email address');
      return;
    }
    setForgotLoading(true);
    setForgotError('');

    try {
      const clientUrl = window.location.origin;
      const res = await authApi.forgotPassword({ email: forgotEmail, clientUrl });
      setForgotSuccessMessage(res.data?.message || 'Password reset instructions have been sent.');
      setForgotStep('otp');
    } catch (err) {
      setForgotError(err.response?.data?.error || 'Failed to process password reset request.');
    } finally {
      setForgotLoading(false);
    }
  };

  const handleResetWithOtp = async (e) => {
    e.preventDefault();
    if (!forgotOtp || forgotOtp.trim().length !== 6) {
      setForgotError('Please enter a valid 6-digit code');
      return;
    }
    if (!forgotNewPassword || forgotNewPassword.length < 6) {
      setForgotError('Password must be at least 6 characters');
      return;
    }
    if (forgotNewPassword !== forgotConfirmPassword) {
      setForgotError('Passwords do not match');
      return;
    }

    setForgotLoading(true);
    setForgotError('');

    try {
      await authApi.resetPassword({
        email: forgotEmail,
        otp: forgotOtp.trim(),
        newPassword: forgotNewPassword
      });
      setForgotStep('success');
    } catch (err) {
      setForgotError(err.response?.data?.error || 'Failed to reset password. Please check your code.');
    } finally {
      setForgotLoading(false);
    }
  };

  const closeForgotModal = () => {
    setShowForgotModal(false);
    setForgotStep('request');
    setForgotError('');
    setForgotSuccessMessage('');
    setForgotOtp('');
    setForgotNewPassword('');
    setForgotConfirmPassword('');
  };

  return (
    <div className="min-h-screen flex items-center justify-center py-12 px-4 sm:px-6 lg:px-8 bg-gradient-to-br from-white via-slate-50 to-gray-100 dark:from-gray-950 dark:via-slate-900 dark:to-gray-950">
      <div className="max-w-md w-full space-y-8 bg-white dark:bg-gray-900/60 backdrop-blur-md p-8 rounded-2xl border border-gray-200 dark:border-gray-800 shadow-xl relative">

        {/* Header navigation & ThemeToggle */}
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="flex items-center gap-1.5 text-xs font-semibold text-gray-500 dark:text-gray-400 hover:text-blue-500 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" /> {activeOrg ? 'Back to Dashboard' : 'Back to Home'}
          </button>
          <ThemeToggle />
        </div>

        {/* Title */}
        <div className="text-center">
          <div className="inline-flex mb-3 rounded-xl bg-white px-4 py-2 shadow-md border border-gray-150 dark:border-gray-850 max-h-16 overflow-hidden">
            <img src="/assets/fixture-grid-logo.png" alt="FixtureGrid Logo" className="h-10 w-auto object-contain" />
          </div>
          <h2 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">
            {isRegister ? 'Register Official' : 'Official Sign In'}
          </h2>
          {isRealActiveOrg ? (
            <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">
              Workspace: <span className="font-semibold text-blue-500">{activeOrg.name}</span>
            </p>
          ) : (
            <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">
              Sign in with your username or email to open your workspace
            </p>
          )}
        </div>

        {/* Paid-Only Subscription Gate Screen */}
        {paymentGate ? (
          <div className="mt-6 space-y-4">
            <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black uppercase tracking-wider text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                  <CreditCard className="w-4 h-4" />
                  {paymentGate.subscription_status === 'pending_verification'
                    ? 'POP Under Review'
                    : paymentGate.subscription_status === 'suspended'
                      ? 'Subscription Expired'
                      : 'Payment Required'}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-white dark:bg-gray-900 border border-amber-200 dark:border-amber-800 font-mono text-[11px] font-black text-amber-900 dark:text-amber-200">
                  Ref: {paymentGate.school?.payment_reference}
                </span>
              </div>
              <p className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                {paymentGate.error}
              </p>
            </div>

            {/* Fixed Term vs Annual Pricing Selector */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setGateCycle('term')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  gateCycle === 'term'
                    ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 ring-1 ring-blue-500'
                    : 'border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-950/50'
                }`}
              >
                <div className="text-[11px] font-bold text-gray-500 dark:text-gray-400">Per Term</div>
                <div className="text-lg font-black text-gray-900 dark:text-white">
                  {paymentGate.pricing?.currency_symbol || '$'}{paymentGate.pricing?.term_price_usd ?? 150}
                </div>
                <div className="text-[10px] text-gray-500">{paymentGate.pricing?.term_duration_days ?? 120} days access</div>
              </button>
              <button
                type="button"
                onClick={() => setGateCycle('annual')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer relative ${
                  gateCycle === 'annual'
                    ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 ring-1 ring-emerald-500'
                    : 'border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-950/50'
                }`}
              >
                <span className="absolute -top-2 right-2 px-1.5 py-0.5 rounded-full text-[9px] font-black uppercase bg-emerald-600 text-white">
                  Save $50
                </span>
                <div className="text-[11px] font-bold text-gray-500 dark:text-gray-400">Annual</div>
                <div className="text-lg font-black text-gray-900 dark:text-white">
                  {paymentGate.pricing?.currency_symbol || '$'}{paymentGate.pricing?.annual_price_usd ?? 400}
                </div>
                <div className="text-[10px] text-gray-500">{paymentGate.pricing?.annual_duration_days ?? 365} days access</div>
              </button>
            </div>

            {paymentGate.pricing?.payment_instructions && (
              <div className="p-3 rounded-xl bg-gray-50 dark:bg-gray-950/70 border border-gray-200 dark:border-gray-800 text-[11px] text-gray-600 dark:text-gray-300 leading-relaxed space-y-2">
                <div><strong>Payment Instructions:</strong> {paymentGate.pricing.payment_instructions}</div>
                <button
                  type="button"
                  onClick={() =>
                    downloadProFormaInvoicePdf({
                      schoolName: paymentGate.school?.name,
                      reference: paymentGate.school?.payment_reference,
                      billingCycle: gateCycle,
                      amount: gateCycle === 'annual' ? (paymentGate.pricing?.annual_price_usd ?? 400) : (paymentGate.pricing?.term_price_usd ?? 150),
                      currencySymbol: paymentGate.pricing?.currency_symbol || '$',
                      durationDays: gateCycle === 'annual' ? (paymentGate.pricing?.annual_duration_days ?? 365) : (paymentGate.pricing?.term_duration_days ?? 120),
                      paymentInstructions: paymentGate.pricing?.payment_instructions,
                      supportEmail: paymentGate.pricing?.support_email
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold text-[11px] hover:opacity-90 cursor-pointer"
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  <span>Download Bursar Pro-Forma Invoice (PDF)</span>
                </button>
              </div>
            )}

            {popMessage && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{popMessage}</span>
              </div>
            )}

            {error && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleGatePopUpload} className="space-y-3">
              <label className="block">
                <span className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1.5">
                  Upload Proof of Payment (PDF, JPG, PNG)
                </span>
                <input
                  type="file"
                  accept="image/*,.pdf"
                  onChange={(e) => setPopFile(e.target.files?.[0] || null)}
                  className="block w-full text-xs text-gray-600 dark:text-gray-300 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100 dark:file:bg-blue-950/50 dark:file:text-blue-300 cursor-pointer"
                />
              </label>

              <button
                type="submit"
                disabled={!popFile || popUploading}
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer transition-all"
              >
                {popUploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                <span>{popUploading ? 'Uploading Receipt...' : 'Submit Proof of Payment'}</span>
              </button>
            </form>

            <button
              type="button"
              onClick={() => { setPaymentGate(null); setError(''); setPopMessage(''); }}
              className="w-full py-2 text-xs font-semibold text-gray-500 hover:text-gray-800 dark:hover:text-gray-200 cursor-pointer"
            >
              ← Try signing in with another account
            </button>
          </div>
        ) : (
        /* Form */
        <form className="mt-8 space-y-5" onSubmit={handleSubmit}>
          {infoMessage && (
            <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-700 dark:text-blue-300 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-blue-500" />
              <span>{infoMessage}</span>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {isRegister && (
            <div>
              <label className="block text-xs font-bold text-gray-600 dark:text-gray-300 uppercase tracking-wider mb-1.5">
                Full Name
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-400">
                  <User className="w-4 h-4" />
                </div>
                <input
                  type="text"
                  required
                  placeholder="e.g. John Doe"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full bg-gray-50 dark:bg-gray-950 border border-gray-300 dark:border-gray-800 rounded-xl pl-10 pr-4 py-3 text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-all text-sm"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-gray-600 dark:text-gray-300 uppercase tracking-wider mb-1.5">
              {isRegister ? 'Email Address' : 'Email or Username'}
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-400">
                {isRegister ? <Mail className="w-4 h-4" /> : <User className="w-4 h-4" />}
              </div>
              <input
                type={isRegister ? 'email' : 'text'}
                required
                autoComplete={isRegister ? 'email' : 'username'}
                placeholder={isRegister ? 'official@sportsday.com' : 'Username or official@sportsday.com'}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full bg-gray-50 dark:bg-gray-950 border border-gray-300 dark:border-gray-800 rounded-xl pl-10 pr-4 py-3 text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-all text-sm"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-bold text-gray-600 dark:text-gray-300 uppercase tracking-wider">
                Password
              </label>
              {!isRegister && (
                <button
                  type="button"
                  onClick={() => {
                    setForgotEmail(email);
                    setShowForgotModal(true);
                  }}
                  className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Forgot password?
                </button>
              )}
            </div>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-400">
                <Lock className="w-4 h-4" />
              </div>
              <input
                type={showPassword ? "text" : "password"}
                required
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full bg-gray-50 dark:bg-gray-950 border border-gray-300 dark:border-gray-800 rounded-xl pl-10 pr-10 py-3 text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-all text-sm"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-650 dark:hover:text-gray-300 cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="w-full flex items-center justify-center gap-2 py-3 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white rounded-xl font-bold transition-all shadow-md duration-300 cursor-pointer"
          >
            {isLoading ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              isRegister ? 'Register & Enter' : 'Sign In'
            )}
          </button>
        </form>
        )}

        {/* Form selector */}
        {isRealActiveOrg && !settings?.has_users && (
          <div className="text-center pt-4 border-t border-gray-150 dark:border-gray-800">
            <button
              onClick={() => setIsRegister(!isRegister)}
              className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
            >
              {isRegister
                ? 'Already have an official account? Sign In'
                : 'Register as first official / admin'}
            </button>
          </div>
        )}

      </div>

      {/* Forgot Password Modal */}
      {showForgotModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-6">

            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-gray-900 dark:text-white">
                    {forgotStep === 'success' ? 'Password Reset!' : 'Reset Password'}
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {forgotStep === 'request' && 'Enter your email to receive recovery instructions'}
                    {forgotStep === 'otp' && 'Enter the 6-digit code sent to your email'}
                    {forgotStep === 'success' && 'Your password has been successfully updated'}
                  </p>
                </div>
              </div>
              <button
                onClick={closeForgotModal}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 text-sm font-semibold"
              >
                ✕
              </button>
            </div>

            {forgotError && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>{forgotError}</span>
              </div>
            )}

            {/* Step 1: Request Reset */}
            {forgotStep === 'request' && (
              <form onSubmit={handleRequestReset} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-gray-600 dark:text-gray-300 uppercase tracking-wider mb-1.5">
                    Account Email
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-gray-400">
                      <Mail className="w-4 h-4" />
                    </div>
                    <input
                      type="email"
                      required
                      placeholder="official@sportsday.com"
                      value={forgotEmail}
                      onChange={(e) => setForgotEmail(e.target.value)}
                      className="w-full bg-gray-50 dark:bg-gray-950 border border-gray-300 dark:border-gray-800 rounded-xl pl-10 pr-4 py-3 text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-all text-sm"
                    />
                  </div>
                </div>

                <div className="flex gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={closeForgotModal}
                    className="w-1/2 py-2.5 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-xl text-xs font-semibold transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={forgotLoading}
                    className="w-1/2 flex items-center justify-center gap-2 py-2.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold transition-all shadow-md"
                  >
                    {forgotLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Send Reset Link'}
                  </button>
                </div>

                <div className="text-center pt-2">
                  <button
                    type="button"
                    onClick={() => setForgotStep('otp')}
                    className="text-xs text-blue-500 hover:underline"
                  >
                    Already have a 6-digit code? Enter code
                  </button>
                </div>
              </form>
            )}

            {/* Step 2: Enter OTP & New Password */}
            {forgotStep === 'otp' && (
              <form onSubmit={handleResetWithOtp} className="space-y-4">
                {forgotSuccessMessage && (
                  <div className="p-3 rounded-lg bg-green-500/10 border border-green-500/20 text-green-600 dark:text-green-400 text-xs flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{forgotSuccessMessage}</span>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-gray-600 dark:text-gray-300 uppercase tracking-wider mb-1.5">
                    6-Digit Verification Code
                  </label>
                  <input
                    type="text"
                    maxLength={6}
                    required
                    placeholder="123456"
                    value={forgotOtp}
                    onChange={(e) => setForgotOtp(e.target.value.replace(/\D/g, ''))}
                    className="w-full bg-gray-50 dark:bg-gray-950 border border-gray-300 dark:border-gray-800 rounded-xl px-4 py-3 text-center text-lg font-mono tracking-widest text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-600 dark:text-gray-300 uppercase tracking-wider mb-1.5">
                    New Password
                  </label>
                  <input
                    type="password"
                    required
                    placeholder="Minimum 6 characters"
                    value={forgotNewPassword}
                    onChange={(e) => setForgotNewPassword(e.target.value)}
                    className="w-full bg-gray-50 dark:bg-gray-950 border border-gray-300 dark:border-gray-800 rounded-xl px-4 py-3 text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-600 dark:text-gray-300 uppercase tracking-wider mb-1.5">
                    Confirm New Password
                  </label>
                  <input
                    type="password"
                    required
                    placeholder="Repeat new password"
                    value={forgotConfirmPassword}
                    onChange={(e) => setForgotConfirmPassword(e.target.value)}
                    className="w-full bg-gray-50 dark:bg-gray-950 border border-gray-300 dark:border-gray-800 rounded-xl px-4 py-3 text-gray-900 dark:text-white focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 text-sm"
                  />
                </div>

                <div className="flex gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setForgotStep('request')}
                    className="w-1/3 py-2.5 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-xl text-xs font-semibold transition-colors"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={forgotLoading}
                    className="w-2/3 flex items-center justify-center gap-2 py-2.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold transition-all shadow-md"
                  >
                    {forgotLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Set New Password'}
                  </button>
                </div>
              </form>
            )}

            {/* Step 3: Success State */}
            {forgotStep === 'success' && (
              <div className="text-center py-4 space-y-4">
                <div className="inline-flex p-3 rounded-full bg-green-500/10 text-green-500">
                  <CheckCircle2 className="w-10 h-10" />
                </div>
                <p className="text-sm text-gray-600 dark:text-gray-300">
                  Your password has been reset successfully. You can now log in with your new credentials.
                </p>
                <button
                  type="button"
                  onClick={closeForgotModal}
                  className="w-full py-3 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold transition-all shadow-md"
                >
                  Return to Sign In
                </button>
              </div>
            )}

          </div>
        </div>
      )}

    </div>
  );
}
