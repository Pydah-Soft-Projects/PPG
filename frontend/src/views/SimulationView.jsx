import { useState, useEffect, useRef } from 'react';
import { FlaskConical, CreditCard, Play, RefreshCw, Scale } from 'lucide-react';
import { applicationsApi } from '../api/applications.api';
import { providersApi } from '../api/providers.api';
import { collegesApi } from '../api/colleges.api';
import { transactionsApi } from '../api/transactions.api';
import { simulationApi } from '../api/simulation.api';
import { Badge } from '../components/Badge';
import { useToast } from '../context/ToastContext';

function generateRef(prefix = 'SIM') {
  return `${prefix}-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;
}

function loadPpgSdk() {
  return new Promise((resolve, reject) => {
    if (window.PPG && typeof window.PPG.openCheckout === 'function') {
      return resolve(window.PPG);
    }
    const existing = document.querySelector('script[data-ppg-sdk="true"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(window.PPG));
      existing.addEventListener('error', () => reject(new Error('Failed to load PPG SDK')));
      return;
    }
    const script = document.createElement('script');
    script.src = '/sdk/ppg.js';
    script.async = true;
    script.dataset.ppgSdk = 'true';
    script.onload = () => {
      if (window.PPG) resolve(window.PPG);
      else reject(new Error('PPG SDK loaded but window.PPG is undefined'));
    };
    script.onerror = () => reject(new Error('Could not load /sdk/ppg.js'));
    document.body.appendChild(script);
  });
}

export function SimulationView() {
  const toast = useToast();

  // Reference data
  const [applications, setApplications] = useState([]);
  const [providers, setProviders] = useState([]);
  const [colleges, setColleges] = useState([]);
  const [courses, setCourses] = useState([]);
  const [loadingRef, setLoadingRef] = useState(true);

  // Modes
  const [authMode, setAuthMode] = useState('ADMIN'); // 'ADMIN' | 'S2S'
  const [routingMode, setRoutingMode] = useState('DIRECT'); // 'DIRECT' | 'COLLEGE'

  // S2S credentials
  const [appKey, setAppKey] = useState('');
  const [appSecret, setAppSecret] = useState('');

  // Form parameters
  const [form, setForm] = useState({
    applicationId: '',
    providerConfigurationId: '',
    collegeCode: '',
    courseCode: '',
    selectedCollegeId: '',
    amountInRupees: '10.00',
    currency: 'INR',
    businessReference: generateRef('SIM'),
    idempotencyKey: generateRef('idemp'),
    description: 'Test Fee Payment Simulation',
    returnUrl: '',
    customerName: 'Test Student',
    customerEmail: 'student@pydah.edu.in',
    customerPhone: '9876543210',
    studentId: 'STU2026001',
  });

  // Execution & Live Result state
  const [submitting, setSubmitting] = useState(false);
  const [orderResult, setOrderResult] = useState(null);
  const [liveStatus, setLiveStatus] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [showPayloadPreview, setShowPayloadPreview] = useState(false);
  const pollRef = useRef(null);

  useEffect(() => {
    async function loadReferenceData() {
      try {
        setLoadingRef(true);
        const [appsRes, provRes, colRes] = await Promise.allSettled([
          applicationsApi.list(),
          providersApi.list(),
          collegesApi.getColleges(),
        ]);

        if (appsRes.status === 'fulfilled') {
          const appList = appsRes.value.data || [];
          setApplications(appList);
          const activeApp = appList.find((a) => a.status === 'ACTIVE') || appList[0];
          if (activeApp) {
            setForm((prev) => ({
              ...prev,
              applicationId: activeApp.id || activeApp._id,
            }));
          }
        }

        if (provRes.status === 'fulfilled') {
          const provList = (provRes.value.data || []).filter((p) => p.status === 'ACTIVE');
          setProviders(provList);
          if (provList.length > 0) {
            setForm((prev) => ({
              ...prev,
              providerConfigurationId: provList[0].id || provList[0]._id,
            }));
          }
        }

        if (colRes.status === 'fulfilled') {
          setColleges(colRes.value.data || []);
        }
      } catch (err) {
        toast.error('Failed to load reference data: ' + err.message);
      } finally {
        setLoadingRef(false);
      }
    }

    loadReferenceData();
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  const handleCollegeSelect = async (collegeId) => {
    const col = colleges.find((c) => String(c.id) === String(collegeId));
    setForm((prev) => ({
      ...prev,
      selectedCollegeId: collegeId,
      collegeCode: col ? col.code || String(col.id) : '',
      courseCode: '',
    }));
    setCourses([]);
    if (!collegeId) return;
    try {
      const res = await collegesApi.getCourses(collegeId);
      setCourses(res.data || []);
    } catch {
      setCourses([]);
    }
  };

  const amountInPaise = Math.round((parseFloat(form.amountInRupees) || 0) * 100);

  const buildPayload = () => {
    const payload = {
      businessReference: form.businessReference.trim(),
      amount: amountInPaise,
      currency: form.currency.trim().toUpperCase() || 'INR',
      description: form.description.trim() || undefined,
      customer: {
        name: form.customerName.trim(),
        email: form.customerEmail.trim(),
        phone: form.customerPhone.trim(),
      },
      notes: {
        ...(form.studentId.trim() ? { studentId: form.studentId.trim() } : {}),
        simulatedFrom: 'PPG_ADMIN_SIMULATOR',
      },
    };

    if (form.idempotencyKey.trim()) {
      payload.idempotencyKey = form.idempotencyKey.trim();
    }
    if (form.returnUrl.trim()) {
      payload.returnUrl = form.returnUrl.trim();
    }

    if (routingMode === 'DIRECT' && form.providerConfigurationId) {
      payload.providerConfigurationId = form.providerConfigurationId;
    } else if (routingMode === 'COLLEGE') {
      if (form.collegeCode.trim()) payload.college = form.collegeCode.trim();
      if (form.courseCode.trim()) payload.course = form.courseCode.trim();
    }

    if (authMode === 'ADMIN' && form.applicationId) {
      payload.applicationId = form.applicationId;
    }

    return payload;
  };

  const startPollingStatus = (paymentId) => {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = setInterval(async () => {
      try {
        const res = await simulationApi.getCheckoutStatus(paymentId);
        if (res && res.status) {
          setLiveStatus(res.status);
          if (res.status === 'SUCCEEDED' || res.status === 'FAILED' || res.status === 'CANCELLED') {
            clearInterval(pollRef.current);
            pollRef.current = null;
          }
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 3000);
  };

  const handleOpenDropIn = async (checkoutUrl, paymentId) => {
    try {
      const ppg = await loadPpgSdk();
      // Use relative path if same host / Vite proxy is configured, otherwise full URL
      const targetUrl = checkoutUrl.startsWith('http')
        ? new URL(checkoutUrl).pathname + new URL(checkoutUrl).search
        : checkoutUrl;

      ppg.openCheckout({
        checkoutUrl: targetUrl,
        onSuccess: (data) => {
          toast.success('Payment completed successfully!');
          setLiveStatus('SUCCEEDED');
          if (pollRef.current) clearInterval(pollRef.current);
          setOrderResult((prev) =>
            prev ? { ...prev, status: 'SUCCEEDED', callbackData: data } : prev
          );
        },
        onFailure: (err) => {
          toast.error('Payment failed: ' + (err?.message || 'Transaction declined'));
          setLiveStatus('FAILED');
        },
        onClose: () => {
          refreshStatus(paymentId);
        },
      });
    } catch (err) {
      toast.error('Failed to open PPG SDK modal: ' + err.message);
    }
  };

  const handleCreateOrder = async (launchImmediately = false) => {
    if (!form.businessReference.trim()) {
      toast.error('Business Reference is required.');
      return;
    }
    if (amountInPaise <= 0) {
      toast.error('Amount must be greater than 0.');
      return;
    }
    if (authMode === 'S2S' && (!appKey.trim() || !appSecret.trim())) {
      toast.error('Please enter both X-App-Key and X-App-Secret for S2S mode.');
      return;
    }

    try {
      setSubmitting(true);
      const payload = buildPayload();
      let res;
      if (authMode === 'ADMIN') {
        res = await simulationApi.simulate(payload, form.idempotencyKey.trim());
      } else {
        res = await simulationApi.createS2S(payload, {
          appKey: appKey.trim(),
          appSecret: appSecret.trim(),
          idempotencyKey: form.idempotencyKey.trim(),
        });
      }

      const data = res.data;
      setOrderResult(data);
      setLiveStatus(data.status);
      toast.success(res.message || 'Payment order created!');
      startPollingStatus(data.paymentId);

      if (launchImmediately && data.checkoutUrl) {
        await handleOpenDropIn(data.checkoutUrl, data.paymentId);
      }
    } catch (err) {
      toast.error(err.message || 'Failed to create payment order');
    } finally {
      setSubmitting(false);
    }
  };

  const refreshStatus = async (paymentId) => {
    const id = paymentId || orderResult?.paymentId;
    if (!id) return;
    try {
      const res = await simulationApi.getCheckoutStatus(id);
      if (res?.status) {
        setLiveStatus(res.status);
        toast.info(`Current status: ${res.status}`);
      }
    } catch (err) {
      toast.error('Status check failed: ' + err.message);
    }
  };

  const handleSyncProvider = async () => {
    if (!orderResult?.paymentId) return;
    try {
      setSyncing(true);
      const res = await transactionsApi.sync(orderResult.paymentId);
      const updated = res.data?.payment;
      if (updated?.status) {
        setLiveStatus(updated.status);
        setOrderResult((prev) => ({ ...prev, status: updated.status }));
      }
      toast.success(`Synced with provider: ${updated?.status || 'Done'}`);
    } catch (err) {
      toast.error('Provider sync failed: ' + err.message);
    } finally {
      setSyncing(false);
    }
  };

  const regenerateRefs = () => {
    setForm((prev) => ({
      ...prev,
      businessReference: generateRef('SIM'),
      idempotencyKey: generateRef('idemp'),
    }));
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-indigo-50/70 border border-indigo-200/80 rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-bold text-indigo-950 flex items-center gap-2">
            <FlaskConical className="w-4 h-4 text-indigo-600" />
            <span>End-to-End Payment Flow Simulator</span>
          </h3>
          <p className="text-xs text-indigo-800/80 mt-1">
            Fill in payment parameters, test dynamic college/course routing or a specific gateway account (Razorpay, Cashfree, Easebuzz, Mock), launch the checkout UI, and verify live status transitions.
          </p>
        </div>
        <button
          type="button"
          onClick={regenerateRefs}
          className="px-3.5 py-2 bg-white border border-indigo-200 hover:bg-indigo-100/60 text-indigo-700 rounded-xl text-xs font-bold shrink-0 transition-colors"
        >
          ↻ New Reference &amp; Idempotency Key
        </button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Column: Parameter Form */}
        <div className="xl:col-span-7 bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6 space-y-5">
          {/* 1. Auth & Application Selection */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                1. Caller Application &amp; Auth Mode
              </label>
              <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setAuthMode('ADMIN')}
                  className={`px-3 py-1 rounded-lg font-semibold transition-all ${
                    authMode === 'ADMIN'
                      ? 'bg-white text-indigo-700 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Admin Simulator
                </button>
                <button
                  type="button"
                  onClick={() => setAuthMode('S2S')}
                  className={`px-3 py-1 rounded-lg font-semibold transition-all ${
                    authMode === 'S2S'
                      ? 'bg-white text-indigo-700 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  S2S Key &amp; Secret
                </button>
              </div>
            </div>

            {authMode === 'ADMIN' ? (
              <div>
                <select
                  value={form.applicationId}
                  onChange={(e) => setForm({ ...form, applicationId: e.target.value })}
                  disabled={loadingRef}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800"
                >
                  {applications.length === 0 && <option value="">No applications found</option>}
                  {applications.map((app) => (
                    <option key={app.id || app._id} value={app.id || app._id}>
                      {app.name} ({app.code}) — {app.status}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    X-App-Key *
                  </label>
                  <input
                    type="text"
                    value={appKey}
                    onChange={(e) => setAppKey(e.target.value)}
                    placeholder="app_key_..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    X-App-Secret *
                  </label>
                  <input
                    type="password"
                    value={appSecret}
                    onChange={(e) => setAppSecret(e.target.value)}
                    placeholder="app_sec_..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs"
                  />
                </div>
              </div>
            )}
          </div>

          {/* 2. Gateway Routing */}
          <div className="space-y-3 pt-4 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                2. Gateway Routing Target
              </label>
              <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setRoutingMode('DIRECT')}
                  className={`px-3 py-1 rounded-lg font-semibold transition-all ${
                    routingMode === 'DIRECT'
                      ? 'bg-white text-indigo-700 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Direct Account
                </button>
                <button
                  type="button"
                  onClick={() => setRoutingMode('COLLEGE')}
                  className={`px-3 py-1 rounded-lg font-semibold transition-all ${
                    routingMode === 'COLLEGE'
                      ? 'bg-white text-indigo-700 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  College / Course Rule
                </button>
              </div>
            </div>

            {routingMode === 'DIRECT' ? (
              <div>
                <select
                  value={form.providerConfigurationId}
                  onChange={(e) => setForm({ ...form, providerConfigurationId: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800"
                >
                  <option value="">Auto-resolve Application Default</option>
                  {providers.map((p) => (
                    <option key={p.id || p._id} value={p.id || p._id}>
                      [{p.provider} • {p.environment}] {p.name} ({p.maskedKeyId})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    College (Select or Type Code)
                  </label>
                  {colleges.length > 0 && (
                    <select
                      value={form.selectedCollegeId}
                      onChange={(e) => handleCollegeSelect(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs mb-2"
                    >
                      <option value="">-- Select from MySQL --</option>
                      {colleges.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.code || c.id})
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    type="text"
                    value={form.collegeCode}
                    onChange={(e) => setForm({ ...form, collegeCode: e.target.value })}
                    placeholder="e.g. PYDAH_ENG"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Course (Optional)
                  </label>
                  {courses.length > 0 && (
                    <select
                      value={form.courseCode}
                      onChange={(e) => setForm({ ...form, courseCode: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs mb-2"
                    >
                      <option value="">-- College-Wide (No Course) --</option>
                      {courses.map((cr) => (
                        <option key={cr.id} value={cr.code || cr.name}>
                          {cr.name} ({cr.code || cr.id})
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    type="text"
                    value={form.courseCode}
                    onChange={(e) => setForm({ ...form, courseCode: e.target.value })}
                    placeholder="e.g. BTECH_CSE (optional)"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs"
                  />
                </div>
              </div>
            )}
          </div>

          {/* 3. Payment Amount & References */}
          <div className="space-y-3 pt-4 border-t border-slate-100">
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
              3. Transaction Parameters
            </label>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Amount (INR ₹) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  value={form.amountInRupees}
                  onChange={(e) => setForm({ ...form, amountInRupees: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs font-bold text-emerald-700"
                />
                <div className="text-[10px] text-slate-400 mt-1 font-mono">
                  Sends: {amountInPaise} paise
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Currency
                </label>
                <input
                  type="text"
                  maxLength={3}
                  value={form.currency}
                  onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs uppercase"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Student / Ref ID (Notes)
                </label>
                <input
                  type="text"
                  value={form.studentId}
                  onChange={(e) => setForm({ ...form, studentId: e.target.value })}
                  placeholder="STU2026001"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Business Reference (Invoice / Receipt) *
                </label>
                <input
                  type="text"
                  value={form.businessReference}
                  onChange={(e) => setForm({ ...form, businessReference: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Idempotency Key (Optional)
                </label>
                <input
                  type="text"
                  value={form.idempotencyKey}
                  onChange={(e) => setForm({ ...form, idempotencyKey: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Description
                </label>
                <input
                  type="text"
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Return URL (Optional Override)
                </label>
                <input
                  type="url"
                  value={form.returnUrl}
                  onChange={(e) => setForm({ ...form, returnUrl: e.target.value })}
                  placeholder="https://your-app.com/payment-callback"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs"
                />
              </div>
            </div>
          </div>

          {/* 4. Customer Info */}
          <div className="space-y-3 pt-4 border-t border-slate-100">
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
              4. Customer / Student Details
            </label>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Name</label>
                <input
                  type="text"
                  value={form.customerName}
                  onChange={(e) => setForm({ ...form, customerName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Email</label>
                <input
                  type="email"
                  value={form.customerEmail}
                  onChange={(e) => setForm({ ...form, customerEmail: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Phone</label>
                <input
                  type="text"
                  value={form.customerPhone}
                  onChange={(e) => setForm({ ...form, customerPhone: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs"
                />
              </div>
            </div>
          </div>

          {/* Submit Buttons */}
          <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-end gap-3">
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleCreateOrder(false)}
              className="px-4 py-2.5 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold transition-colors disabled:opacity-50"
            >
              Create Order Only
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleCreateOrder(true)}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-md shadow-indigo-600/20 transition-all disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{submitting ? 'Creating Order...' : 'Create & Launch Checkout'}</span>
            </button>
          </div>
        </div>

        {/* Right Column: Live Checkout Runner & Payload Preview */}
        <div className="xl:col-span-5 space-y-5">
          {/* Active Order / Checkout Execution Card */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900">Checkout Session &amp; Live Status</h4>
              {liveStatus && <Badge status={liveStatus} />}
            </div>

            {!orderResult ? (
              <div className="py-10 text-center border-2 border-dashed border-slate-200 rounded-xl">
                <CreditCard className="w-7 h-7 text-slate-400 mx-auto mb-2" strokeWidth={1.75} />
                <div className="text-xs font-semibold text-slate-600">
                  No active simulation session yet
                </div>
                <p className="text-[11px] text-slate-400 mt-1 max-w-xs mx-auto">
                  Configure parameters on the left and click <strong>Create &amp; Launch Checkout</strong> to test the full payment flow.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-4 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Payment ID:</span>
                    <span className="font-mono font-bold text-slate-800">{orderResult.paymentId}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Resolved Provider:</span>
                    <span className="font-bold text-indigo-600">{orderResult.provider}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Provider Order / Key:</span>
                    <span className="font-mono text-slate-700 truncate max-w-[200px]">
                      {orderResult.providerOrderId || '—'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Amount:</span>
                    <span className="font-bold text-emerald-700">
                      ₹{(orderResult.amount / 100).toFixed(2)} ({orderResult.amount} paise)
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Business Ref:</span>
                    <span className="font-mono text-slate-700">{orderResult.businessReference}</span>
                  </div>
                </div>

                {/* Launch Buttons */}
                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={() => handleOpenDropIn(orderResult.checkoutUrl, orderResult.paymentId)}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-md shadow-indigo-600/20 transition-all"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Launch Drop-in Modal (ppg.js)</span>
                  </button>

                  <div className="grid grid-cols-2 gap-2.5">
                    <a
                      href={
                        orderResult.relativeCheckoutUrl ||
                        (orderResult.checkoutUrl?.startsWith('http')
                          ? new URL(orderResult.checkoutUrl).pathname
                          : orderResult.checkoutUrl)
                      }
                      target="_blank"
                      rel="noreferrer"
                      className="py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold text-center transition-colors"
                    >
                      Open in New Tab
                    </a>
                    <button
                      type="button"
                      onClick={() => refreshStatus(orderResult.paymentId)}
                      className="inline-flex items-center justify-center gap-1.5 py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Refresh Status</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={syncing}
                    onClick={handleSyncProvider}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 rounded-xl text-xs font-semibold transition-colors disabled:opacity-50"
                  >
                    <Scale className="w-3.5 h-3.5" />
                    <span>{syncing ? 'Syncing with Provider...' : 'Force Sync with Provider API'}</span>
                  </button>
                </div>

                {/* Raw Response */}
                <div>
                  <div className="text-[11px] font-bold text-slate-500 uppercase mb-1.5">
                    Order Response Payload
                  </div>
                  <pre className="bg-slate-900 text-emerald-300 p-3.5 rounded-xl text-[11px] font-mono overflow-x-auto max-h-56">
                    {JSON.stringify(orderResult, null, 2)}
                  </pre>
                </div>
              </div>
            )}
          </div>

          {/* Request Payload Preview */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                Request JSON Preview
              </span>
              <button
                type="button"
                onClick={() => setShowPayloadPreview(!showPayloadPreview)}
                className="text-xs text-indigo-600 font-semibold hover:underline"
              >
                {showPayloadPreview ? 'Hide' : 'Show'}
              </button>
            </div>
            {showPayloadPreview && (
              <pre className="mt-3 bg-slate-900 text-sky-300 p-3.5 rounded-xl text-[11px] font-mono overflow-x-auto max-h-64">
                {JSON.stringify(buildPayload(), null, 2)}
              </pre>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
