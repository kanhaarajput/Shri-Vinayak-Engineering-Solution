import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEMO_MODE, POSITIONS, WORK_TYPES, uid, todayStr, monthStr, fmtMoney, fmtTime, fmtDate, fmtDateTime,
  haversineMeters, loadState, saveState, resetDemoData,
  emptyState, DEFAULT_SETTINGS, syncToApi, compressImageFile, uploadPhotoOrDataUrl,
} from './store.js';
import {
  hasToken, clearToken, login as apiLogin, register as apiRegister, fetchState,
  changePassword, adminResetPassword, adminDisconnect,
} from './api.js';
import { Link } from 'react-router-dom';
import './employee.css';

const STATUS_LABEL = {
  pending: 'Pending', approved: 'Present (Approved)', halfday: 'Half Day',
  rejected: 'Absent / Reject', active: 'Active', inactive: 'Inactive',
  Running: 'Running', Ready: 'Ready', Delivered: 'Delivered', paid: 'Paid', unpaid: 'Pending',
};

function Badge({ value }) {
  return <span className={`badge b-${String(value).toLowerCase()}`}>{STATUS_LABEL[value] || value}</span>;
}

const ROLE_LABEL = { admin: 'Admin', manager: 'Manager', employee: 'Employee' };
const roleLabel = (user) => ROLE_LABEL[user?.role] || 'Employee';
const roleLine = (user) => `Role: ${roleLabel(user)}${user?.position ? ` · ${user.position}` : ''}`;

function Brand({ big = false, center = false, sub = 'IMT Manesar, Gurugram' }) {
  return (
    <div className={`brand${center ? ' center' : ''}`}>
      <img className={`brand-logo${big ? ' big' : ''}`} src="/logo.jpeg" alt="Shri Vinayak logo" />
      <div>
        <strong>Shri Vinayak <span className="brand-accent">Engineering Solutions</span></strong>
        <small>{sub}</small>
      </div>
    </div>
  );
}

function Avatar({ user, size = '' }) {
  if (user?.photoUrl) return <img className={`avatar ${size}`} src={user.photoUrl} alt={user.name || 'Employee'} />;
  const initials = (user?.name || '?').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  return <span className={`avatar avatar-fallback ${size}`}>{initials}</span>;
}

const employeeCodeOf = (user) => user?.employeeCode || 'SV---';

// Employee I-Card. compact = sidebar side card; full = profile / detail view.
function EmployeeIdCard({ user, compact = false }) {
  if (!user) return null;
  return (
    <div className={`id-card${compact ? ' compact' : ''}`}>
      <div className="id-card-head">
        <img src="/logo.jpeg" alt="Shri Vinayak logo" />
        <div>
          <strong>Shri Vinayak Engineering Solutions</strong>
          <small>Employee Identity Card</small>
        </div>
      </div>
      <div className="id-card-body">
        <Avatar user={user} size={compact ? '' : 'large'} />
        <div className="id-card-info">
          <strong className="id-card-name">{user.name}</strong>
          <span className="id-card-code">Employee ID: {employeeCodeOf(user)}</span>
          <small>{user.position || user.requestedPosition || roleLabel(user)}</small>
          {!compact && <small>Role: {roleLabel(user)}</small>}
          {!compact && <small>Phone: {user.mobile || user.phone || '—'}</small>}
          {!compact && user.email && <small>Email: {user.email}</small>}
          {!compact && user.joiningDate && <small>Joining Date: {fmtDate(user.joiningDate)}</small>}
          <span className="id-card-status"><Badge value={user.status} /></span>
        </div>
      </div>
      {!compact && <div className="id-card-foot">IMT Manesar, Gurugram, Haryana</div>}
    </div>
  );
}

const NAV_ICONS = {
  dashboard: '▦', employees: '👥', attendance: '◉', leave: '☰',
  salary: '₹', payments: '⇄', jobs: '⚙', notices: '🔔', profile: '👤', settings: '⚙',
};

// Compress the photo (max 800px, JPEG, ~300KB) and try a Cloudinary upload.
// If upload is not possible (no token at registration, or Cloudinary is not
// configured), the compressed data URL is saved instead.
function fileToDataUrl(file, cb, folder = 'employee') {
  if (!file) return;
  compressImageFile(file)
    .then((dataUrl) => uploadPhotoOrDataUrl(dataUrl, folder))
    .then(cb)
    .catch((e) => { console.error(e); cb(''); alert(e.message); });
}

function EmployeeInner() {
  const [state, setState] = useState(() => (DEMO_MODE ? loadState() : emptyState()));
  const [view, setView] = useState('dashboard');
  const [toast, setToast] = useState('');
  // Real mode: if a token exists, load state from the server first (booting)
  const [booting, setBooting] = useState(!DEMO_MODE && hasToken());
  const stateRef = useRef(state);
  const pollInFlightRef = useRef(false);
  const syncInFlightRef = useRef(0);
  const refreshTimerRef = useRef(null);

  useEffect(() => { if (DEMO_MODE) saveState(state); }, [state]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  // Put server data into state without syncing it back.
  const applyRemote = (partial) => {
    const next = { ...stateRef.current, ...partial };
    stateRef.current = next;
    setState(next);
  };

  // Merge server state into local state (replace collections; session comes from the server).
  const applyServerState = (data) => {
    const me = data.me || null;
    let users = data.users || [];
    if (me && !users.some((u) => u.id === me.id)) users = [me, ...users];
    applyRemote({
      users,
      attendance: data.attendance || [],
      leaves: data.leaves || [],
      salaries: data.salaries || [],
      payments: data.payments || [],
      jobs: data.jobs || [],
      notices: [...(data.notices || [])].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')),
      settings: { ...DEFAULT_SETTINGS, ...(data.settings || {}) },
      sessionUid: me ? me.id : null,
    });
  };

  const logoutLocal = () => {
    clearToken();
    try { localStorage.removeItem('shri_admin_auth'); } catch { /* ignore */ }
    applyRemote(emptyState());
    setView('dashboard');
  };

  // GET /employee/state — used for polling and for refresh after sync.
  // Polls never overlap, and refresh waits while a sync is running so a
  // just-made local edit is not overwritten by older server data.
  const refreshState = async ({ silent = true } = {}) => {
    if (DEMO_MODE || !hasToken() || pollInFlightRef.current) return false;
    if (syncInFlightRef.current > 0) { scheduleRefresh(2000); return false; }
    pollInFlightRef.current = true;
    try {
      applyServerState(await fetchState());
      return true;
    } catch (e) {
      if (e.status === 401) {
        // Disconnected by admin / password changed elsewhere.
        logoutLocal();
        setToast(e.message || 'Session disconnected. Please login again.');
      } else if (!silent) setToast(e.network ? 'The server is waking up, please wait…' : e.message);
      return false;
    } finally {
      pollInFlightRef.current = false;
    }
  };
  const scheduleRefresh = (delay = 800) => {
    clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(() => refreshState(), delay);
  };

  // All UI changes go through here. Demo mode keeps local state only;
  // real mode also sends the diff to the MongoDB backend.
  const patch = (partialOrFn) => {
    const prev = stateRef.current;
    const partial = typeof partialOrFn === 'function' ? partialOrFn(prev) : partialOrFn;
    const next = { ...prev, ...partial };
    stateRef.current = next;
    setState(next);
    if (!DEMO_MODE) {
      syncInFlightRef.current += 1;
      syncToApi(prev, next, prev.sessionUid)
        .then((res) => {
          if (res?.rejected?.length) {
            setToast('Some changes were not accepted by the server (permission). Refreshing data.');
          }
          scheduleRefresh();
        })
        .catch((e) => {
          console.error('Sync error', e);
          if (e.status === 401) {
            logoutLocal();
            setToast(e.message || 'Session disconnected. Please login again.');
            return;
          }
          setToast(e.network
            ? 'The server is waking up, please wait… the change was not saved, please try again.'
            : 'Could not save — ' + e.message);
        })
        .finally(() => { syncInFlightRef.current -= 1; });
    }
  };

  /* Real mode: MongoDB backend API — token session, 15s polling */
  useEffect(() => {
    if (DEMO_MODE || !hasToken()) return undefined;
    let cancelled = false;
    (async () => {
      // The free Render server may be asleep, so the first request can be slow — retry.
      for (let attempt = 0; attempt < 4 && !cancelled; attempt++) {
        if (await refreshState({ silent: attempt < 3 })) break;
        if (!hasToken()) break; // 401 — session ended
        await new Promise((r) => setTimeout(r, 5000));
      }
      if (!cancelled) setBooting(false);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (DEMO_MODE || !state.sessionUid) return undefined;
    const t = setInterval(() => refreshState(), 15000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.sessionUid]);

  const realLogin = async (email, password) => {
    await apiLogin(email, password);
    await refreshState({ silent: false });
    setView('dashboard');
  };
  const realRegister = async (reg) => {
    // The photo travels with the profile as a data URL (there is no token
    // at registration time, so Cloudinary upload applies to later photos;
    // the backend may move it to Cloudinary).
    await apiRegister({ ...reg, email: reg.email.trim() });
    await refreshState({ silent: false });
  };
  const logout = () => {
    // Also close website admin access
    try { localStorage.removeItem('shri_admin_auth'); } catch { /* ignore */ }
    if (DEMO_MODE) return patch({ sessionUid: null });
    logoutLocal();
    return undefined;
  };
  const me = state.users.find((u) => u.id === state.sessionUid) || null;
  const isAdmin = me?.role === 'admin';
  const canManage = me?.role === 'admin' || me?.role === 'manager';

  // Open the old website admin panel from this same login: give the
  // 'shri_admin_auth' flag only to an active admin; remove it for
  // employees, managers, and on logout.
  useEffect(() => {
    try {
      if (me?.role === 'admin' && me?.status === 'active') {
        localStorage.setItem('shri_admin_auth', 'true');
      } else {
        localStorage.removeItem('shri_admin_auth');
      }
    } catch { /* ignore if localStorage is unavailable */ }
  }, [me?.role, me?.status]);
  const userName = (id) => state.users.find((u) => u.id === id)?.name || '—';

  if (!DEMO_MODE && booting) {
    return (
      <div className="auth-wrap"><div className="auth-card">
        <Brand big center sub="Connecting to the server… (this can take a little time if the server was asleep)" />
      </div></div>
    );
  }

  if (!me) {
    return (
      <AuthScreen
        state={state}
        onLogin={(user) => { patch({ sessionUid: user.id }); setView('dashboard'); }}
        onRegister={(user) => patch({ users: [...state.users, user] })}
        realLogin={realLogin}
        realRegister={realRegister}
        setToast={setToast}
        toast={toast}
      />
    );
  }

  if (!DEMO_MODE && me.status !== 'active') {
    return (
      <div className="auth-wrap"><div className="auth-card">
        <Brand big center sub="Employee Software · IMT Manesar" />
        <h2 style={{ textAlign: 'center' }}>Hello {me.name}</h2>
        <p className="muted center">
          {me.status === 'pending'
            ? 'Your registration is pending admin approval. The admin will assign your role, position, salary, and shift, and then this software will open. Keep checking this page.'
            : 'Your account is inactive. Please contact the admin.'}
        </p>
        <p className="center applied-role">
          <strong>Your Employee ID: {employeeCodeOf(me)}</strong>
        </p>
        <p className="center applied-role">
          <strong>Applied Role: {me.requestedPosition || 'Not selected'}</strong>
          {me.status === 'pending' ? ' — waiting for admin approval' : ''}
        </p>
        <p className="muted center">
          This page will open automatically once the admin approves you — it checks every 15 seconds.
        </p>
        <p className="muted center"><Link to="/">← Back to Website</Link></p>
        <button className="btn primary full" onClick={logout}>Logout</button>
      </div></div>
    );
  }

  const tabs = [
    ['dashboard', 'Dashboard'],
    ...(canManage ? [['employees', 'Manage Team']] : []),
    ['attendance', 'Attendance'],
    ['leave', 'Leave'],
    ['salary', 'Salary'],
    ...(canManage ? [['payments', 'Payments Ledger']] : []),
    ['jobs', 'Job Work'],
    ['notices', 'Notice'],
    ['profile', 'My Profile'],
    ...(isAdmin ? [['settings', 'Settings']] : []),
  ];

  const pendingCounts = {
    employees: state.users.filter((u) => u.status === 'pending').length,
    attendance: state.attendance.filter((a) => a.date === todayStr() && a.status === 'pending').length,
    leave: state.leaves.filter((l) => l.status === 'pending').length,
  };

  return (
    <div className="layout">
      <aside className="sidebar">
        <Brand sub="IMT Manesar · Employee Software" />
        <div className="me-box">
          <Avatar user={me} />
          <div>
            <strong>{me.name}</strong>
            <small>{roleLine(me)}</small>
          </div>
          <span className="online-dot" title="Active" />
        </div>
        <EmployeeIdCard user={me} compact />
        <nav>
          {tabs.map(([key, label]) => (
            <button key={key} className={view === key ? 'nav active' : 'nav'} onClick={() => setView(key)}>
              <span className="nav-label"><span className="nav-icon">{NAV_ICONS[key] || '•'}</span>{label}</span>
              {canManage && pendingCounts[key] > 0 && <span className="count">{pendingCounts[key]}</span>}
            </button>
          ))}
        </nav>
        {isAdmin && (
          /* Plain <a> = full reload, so DataContext re-reads the
             'shri_admin_auth' flag and opens the website admin (an SPA Link would not). */
          <div className="website-admin-section">
            <div className="side-section-title">🌐 Website Admin</div>
            {[
              ['/admin', 'Website Overview', '▦'],
              ['/admin/home', 'Home Sections', '🏠'],
              ['/admin/about', 'About Sections', 'ℹ'],
              ['/admin/services', 'Services Sections', '⚙'],
              ['/admin/gallery', 'Gallery Sections', '🖼'],
              ['/admin/contact', 'Contact Sections', '✉'],
              ['/admin/settings', 'Site Settings', '🔧'],
            ].map(([path, label, icon]) => (
              <a key={path} className="nav website-admin-nav" href={path}>
                <span className="nav-label"><span className="nav-icon">{icon}</span>{label}</span>
              </a>
            ))}
          </div>
        )}
        <button className="nav logout" onClick={logout}><span className="nav-label"><span className="nav-icon">⏻</span>Logout</span></button>
        <Link className="nav back-nav" to="/"><span className="nav-label"><span className="nav-icon">←</span>Back to Website</span></Link>
        <div className="side-note">
          {DEMO_MODE ? 'DEMO MODE — sample data, saved in this browser.' : 'LIVE — data is saved in the company MongoDB database.'}
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <h1>{tabs.find(([k]) => k === view)?.[1] || 'Dashboard'}</h1>
            <p>{state.settings.address} · {state.settings.phone}</p>
          </div>
          <div className="topbar-right">
            <div className="date-chip">{fmtDate(todayStr())}</div>
            <div className="user-chip"><Avatar user={me} size="small" /><div><strong>{me.name}</strong><small>{roleLine(me)}</small></div></div>
          </div>
        </header>

        {view === 'dashboard' && <Dashboard state={state} me={me} canManage={canManage} isAdmin={isAdmin} go={setView} />}
        {view === 'employees' && canManage && (
          <Employees state={state} patch={patch} isAdmin={isAdmin} meId={me.id} setToast={setToast} />
        )}
        {view === 'attendance' && (
          <Attendance state={state} patch={patch} me={me} canManage={canManage} userName={userName} setToast={setToast} />
        )}
        {view === 'leave' && (
          <Leave state={state} patch={patch} me={me} canManage={canManage} userName={userName} setToast={setToast} />
        )}
        {view === 'salary' && (
          <Salary state={state} patch={patch} me={me} isAdmin={isAdmin} canManage={canManage} setToast={setToast} />
        )}
        {view === 'payments' && canManage && (
          <Payments state={state} patch={patch} me={me} isAdmin={isAdmin} setToast={setToast} />
        )}
        {view === 'jobs' && (
          <Jobs state={state} patch={patch} me={me} canManage={canManage} userName={userName} setToast={setToast} />
        )}
        {view === 'notices' && (
          <Notices state={state} patch={patch} me={me} isAdmin={isAdmin} userName={userName} setToast={setToast} />
        )}
        {view === 'profile' && (
          <Profile me={me} setToast={setToast} />
        )}
        {view === 'settings' && isAdmin && (
          <Settings state={state} patch={patch} setState={setState} setToast={setToast} />
        )}

        <footer className="footer">
          Shri Vinayak Engineering Solutions · IMT Manesar ·{' '}
          {DEMO_MODE
            ? 'This is a DEMO preview — sample data only.'
            : 'All data is saved in the company MongoDB database.'}
        </footer>
      </main>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

/* ---------------- Auth ---------------- */
function AuthScreen({ state, onLogin, onRegister, realLogin, realRegister, toast, setToast }) {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ email: '', password: '' });
  const [reg, setReg] = useState({
    name: '', mobile: '', email: '', password: '', address: '', aadhaarLast4: '',
    bankUpi: '', emergencyContact: '', joiningDate: todayStr(), photoUrl: '', requestedPosition: 'Helper',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const authError = (e) => {
    if (e?.network) return 'The server is waking up, please wait and try again…';
    if (e?.status === 401) return 'Incorrect Employee ID / email or password.';
    if (e?.status === 409) return 'This email is already registered. Please log in.';
    return e?.message || 'Something went wrong. Please try again.';
  };

  const login = async (email, password) => {
    if (!DEMO_MODE) {
      try { setError(''); setBusy(true); await realLogin(email, password); }
      catch (e) { setError(authError(e)); }
      finally { setBusy(false); }
      return;
    }
    const loginId = email.trim().toLowerCase();
    const user = state.users.find(
      (u) => ((u.email || '').toLowerCase() === loginId
        || (u.employeeCode || '').toLowerCase() === loginId) && u.password === password,
    );
    if (!user) return setError('Incorrect Employee ID / email or password.');
    if (user.status === 'pending') return setError('Your registration is pending admin approval. You can log in after the admin assigns your role and position.');
    if (user.status === 'inactive') return setError('Your account is inactive. Please contact the admin.');
    setError('');
    onLogin(user);
  };

  const register = async (e) => {
    e.preventDefault();
    if (!DEMO_MODE) {
      try {
        setError('');
        setBusy(true);
        await realRegister(reg);
        setToast('Registration successful! The software will open after the admin approves you and assigns your role and position.');
      } catch (err) { setError(authError(err)); }
      finally { setBusy(false); }
      return;
    }
    if (state.users.some((u) => u.email.toLowerCase() === reg.email.trim().toLowerCase())) {
      return setError('This email is already registered.');
    }
    const nextCodeNumber = state.users.reduce((m, u) => {
      const n = /^SV(\d+)$/i.exec(u.employeeCode || '');
      return Math.max(m, n ? Number(n[1]) : 0);
    }, 0) + 1;
    onRegister({
      id: uid(), ...reg, email: reg.email.trim(), role: 'employee', position: '',
      employeeCode: `SV${String(nextCodeNumber).padStart(3, '0')}`, 
      status: 'pending', monthlySalary: 0, shiftStart: '09:00', shiftEnd: '18:00',
      createdAt: new Date().toISOString(),
    });
    setMode('login');
    setError('');
    setToast('Registration successful! You can log in after the admin approves you and assigns your role and position.');
  };

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <Brand big center sub="Employee Software · IMT Manesar, Gurugram" />
        <p className="auth-tagline">Laser Welding · VMC Machining · Wire-Cut EDM · Die &amp; Mould Work</p>
        <p className="center back-link"><Link to="/">← Back to Website</Link></p>
        <div className="auth-tabs">
          <button className={mode === 'login' ? 'active' : ''} onClick={() => setMode('login')}>Login</button>
          <button className={mode === 'register' ? 'active' : ''} onClick={() => setMode('register')}>Employee Register</button>
        </div>
        {error && <div className="alert">{error}</div>}

        {mode === 'login' ? (
          <form onSubmit={(e) => { e.preventDefault(); login(form.email, form.password); }}>
            <label>Employee ID / Email<input type="text" autoComplete="username" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="SV001 or email" /></label>
            <label>Password<input type="password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="Password" /></label>
            <button className="btn primary full" type="submit" disabled={busy}>{busy ? 'Connecting to the server…' : 'Log In'}</button>
            {DEMO_MODE && (
              <div className="demo-box">
                <strong>Demo login (sample):</strong>
                <button type="button" className="btn" onClick={() => login('admin@shrivinayak.local', 'admin123')}>Admin demo</button>
                <button type="button" className="btn" onClick={() => login('suresh@shrivinayak.local', 'emp123')}>Employee demo</button>
                <small>Admin: admin@shrivinayak.local / admin123 · Employee: suresh@shrivinayak.local / emp123</small>
              </div>
            )}
          </form>
        ) : (
          <form onSubmit={register} className="grid2">
            <label>Full Name *<input required value={reg.name} onChange={(e) => setReg({ ...reg, name: e.target.value })} /></label>
            <label>Mobile Number *<input required inputMode="tel" value={reg.mobile} onChange={(e) => setReg({ ...reg, mobile: e.target.value })} /></label>
            <label>Email *<input required type="email" value={reg.email} onChange={(e) => setReg({ ...reg, email: e.target.value })} /></label>
            <label>Password *<input required type="password" minLength="6" value={reg.password} onChange={(e) => setReg({ ...reg, password: e.target.value })} /></label>
            <label>Applying for Role / Position *
              <select required value={reg.requestedPosition} onChange={(e) => setReg({ ...reg, requestedPosition: e.target.value })}>
                {POSITIONS.filter((pos) => pos !== 'Owner/Admin').map((pos) => <option key={pos} value={pos}>{pos}</option>)}
              </select>
            </label>
            <label>Address<input value={reg.address} onChange={(e) => setReg({ ...reg, address: e.target.value })} /></label>
            <label>Aadhaar Last 4 Digits<input maxLength="4" inputMode="numeric" value={reg.aadhaarLast4} onChange={(e) => setReg({ ...reg, aadhaarLast4: e.target.value })} /></label>
            <label>Bank / UPI ID<input value={reg.bankUpi} onChange={(e) => setReg({ ...reg, bankUpi: e.target.value })} placeholder="name@upi" /></label>
            <label>Emergency Contact<input inputMode="tel" value={reg.emergencyContact} onChange={(e) => setReg({ ...reg, emergencyContact: e.target.value })} /></label>
            <label>Joining Date<input type="date" value={reg.joiningDate} onChange={(e) => setReg({ ...reg, joiningDate: e.target.value })} /></label>
            <label>Photo<input type="file" accept="image/*" onChange={(e) => fileToDataUrl(e.target.files[0], (url) => setReg({ ...reg, photoUrl: url }))} /></label>
            {reg.photoUrl && <img className="thumb" src={reg.photoUrl} alt="Employee" />}
            <button className="btn primary full span2" type="submit" disabled={busy}>{busy ? 'Connecting to the server…' : 'Register — Admin Approval Required'}</button>
          </form>
        )}
        <p className="muted center">After registration, the admin will assign your role, position, salary, and shift. Your account becomes active only after approval.</p>
        {!DEMO_MODE && (
          <p className="muted center">Data is saved in the company MongoDB database.</p>
        )}
      </div>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

/* ---------------- Dashboard ---------------- */
function Dashboard({ state, me, canManage, isAdmin, go }) {
  const today = todayStr();
  const todayAtt = state.attendance.filter((a) => a.date === today);
  const month = monthStr();
  const monthPayments = state.payments.filter((p) => p.date.startsWith(month));
  const payIn = monthPayments.filter((p) => p.type === 'in').reduce((s, p) => s + Number(p.amount), 0);
  const payOut = monthPayments.filter((p) => p.type === 'out').reduce((s, p) => s + Number(p.amount), 0);
  const myToday = todayAtt.find((a) => a.uid === me.id);
  const myMonthApproved = state.attendance.filter(
    (a) => a.uid === me.id && a.date.startsWith(month) && (a.status === 'approved' || a.status === 'halfday'),
  ).length;

  const cards = canManage
    ? [
        ['Total Employees', state.users.filter((u) => u.status === 'active' && u.role !== 'admin').length, 'employees'],
        ['Check-ins Today', todayAtt.length, 'attendance'],
        ['Attendance Pending Approval (Evening)', todayAtt.filter((a) => a.status === 'pending').length, 'attendance'],
        ['Registrations Pending Approval', state.users.filter((u) => u.status === 'pending').length, 'employees'],
        ['Leave Pending Approval', state.leaves.filter((l) => l.status === 'pending').length, 'leave'],
        ['Running Jobs', state.jobs.filter((j) => j.status === 'Running' || j.status === 'Pending').length, 'jobs'],
        ['Money Received This Month', fmtMoney(payIn), 'payments'],
        ['Money Paid This Month', fmtMoney(payOut), 'payments'],
      ]
    : [
        ['Today\'s Attendance', myToday ? STATUS_LABEL[myToday.status] : 'Not marked yet', 'attendance'],
        ['Present This Month (Approved)', myMonthApproved + ' days', 'attendance'],
        ['My Salary (Monthly)', fmtMoney(me.monthlySalary), 'salary'],
        ['My Jobs', state.jobs.filter((j) => j.assignedTo === me.id && j.status !== 'Delivered').length, 'jobs'],
      ];

  const CARD_ICONS = ['👥', '◉', '✓', '✎', '☰', '⚙', '₹', '₹'];
  return (
    <>
      <section className="hero">
        <img className="hero-logo" src="/logo.jpeg" alt="Shri Vinayak logo" />
        <div>
          <h2>Hello, {me.name} 👋</h2>
          <p>Shri Vinayak Engineering Solutions · IMT Manesar — today\'s work, attendance, and team in one place.</p>
          <div className="hero-chips">
            <span className="role-badge">{roleLine(me)}</span>
            <span>Laser Welding</span><span>VMC Machining</span><span>Wire-Cut EDM</span><span>Die &amp; Mould</span>
          </div>
        </div>
      </section>
      <div className="cards">
        {cards.map(([label, value, target], i) => (
          <button key={label} className="stat-card" onClick={() => go(target)}>
            <span className="stat-icon">{CARD_ICONS[i % CARD_ICONS.length]}</span>
            <small>{label}</small>
            <strong>{value}</strong>
          </button>
        ))}
        {isAdmin && (
          <a className="stat-card website-admin-card" href="/admin">
            <span className="stat-icon">🌐</span>
            <small>Website Admin</small>
            <strong>Open Website →</strong>
          </a>
        )}
      </div>
      <div className="panel">
        <h2>Latest Notices</h2>
        {state.notices.slice(0, 3).map((n) => (
          <div key={n.id} className="row-item">
            <div><strong>{n.title}</strong><p>{n.message}</p></div>
            <small>{fmtDate(n.createdAt.slice(0, 10))}</small>
          </div>
        ))}
        {state.notices.length === 0 && <p className="muted">No notices yet.</p>}
      </div>
      {canManage && (
        <div className="panel">
          <h2>Today\'s Live Attendance List</h2>
          {todayAtt.length === 0 && <p className="muted">No one has checked in yet today.</p>}
          {todayAtt.map((a) => (
            <div key={a.id} className="row-item">
              <div>
                <strong>{state.users.find((u) => u.id === a.uid)?.name}</strong>
                <p>Check-in {fmtTime(a.checkInAt)} · Check-out {fmtTime(a.checkOutAt)} · Last location {a.lastLocation ? fmtTime(a.lastLocation.at) : '—'}</p>
              </div>
              <Badge value={a.status} />
            </div>
          ))}
          <p className="muted">Attendance becomes final present and counts in salary only after the admin approves it in the evening.</p>
        </div>
      )}
    </>
  );
}

/* ---------------- Employees ---------------- */
function Employees({ state, patch, isAdmin, meId, setToast }) {
  const [approveForm, setApproveForm] = useState({});
  const [editing, setEditing] = useState(null);
  const [resetting, setResetting] = useState(null); // user whose password admin is resetting
  const [resetForm, setResetForm] = useState({ newPassword: '', confirmPassword: '' });
  const [resetError, setResetError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [viewing, setViewing] = useState(null); // employee whose I-Card/detail is open
  const [search, setSearch] = useState('');
  const [posFilter, setPosFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const pending = state.users.filter((u) => u.status === 'pending');
  const othersAll = state.users.filter((u) => u.status !== 'pending');
  const q = search.trim().toLowerCase();
  const others = othersAll.filter((u) =>
    (posFilter === 'all' || u.position === posFilter) &&
    (statusFilter === 'all' || u.status === statusFilter) &&
    (!q || [u.name, u.employeeCode, u.mobile, u.email, u.position, u.requestedPosition, roleLabel(u)].join(' ').toLowerCase().includes(q)));
  const teamStats = {
    total: othersAll.length,
    active: othersAll.filter((u) => u.status === 'active').length,
    inactive: othersAll.filter((u) => u.status === 'inactive').length,
  };

  const getForm = (u) => approveForm[u.id] || { position: POSITIONS.includes(u.requestedPosition) && u.requestedPosition !== 'Owner/Admin' ? u.requestedPosition : 'Helper', monthlySalary: 16000, shiftStart: '09:00', shiftEnd: '18:00', role: u.requestedPosition === 'Manager' ? 'manager' : 'employee' };
  const setForm = (u, partial) => setApproveForm({ ...approveForm, [u.id]: { ...getForm(u), ...partial } });

  const approve = (u) => {
    const f = getForm(u);
    patch({ users: state.users.map((x) => (x.id === u.id ? { ...x, ...f, monthlySalary: Number(f.monthlySalary), status: 'active' } : x)) });
    setToast(`${u.name} is now active — ${f.position}`);
  };
  const setStatus = (u, status) => {
    patch({ users: state.users.map((x) => (x.id === u.id ? { ...x, status } : x)) });
    setToast(`${u.name} is now ${status}`);
  };
  const saveEdit = () => {
    const email = String(editing.email || '').trim().toLowerCase();
    const code = String(editing.employeeCode || '').trim().toUpperCase();
    if (!editing.name?.trim()) return setToast('Name is required.');
    if (email && state.users.some((x) => x.id !== editing.id && (x.email || '').toLowerCase() === email)) {
      return setToast('This email is already used by another employee.');
    }
    if (code && !/^SV\d+$/.test(code)) return setToast('Employee ID must be in SV001 format.');
    if (code && state.users.some((x) => x.id !== editing.id && (x.employeeCode || '').toUpperCase() === code)) {
      return setToast(`Employee ID ${code} is already used by another employee.`);
    }
    const normalizedCode = code ? `SV${String(Number(code.slice(2))).padStart(3, '0')}` : editing.employeeCode;
    patch({ users: state.users.map((x) => (x.id === editing.id
      ? { ...editing, email, employeeCode: normalizedCode, monthlySalary: Number(editing.monthlySalary) } : x)) });
    setEditing(null);
    setToast('Employee updated');
    return undefined;
  };

  // Admin only: permanently delete an employee and their records.
  const deleteUser = (u) => {
    if (u.id === meId) return setToast('You cannot delete your own account.');
    const activeAdmins = state.users.filter((x) => x.role === 'admin' && x.status === 'active').length;
    if (u.role === 'admin' && activeAdmins <= 1) return setToast('You cannot delete the last admin.');
    if (!confirm(`Delete ${u.name} (${employeeCodeOf(u)}) permanently? Their attendance, leave, and salary records will also be deleted. This cannot be undone.`)) return undefined;
    patch({
      users: state.users.filter((x) => x.id !== u.id),
      attendance: state.attendance.filter((x) => x.uid !== u.id),
      leaves: state.leaves.filter((x) => x.uid !== u.id),
      salaries: state.salaries.filter((x) => x.uid !== u.id),
    });
    setViewing(null);
    setToast(`${u.name} has been deleted.`);
    return undefined;
  };

  // Admin only: set a new password for an employee. They are disconnected
  // everywhere and must login with the new password.
  const submitResetPassword = async (e) => {
    e.preventDefault();
    setResetError('');
    if (resetForm.newPassword.length < 6) return setResetError('New password must be at least 6 characters.');
    if (resetForm.newPassword !== resetForm.confirmPassword) return setResetError('New password and confirm password do not match.');
    setBusyId(resetting.id);
    try {
      await adminResetPassword(resetting.id, resetForm.newPassword);
      setToast(`Password reset for ${resetting.name}. They have been disconnected and must login with the new password.`);
      setResetting(null);
      setResetForm({ newPassword: '', confirmPassword: '' });
    } catch (err) {
      setResetError(err.network ? 'The server is waking up, please wait and try again…' : err.message);
    } finally {
      setBusyId('');
    }
    return undefined;
  };

  // Admin only: force-logout a user immediately.
  const disconnectUser = async (u) => {
    if (!confirm(`Disconnect ${u.name}? They will be logged out immediately on all devices and will need to login again.`)) return;
    setBusyId(u.id);
    try {
      await adminDisconnect(u.id);
      setToast(`${u.name} has been disconnected.`);
    } catch (err) {
      setToast(err.network ? 'The server is waking up, please wait and try again…' : err.message);
    } finally {
      setBusyId('');
    }
  };

  return (
    <>
      {pending.length > 0 && (
        <div className="panel highlight">
          <h2>New Registrations — Approve ({pending.length})</h2>
          {pending.map((u) => {
            const f = getForm(u);
            return (
              <div key={u.id} className="approve-box">
                <div className="person-cell">
                  <Avatar user={u} />
                  <div>
                  <strong>{u.name}</strong> <Badge value={u.status} />
                  <p className="applied-role"><strong>Employee ID: {employeeCodeOf(u)}</strong></p>
                  <p className="applied-role"><strong>Applied Role: {u.requestedPosition || 'Not selected'}</strong></p>
                  <p className="muted">{u.mobile} · {u.email} · {u.address || 'No address'} · Aadhaar ****{u.aadhaarLast4 || '----'} · UPI: {u.bankUpi || '—'}</p>
                  </div>
                </div>
                {isAdmin ? (
                  <div className="inline-form">
                    <label>Position
                      <select value={f.position} onChange={(e) => setForm(u, { position: e.target.value })}>
                        {POSITIONS.map((p) => <option key={p}>{p}</option>)}
                      </select>
                    </label>
                    <label>Monthly Salary (₹)<input type="number" value={f.monthlySalary} onChange={(e) => setForm(u, { monthlySalary: e.target.value })} /></label>
                    <label>Shift Start<input type="time" value={f.shiftStart} onChange={(e) => setForm(u, { shiftStart: e.target.value })} /></label>
                    <label>Shift End<input type="time" value={f.shiftEnd} onChange={(e) => setForm(u, { shiftEnd: e.target.value })} /></label>
                    <label>Role
                      <select value={f.role} onChange={(e) => setForm(u, { role: e.target.value })}>
                        <option value="employee">Employee</option>
                        <option value="manager">Manager</option>
                      </select>
                    </label>
                    <button className="btn primary" onClick={() => approve(u)}>Approve + Assign Position</button>
                    <button className="btn danger" onClick={() => setStatus(u, 'inactive')}>Reject</button>
                  </div>
                ) : <p className="muted">The admin will approve this registration.</p>}
              </div>
            );
          })}
        </div>
      )}

      <div className="panel">
        <div className="panel-head">
          <h2>Manage Team — All Employees</h2>
          <div className="team-summary">
            <span className="summary-chip">Total <strong>{teamStats.total}</strong></span>
            <span className="summary-chip green">Active <strong>{teamStats.active}</strong></span>
            <span className="summary-chip">Inactive <strong>{teamStats.inactive}</strong></span>
            {pending.length > 0 && <span className="summary-chip amber">Pending Approval <strong>{pending.length}</strong></span>}
          </div>
        </div>
        <div className="team-toolbar">
          <label className="grow">Search
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Employee ID, name, mobile, email, role, or position…" />
          </label>
          <label>Position
            <select value={posFilter} onChange={(e) => setPosFilter(e.target.value)}>
              <option value="all">All Positions</option>
              {POSITIONS.map((pos) => <option key={pos}>{pos}</option>)}
            </select>
          </label>
          <label>Status
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">All Statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </label>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Employee ID</th><th>Name</th><th>Position</th><th>Mobile</th><th>Salary</th><th>Shift</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              {others.map((u) => (
                <tr key={u.id}>
                  <td><strong>{employeeCodeOf(u)}</strong></td>
                  <td><div className="person-cell"><Avatar user={u} size="small" /><div><strong>{u.name}</strong><br /><small>{u.email}</small></div></div></td>
                  <td>{u.position || '—'}<br /><small>Role: {roleLabel(u)}</small></td>
                  <td>{u.mobile}</td>
                  <td>{fmtMoney(u.monthlySalary)}</td>
                  <td>{u.shiftStart} – {u.shiftEnd}</td>
                  <td><Badge value={u.status} /></td>
                  <td className="actions">
                      <button className="btn small" onClick={() => setViewing(u)}>View ID Card</button>
                      {isAdmin && <button className="btn small" onClick={() => setEditing({ ...u })}>Edit</button>}
                      {isAdmin && u.id !== meId && (
                        <>
                          <button className="btn small" disabled={busyId === u.id}
                            onClick={() => { setResetting(u); setResetForm({ newPassword: '', confirmPassword: '' }); setResetError(''); }}>
                            Reset Password
                          </button>
                          <button className="btn small danger" disabled={busyId === u.id}
                            onClick={() => disconnectUser(u)}>
                            {busyId === u.id ? 'Please wait…' : 'Disconnect'}
                          </button>
                        </>
                      )}
                      {isAdmin && u.role !== 'admin' && (u.status === 'active'
                        ? <button className="btn small danger" onClick={() => setStatus(u, 'inactive')}>Deactivate</button>
                        : <button className="btn small primary" onClick={() => setStatus(u, 'active')}>Activate</button>)}
                      {isAdmin && u.id !== meId && (
                        <button className="btn small danger" onClick={() => deleteUser(u)}>Delete</button>
                      )}
                    </td>
                </tr>
              ))}
              {others.length === 0 && (
                <tr><td colSpan="8" className="empty-cell">No employees found — try changing the search or filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editing && (
        <div className="modal-bg" onClick={() => setEditing(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Edit Employee — {editing.name}</h2>
            <div className="grid2">
              <label>Name<input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></label>
              <label>Employee ID<input value={editing.employeeCode || ''} onChange={(e) => setEditing({ ...editing, employeeCode: e.target.value.toUpperCase() })} placeholder="SV001" /></label>
              <label>Mobile / Phone<input value={editing.mobile || ''} onChange={(e) => setEditing({ ...editing, mobile: e.target.value })} /></label>
              <label>Email<input type="email" value={editing.email || ''} onChange={(e) => setEditing({ ...editing, email: e.target.value })} /></label>
              <label>Role
                <select value={editing.role || 'employee'} onChange={(e) => setEditing({ ...editing, role: e.target.value })}>
                  <option value="employee">Employee</option>
                  <option value="manager">Manager</option>
                  <option value="admin">Admin</option>
                </select>
              </label>
              <label>Status
                <select value={editing.status || 'pending'} onChange={(e) => setEditing({ ...editing, status: e.target.value })}>
                  <option value="pending">Pending</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </label>
              <label>Joining Date<input type="date" value={editing.joiningDate || ''} onChange={(e) => setEditing({ ...editing, joiningDate: e.target.value })} /></label>
              <label>Position
                <select value={editing.position} onChange={(e) => setEditing({ ...editing, position: e.target.value })}>
                  {POSITIONS.map((p) => <option key={p}>{p}</option>)}
                </select>
              </label>
              <label>Monthly Salary (₹)<input type="number" value={editing.monthlySalary} onChange={(e) => setEditing({ ...editing, monthlySalary: e.target.value })} /></label>
              <label>Shift Start<input type="time" value={editing.shiftStart} onChange={(e) => setEditing({ ...editing, shiftStart: e.target.value })} /></label>
              <label>Shift End<input type="time" value={editing.shiftEnd} onChange={(e) => setEditing({ ...editing, shiftEnd: e.target.value })} /></label>
              <label>Bank / UPI<input value={editing.bankUpi || ''} onChange={(e) => setEditing({ ...editing, bankUpi: e.target.value })} /></label>
              <label>Address<input value={editing.address || ''} onChange={(e) => setEditing({ ...editing, address: e.target.value })} /></label>
            </div>
            <div className="actions">
              <button className="btn primary" onClick={saveEdit}>Save</button>
              <button className="btn" onClick={() => setEditing(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {viewing && (
        <div className="modal-bg" onClick={() => setViewing(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Employee Detail — {viewing.name}</h2>
            <EmployeeIdCard user={viewing} />
            <div className="detail-grid">
              <p><strong>Employee ID:</strong> {employeeCodeOf(viewing)}</p>
              <p><strong>Position:</strong> {viewing.position || viewing.requestedPosition || '—'}</p>
              <p><strong>Role:</strong> {roleLabel(viewing)}</p>
              <p><strong>Status:</strong> {STATUS_LABEL[viewing.status] || viewing.status}</p>
              <p><strong>Phone:</strong> {viewing.mobile || viewing.phone || '—'}</p>
              <p><strong>Email:</strong> {viewing.email || '—'}</p>
              <p><strong>Monthly Salary:</strong> {fmtMoney(viewing.monthlySalary)}</p>
              <p><strong>Shift:</strong> {viewing.shiftStart || '09:00'} – {viewing.shiftEnd || '18:00'}</p>
              <p><strong>Joining Date:</strong> {viewing.joiningDate ? fmtDate(viewing.joiningDate) : '—'}</p>
              <p><strong>Address:</strong> {viewing.address || '—'}</p>
            </div>
            <div className="actions">
              {isAdmin && <button className="btn primary" onClick={() => { setEditing({ ...viewing }); setViewing(null); }}>Edit Employee</button>}
              {isAdmin && viewing.id !== meId && <button className="btn danger" onClick={() => deleteUser(viewing)}>Delete Employee</button>}
              <button className="btn" onClick={() => setViewing(null)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {resetting && (
        <div className="modal-bg" onClick={() => setResetting(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Reset Password — {resetting.name}</h2>
            <p className="muted">
              Set a new password for {resetting.name} ({resetting.email}). They will be
              disconnected on all devices and must login with this new password.
            </p>
            <form onSubmit={submitResetPassword} className="grid2">
              <label>New Password
                <input type="password" autoComplete="new-password" value={resetForm.newPassword}
                  onChange={(e) => setResetForm({ ...resetForm, newPassword: e.target.value })} required />
              </label>
              <label>Confirm New Password
                <input type="password" autoComplete="new-password" value={resetForm.confirmPassword}
                  onChange={(e) => setResetForm({ ...resetForm, confirmPassword: e.target.value })} required />
              </label>
              {resetError && <div className="alert span2">{resetError}</div>}
              <div className="actions span2">
                <button className="btn primary" type="submit" disabled={busyId === resetting.id}>
                  {busyId === resetting.id ? 'Resetting…' : 'Reset Password'}
                </button>
                <button className="btn" type="button" onClick={() => setResetting(null)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}

/* ---------------- Attendance ---------------- */
function Attendance({ state, patch, me, canManage, userName, setToast }) {
  const today = todayStr();
  const [date, setDate] = useState(today);
  const [viewing, setViewing] = useState(null); // employee whose I-Card/detail is open
  const [search, setSearch] = useState('');
  const [remarks, setRemarks] = useState({});
  const [edits, setEdits] = useState({});
  const [addForm, setAddForm] = useState({ uid: '', date: today, checkInTime: '09:00', checkOutTime: '18:00', status: 'approved', overtimeHours: 0, adminRemark: '' });
  const [loc, setLoc] = useState(null);
  const [locError, setLocError] = useState('');
  const [locBusy, setLocBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const lastPingRef = useRef(0);
  const autoLocationFetchedRef = useRef(false);

  const myToday = state.attendance.find((a) => a.uid === me.id && a.date === today);
  const workshop = { lat: state.settings.workshopLat, lng: state.settings.workshopLng };
  const allowedRadius = Number(state.settings.allowedRadiusMeters) || 100;

  const companyLocationFixed = Number.isFinite(Number(workshop.lat)) && Number.isFinite(Number(workshop.lng))
    && Number(workshop.lat) !== 0 && Number(workshop.lng) !== 0;
  const distanceFromCompany = loc && companyLocationFixed ? haversineMeters(loc, workshop) : null;
  const locationVerified = distanceFromCompany !== null && distanceFromCompany <= allowedRadius;
  const locationOutside = distanceFromCompany !== null && distanceFromCompany > allowedRadius;

  const getLocation = () =>
    new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error('GPS is not available on this device. Please use a device with location services.'));
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy) }),
        (err) => {
          if (err.code === 1) return reject(new Error('Location permission was denied. Please allow location permission for this website, then tap Refresh Location.'));
          if (err.code === 3) return reject(new Error('Location request timed out. Please check that GPS is on, then tap Refresh Location.'));
          return reject(new Error('Your current location could not be fetched. Please turn on GPS, then tap Refresh Location.'));
        },
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
      );
    });

  const fetchLoc = async () => {
    setLocBusy(true); setLocError('');
    try { const l = await getLocation(); setLoc(l); return l; }
    catch (e) { setLoc(null); setLocError(e.message); return null; }
    finally { setLocBusy(false); }
  };

  // Fetch the employee's current location as soon as the attendance page opens,
  // so it can be checked against the fixed company location before check-in.
  useEffect(() => {
    if (myToday || autoLocationFetchedRef.current) return;
    autoLocationFetchedRef.current = true;
    fetchLoc();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myToday?.id]);

  // Live tracking: location pings from check-in to check-out
  const tracking = Boolean(myToday?.checkInAt && !myToday?.checkOutAt);
  useEffect(() => {
    if (!tracking || !navigator.geolocation) return undefined;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const nowMs = Date.now();
        if (nowMs - lastPingRef.current < 30000) return; // one ping every 30 seconds
        lastPingRef.current = nowMs;
        const point = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy), at: new Date().toISOString() };
        setStatePing(point);
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 15000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracking, myToday?.id]);

  const setStatePing = (point) => {
    patch((p) => ({
      attendance: p.attendance.map((a) =>
        a.id === myToday.id ? { ...a, lastLocation: point, pingCount: (a.pingCount || 0) + 1 } : a),
    }));
  };

  const checkIn = async (useDemoLoc = false) => {
    setBusy(true);
    try {
    // Fetch a fresh location at check-in time and verify it against the
    // fixed company location. Attendance is for the current day only.
    const location = useDemoLoc
      ? { ...workshop, accuracy: 10 }
      : await fetchLoc();
    if (!location) return;
    if (!companyLocationFixed && !useDemoLoc) {
      const message = 'The company location is not fixed yet. Please ask the admin to fix the company location in Settings.';
      setLocError(message);
      setToast(message);
      return;
    }
    const distance = haversineMeters(location, workshop);
    if (distance === null || distance > allowedRadius) {
      const message = distance === null
        ? 'Your location could not be verified. Please tap Refresh Location and try again.'
        : `You are ${distance} m away from the company. Attendance can be marked only within ${allowedRadius} m of the fixed company location.`;
      setLocError(message);
      setToast(message);
      return;
    }
    setLocError('');
    const now = new Date();
    const [sh, sm] = (me.shiftStart || '09:00').split(':').map(Number);
    const late = Math.max(0, now.getHours() * 60 + now.getMinutes() - (sh * 60 + sm));
    const record = {
      id: uid(), uid: me.id, date: today, checkInAt: now.toISOString(), checkOutAt: null,
      checkInLocation: location, checkOutLocation: null,
      lastLocation: { ...location, at: now.toISOString() },
      checkInDistanceMeters: distance, insideWorkshop: true,
      status: 'pending', approvedBy: '', approvedByName: '', approvedAt: null,
      adminRemark: '', updatedAt: now.toISOString(),
      lateMinutes: late, overtimeHours: 0, pingCount: 1,
    };
    patch({ attendance: [...state.attendance, record] });
    setToast('Location verified. Check-in successful! Attendance will be final after the admin approves it in the evening.');
    } finally { setBusy(false); }
  };

  const checkOut = async () => {
    const location = (await fetchLoc()) || myToday.lastLocation;
    const now = new Date();
    const hours = (now - new Date(myToday.checkInAt)) / 3600000;
    const overtime = Math.max(0, Math.round((hours - 9) * 2) / 2);
    const distance = location ? haversineMeters(location, workshop) : null;
    const outside = distance !== null && distance > allowedRadius;
    patch({
      attendance: state.attendance.map((a) =>
        a.id === myToday.id
          ? { ...a, checkOutAt: now.toISOString(), checkOutLocation: location, lastLocation: { ...location, at: now.toISOString() }, overtimeHours: overtime, checkOutDistanceMeters: distance, checkOutOutsideWorkshop: outside, updatedAt: now.toISOString() }
          : a),
    });
    setToast(outside
      ? `Check-out successful. You were ${distance} m away from the workshop, so check-out was recorded as outside. Live tracking is off.`
      : 'Check-out successful. Live tracking is off.');
  };

  const stampAdmin = (record, changes) => {
    const nowIso = new Date().toISOString();
    return {
      ...record, ...changes,
      approvedBy: me.id, approvedByName: me.name,
      approvedAt: nowIso, updatedAt: nowIso,
    };
  };

  const decide = (record, status) => {
    patch({
      attendance: state.attendance.map((a) =>
        a.id === record.id ? stampAdmin(a, { status, adminRemark: (edits[record.id]?.adminRemark ?? remarks[record.id] ?? a.adminRemark ?? '').trim() }) : a),
    });
    setToast(`${userName(record.uid)} attendance: ${STATUS_LABEL[status]}`);
  };

  const toLocalInput = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  const editFor = (a) => edits[a.id] || {
    status: a.status,
    checkInAt: toLocalInput(a.checkInAt),
    checkOutAt: toLocalInput(a.checkOutAt),
    overtimeHours: a.overtimeHours || 0,
    adminRemark: a.adminRemark || '',
  };
  const setEdit = (a, changes) => setEdits({ ...edits, [a.id]: { ...editFor(a), ...changes } });

  const saveAdminEdit = (record) => {
    const e = editFor(record);
    const checkInAt = e.checkInAt ? new Date(e.checkInAt).toISOString() : record.checkInAt;
    const checkOutAt = e.checkOutAt ? new Date(e.checkOutAt).toISOString() : null;
    patch({
      attendance: state.attendance.map((a) =>
        a.id === record.id ? stampAdmin(a, {
          status: e.status,
          date: (e.checkInAt || record.date).slice(0, 10),
          checkInAt, checkOutAt,
          overtimeHours: Math.max(0, Number(e.overtimeHours) || 0),
          adminRemark: (e.adminRemark || '').trim(),
        }) : a),
    });
    setToast(`${userName(record.uid)} attendance updated for ${fmtDate((e.checkInAt || record.date).slice(0, 10))}.`);
  };

  const addMissing = (ev) => {
    ev.preventDefault();
    const employeeId = addForm.uid || activeEmployees[0]?.id;
    if (!employeeId) { setToast('Please select an employee.'); return; }
    if (state.attendance.some((a) => a.uid === employeeId && a.date === addForm.date)) {
      setToast('An attendance record already exists for this employee on this date. Please update that record.');
      return;
    }
    const checkInAt = new Date(`${addForm.date}T${addForm.checkInTime || '09:00'}:00`).toISOString();
    const checkOutAt = addForm.checkOutTime
      ? new Date(`${addForm.date}T${addForm.checkOutTime}:00`).toISOString() : null;
    const record = stampAdmin({
      id: uid(), uid: employeeId, date: addForm.date,
      checkInAt, checkOutAt,
      checkInLocation: { ...workshop, accuracy: 0 },
      checkOutLocation: checkOutAt ? { ...workshop, accuracy: 0 } : null,
      lastLocation: { ...workshop, at: checkOutAt || checkInAt },
      checkInDistanceMeters: 0, insideWorkshop: true,
      status: addForm.status, lateMinutes: 0,
      overtimeHours: Math.max(0, Number(addForm.overtimeHours) || 0),
      pingCount: 0, adminRemark: (addForm.adminRemark || '').trim(),
    }, {});
    patch({ attendance: [...state.attendance, record] });
    setDate(addForm.date);
    setSearch('');
    setToast(`Attendance added for ${userName(employeeId)} on ${fmtDate(addForm.date)}.`);
  };

  const adminUpdateText = (a) => {
    if (!a) return '';
    if (a.status === 'pending') return 'Waiting for admin approval';
    const verb = a.status === 'approved' ? 'Approved' : a.status === 'halfday' ? 'Marked Half Day' : 'Marked Absent';
    const by = a.approvedByName || (a.approvedBy ? userName(a.approvedBy) : 'Admin');
    const when = a.approvedAt || a.updatedAt;
    return `Admin update: ${verb} by ${by}${when ? ` on ${fmtDateTime(when)}` : ''}`;
  };

  const activeEmployees = state.users.filter((u) => u.status === 'active' && u.role !== 'admin');
  const searchText = search.trim().toLowerCase();
  const trackedRecords = state.attendance
    .filter((a) => {
      const employee = state.users.find((u) => u.id === a.uid);
      if (searchText) {
        return [employee?.name, employee?.position, employee?.mobile, employee?.email, a.date, a.status]
          .some((v) => String(v || '').toLowerCase().includes(searchText));
      }
      return a.date === date;
    })
    .slice()
    .sort((a, b) => `${b.date} ${b.checkInAt || ''}`.localeCompare(`${a.date} ${a.checkInAt || ''}`));

  // The employee can track (view) their own attendance history. It is
  // read-only for employees: only the admin/manager can update records.
  const myRecords = state.attendance
    .filter((a) => a.uid === me.id)
    .slice()
    .sort((a, b) => `${b.date} ${b.checkInAt || ''}`.localeCompare(`${a.date} ${a.checkInAt || ''}`));

  return (
    <>
      <div className="panel highlight">
        <h2>My Attendance Today — {fmtDate(today)}</h2>
        {!myToday && (
          <>
            <p className="muted">Attendance can be marked for the current day only. Your current location is fetched and checked against the fixed company location. When you reach the company and your location is verified within {allowedRadius} m, the Mark Attendance button will be enabled. Your location is tracked from check-in to check-out and is visible to the admin. Present status becomes final only after the admin approves it in the evening.</p>
            {locBusy && <div className="location-status">Fetching your current location…</div>}
            {!locBusy && locationVerified && (
              <div className="location-status verified">
                <strong>You have reached the company. Location verified.</strong>
                <span>You are {distanceFromCompany} m from the fixed company location (allowed within {allowedRadius} m). You can mark your attendance now.</span>
              </div>
            )}
            {!locBusy && locationOutside && (
              <div className="location-status outside">
                <strong>You have not reached the company yet.</strong>
                <span>You are {distanceFromCompany} m away from the company. Attendance can be marked only within {allowedRadius} m of the fixed company location. Please reach the company, then tap Refresh Location.</span>
              </div>
            )}
            {!locBusy && !loc && !locError && (
              <div className="location-status">Your location has not been fetched yet. Please allow location permission, then tap Refresh Location.</div>
            )}
            {!companyLocationFixed && (
              <div className="alert">The company location is not fixed yet. Please ask the admin to fix the company location in Settings.</div>
            )}
            <div className="inline-form">
              <button className="btn" onClick={fetchLoc} disabled={locBusy || busy}>{locBusy ? 'Fetching location…' : 'Refresh Location'}</button>
              <button className="btn primary big" onClick={() => checkIn(false)} disabled={busy || locBusy || !locationVerified}>
                {busy ? 'Marking attendance…' : 'Mark Attendance (Check-in)'}
              </button>
              {DEMO_MODE && <button className="btn" onClick={() => checkIn(true)} disabled={busy}>Check in with demo location (for preview)</button>}
            </div>
            {!locationVerified && !locBusy && (
              <p className="muted">The Mark Attendance button will be enabled after your location is verified at the company.</p>
            )}
            {locError && <div className="alert">{locError}</div>}
          </>
        )}
        {myToday && (
          <div>
            <p>
              Check-in: <strong>{fmtTime(myToday.checkInAt)}</strong>
              {myToday.lateMinutes > 0 && <span className="warn-text"> · {myToday.lateMinutes} min late</span>}
              {' · '}Check-out: <strong>{fmtTime(myToday.checkOutAt)}</strong>
              {' · '}Status: <Badge value={myToday.status} />
            </p>
            {tracking && (
              <p className="live-text">● LIVE TRACKING ON — your location is being shared with the admin until check-out. Last ping: {fmtTime(myToday.lastLocation?.at)} · Pings: {myToday.pingCount || 0}</p>
            )}
            <p className={myToday.status === 'pending' ? 'muted' : 'ok-text'}>{adminUpdateText(myToday)}</p>
            {myToday.adminRemark && <p className="muted">Admin remark: {myToday.adminRemark}</p>}
            {myToday.checkOutOutsideWorkshop && <p className="warn-text">Check-out was recorded outside the workshop ({myToday.checkOutDistanceMeters} m away).</p>}
            {!myToday.checkOutAt && <button className="btn primary big" onClick={checkOut}>Check Out</button>}
          </div>
        )}
      </div>

      <div className="panel">
        <h2>My Attendance History</h2>
        <p className="muted">You can track your attendance here. This is view-only: employees cannot update attendance records. Only the admin can update attendance.</p>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Date</th><th>Check-in</th><th>Check-out</th><th>Status</th><th>Admin Update / Remark</th></tr></thead>
            <tbody>
              {myRecords.map((a) => (
                <tr key={a.id}>
                  <td>{fmtDate(a.date)}{a.date === today ? <><br /><small>Today</small></> : null}</td>
                  <td>{fmtTime(a.checkInAt)}
                    {a.lateMinutes > 0 && <><br /><small className="warn-text">{a.lateMinutes} min late</small></>}
                  </td>
                  <td>{fmtTime(a.checkOutAt)}
                    {a.overtimeHours > 0 && <><br /><small>Overtime {a.overtimeHours} hours</small></>}
                    {a.checkOutOutsideWorkshop && <><br /><small className="warn-text">Check-out outside the company ({a.checkOutDistanceMeters} m away)</small></>}
                  </td>
                  <td><Badge value={a.status} /></td>
                  <td>
                    <small>{adminUpdateText(a)}</small>
                    {a.adminRemark && <><br /><small>Admin remark: {a.adminRemark}</small></>}
                  </td>
                </tr>
              ))}
              {myRecords.length === 0 && (
                <tr><td colSpan="5" className="muted">No attendance records yet. Your attendance history will appear here after you mark attendance.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {canManage && (
        <div className="panel">
          <h2>Admin — Full Attendance Tracking</h2>
          <p className="muted">View and update attendance for all employees and all dates. Salary is calculated automatically from the updated approved records.</p>
          <div className="inline-form">
            <label className="date-pick">Date <input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
            <label>Search Employee
              <input type="search" placeholder="Name, position, mobile, date or status" value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            {search && <button className="btn" onClick={() => setSearch('')}>Clear Search</button>}
          </div>

          <h3>Add Missing Attendance</h3>
          <form className="inline-form" onSubmit={addMissing}>
            <label>Employee
              <select value={addForm.uid || activeEmployees[0]?.id || ''} onChange={(e) => setAddForm({ ...addForm, uid: e.target.value })}>
                {activeEmployees.map((u) => <option key={u.id} value={u.id}>{u.name} — {u.position}</option>)}
              </select>
            </label>
            <label>Date<input type="date" required value={addForm.date} onChange={(e) => setAddForm({ ...addForm, date: e.target.value })} /></label>
            <label>Check-in Time<input type="time" required value={addForm.checkInTime} onChange={(e) => setAddForm({ ...addForm, checkInTime: e.target.value })} /></label>
            <label>Check-out Time<input type="time" value={addForm.checkOutTime} onChange={(e) => setAddForm({ ...addForm, checkOutTime: e.target.value })} /></label>
            <label>Status
              <select value={addForm.status} onChange={(e) => setAddForm({ ...addForm, status: e.target.value })}>
                <option value="approved">Present (Approved)</option>
                <option value="halfday">Half Day</option>
                <option value="rejected">Absent</option>
                <option value="pending">Pending</option>
              </select>
            </label>
            <label>Overtime Hours<input type="number" min="0" step="0.5" value={addForm.overtimeHours} onChange={(e) => setAddForm({ ...addForm, overtimeHours: e.target.value })} /></label>
            <label>Admin Remark<input value={addForm.adminRemark} onChange={(e) => setAddForm({ ...addForm, adminRemark: e.target.value })} placeholder="Optional remark" /></label>
            <button className="btn primary" type="submit">Add Attendance</button>
          </form>

          <div className="table-wrap">
            <table>
              <thead><tr><th>Employee</th><th>Date</th><th>Check-in / Out</th><th>Live Location</th><th>Status / Admin Update</th><th>Update Attendance</th></tr></thead>
              <tbody>
                {!searchText && activeEmployees
                  .filter((u) => !trackedRecords.some((a) => a.uid === u.id))
                  .map((u) => (
                    <tr key={`missing-${u.id}`}>
                      <td><strong>{u.name}</strong><br /><small>{u.position}</small></td>
                      <td>{fmtDate(date)}</td>
                      <td colSpan="2" className="muted">Not checked in</td>
                      <td><Badge value="rejected" /></td>
                      <td><small className="muted">Use “Add Missing Attendance” above if needed.</small></td>
                    </tr>
                  ))}
                {trackedRecords.map((a) => {
                  const u = state.users.find((x) => x.id === a.uid) || { name: userName(a.uid), position: '' };
                  const dist = a.lastLocation ? haversineMeters(a.lastLocation, workshop) : null;
                  const inside = dist !== null && dist <= allowedRadius;
                  const e = editFor(a);
                  return (
                    <tr key={a.id}>
                      <td><strong>{u.name}</strong><br /><small>{u.position}</small></td>
                      <td>{fmtDate(a.date)}</td>
                      <td>{fmtTime(a.checkInAt)} → {fmtTime(a.checkOutAt)}
                        {a.lateMinutes > 0 && <><br /><small className="warn-text">{a.lateMinutes} min late</small></>}
                        {a.overtimeHours > 0 && <><br /><small>Overtime {a.overtimeHours} hours</small></>}
                        {a.checkOutOutsideWorkshop && <><br /><small className="warn-text">Check-out outside ({a.checkOutDistanceMeters} m)</small></>}
                      </td>
                      <td>
                        {a.lastLocation ? (
                          <>
                            <span className={inside ? 'ok-text' : 'warn-text'}>{inside ? 'At the workshop' : 'Outside the workshop'} ({dist} m)</span>
                            <br /><small>Last ping {fmtTime(a.lastLocation.at)} · {a.pingCount || 0} pings</small>
                            <br /><a href={`https://www.google.com/maps?q=${a.lastLocation.lat},${a.lastLocation.lng}`} target="_blank" rel="noreferrer">View on Map</a>
                          </>
                        ) : '—'}
                      </td>
                      <td>
                        <Badge value={a.status} />
                        <br /><small>{adminUpdateText(a)}</small>
                        {a.adminRemark && <><br /><small>Remark: {a.adminRemark}</small></>}
                      </td>
                      <td>
                        <div className="attendance-edit">
                          <label>Status
                            <select value={e.status} onChange={(ev) => setEdit(a, { status: ev.target.value })}>
                              <option value="approved">Present (Approved)</option>
                              <option value="halfday">Half Day</option>
                              <option value="rejected">Absent</option>
                              <option value="pending">Pending</option>
                            </select>
                          </label>
                          <label>Check-in<input type="datetime-local" value={e.checkInAt} onChange={(ev) => setEdit(a, { checkInAt: ev.target.value })} /></label>
                          <label>Check-out<input type="datetime-local" value={e.checkOutAt} onChange={(ev) => setEdit(a, { checkOutAt: ev.target.value })} /></label>
                          <label>Overtime Hours<input type="number" min="0" step="0.5" value={e.overtimeHours} onChange={(ev) => setEdit(a, { overtimeHours: ev.target.value })} /></label>
                          <label>Admin Remark<input value={e.adminRemark} onChange={(ev) => setEdit(a, { adminRemark: ev.target.value })} placeholder="Optional remark" /></label>
                          <div className="actions">
                            <button className="btn small primary" onClick={() => saveAdminEdit(a)}>Save Update</button>
                            <button className="btn small" onClick={() => decide(a, 'approved')}>Yes / Present</button>
                            <button className="btn small" onClick={() => decide(a, 'halfday')}>Half Day</button>
                            <button className="btn small danger" onClick={() => decide(a, 'rejected')}>Absent</button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {trackedRecords.length === 0 && searchText && (
                  <tr><td colSpan="6" className="muted">No attendance records match this search.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

/* ---------------- Leave ---------------- */
function Leave({ state, patch, me, canManage, userName, setToast }) {
  const [form, setForm] = useState({ fromDate: todayStr(), toDate: todayStr(), type: 'Casual', reason: '' });
  const list = (canManage ? state.leaves : state.leaves.filter((l) => l.uid === me.id))
    .slice().sort((a, b) => b.fromDate.localeCompare(a.fromDate));

  const apply = (e) => {
    e.preventDefault();
    patch({ leaves: [...state.leaves, { id: uid(), uid: me.id, ...form, status: 'pending', decidedBy: '' }] });
    setForm({ ...form, reason: '' });
    setToast('Leave applied. The admin will review it.');
  };
  const decide = (leave, status) => {
    patch({ leaves: state.leaves.map((l) => (l.id === leave.id ? { ...l, status, decidedBy: me.id } : l)) });
    setToast(`Leave ${status === 'approved' ? 'approved' : 'rejected'}`);
  };

  return (
    <>
      <div className="panel">
        <h2>Apply for Leave</h2>
        <form className="inline-form" onSubmit={apply}>
          <label>From<input type="date" required value={form.fromDate} onChange={(e) => setForm({ ...form, fromDate: e.target.value })} /></label>
          <label>To<input type="date" required value={form.toDate} onChange={(e) => setForm({ ...form, toDate: e.target.value })} /></label>
          <label>Type
            <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              <option>Casual</option><option>Sick</option><option>Emergency</option><option>Other</option>
            </select>
          </label>
          <label className="grow">Reason<input required value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Reason for leave" /></label>
          <button className="btn primary" type="submit">Apply</button>
        </form>
      </div>
      <div className="panel">
        <h2>{canManage ? 'All Leave Applications' : 'My Leave'}</h2>
        <div className="table-wrap">
          <table>
            <thead><tr>{canManage && <th>Employee</th>}<th>Date</th><th>Type</th><th>Reason</th><th>Status</th>{canManage && <th>Decision</th>}</tr></thead>
            <tbody>
              {list.map((l) => (
                <tr key={l.id}>
                  {canManage && <td><strong>{userName(l.uid)}</strong></td>}
                  <td>{fmtDate(l.fromDate)} → {fmtDate(l.toDate)}</td>
                  <td>{l.type}</td><td>{l.reason}</td>
                  <td><Badge value={l.status} /></td>
                  {canManage && (
                    <td className="actions">
                      {l.status === 'pending' ? (
                        <>
                          <button className="btn small primary" onClick={() => decide(l, 'approved')}>Approve</button>
                          <button className="btn small danger" onClick={() => decide(l, 'rejected')}>Reject</button>
                        </>
                      ) : <small className="muted">{userName(l.decidedBy)}</small>}
                    </td>
                  )}
                </tr>
              ))}
              {list.length === 0 && <tr><td colSpan="6" className="muted">No leave applications yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

/* ---------------- Salary ---------------- */
function computeSalary(user, month, attendance, saved, settings = {}) {
  const records = attendance.filter((a) => a.uid === user.id && a.date.startsWith(month));
  const approved = records.filter((a) => a.status === 'approved');
  const half = records.filter((a) => a.status === 'halfday');
  const isSunday = (a) => new Date(`${a.date}T00:00:00`).getDay() === 0;
  const presentDays = approved.length;
  const halfDays = half.length;
  const sundayPresent = approved.filter(isSunday).length;
  const sundayHalf = half.filter(isSunday).length;
  // Sunday is counted as overtime days, not hourly overtime:
  // full Sunday = 1 overtime day, Sunday half day = 0.5 overtime day.
  const sundayDays = sundayPresent + sundayHalf * 0.5;
  const overtimeHours = [...approved, ...half]
    .filter((a) => !isSunday(a))
    .reduce((sum, a) => sum + Number(a.overtimeHours || 0), 0);
  const salaryDaysInMonth = Number(settings.salaryDaysInMonth) > 0 ? Number(settings.salaryDaysInMonth) : 30;
  const overtimeMultiplier = Number(settings.overtimeMultiplier) > 0 ? Number(settings.overtimeMultiplier) : 1.5;
  const monthlySalary = Number(user.monthlySalary || 0);
  const perDay = monthlySalary / salaryDaysInMonth; // One Day Salary
  const regularAmount = perDay * (presentDays + halfDays * 0.5);
  const sundayAmount = sundayDays * perDay; // Sunday Overtime Amount (extra)
  const earned = regularAmount + sundayAmount;
  const overtimeAmount = overtimeHours * (perDay / 8) * overtimeMultiplier;
  const advance = Number(saved?.advance || 0);
  const deduction = Number(saved?.deduction || 0);
  const netPayable = Math.round(earned + overtimeAmount - advance - deduction);
  return {
    monthlySalary, presentDays, halfDays, sundayDays, sundayPresent, sundayHalf,
    overtimeHours, perDay, regularAmount, sundayAmount, earned, overtimeAmount,
    advance, deduction, netPayable, salaryDaysInMonth, overtimeMultiplier,
  };
}

function Salary({ state, patch, me, isAdmin, canManage, setToast }) {
  const [month, setMonth] = useState(monthStr());
  const [edits, setEdits] = useState({});
  const [payslip, setPayslip] = useState(null);
  const employees = canManage
    ? state.users.filter((u) => u.status === 'active' && u.role !== 'admin')
    : [me];

  const savedFor = (userId) => state.salaries.find((s) => s.uid === userId && s.month === month);
  const editFor = (user) => edits[user.id] || {
    advance: savedFor(user.id)?.advance ?? 0,
    deduction: savedFor(user.id)?.deduction ?? 0,
  };

  const saveSalary = (user, markPaid = false) => {
    const e = editFor(user);
    const calc = computeSalary(user, month, state.attendance, e, state.settings);
    const existing = savedFor(user.id);
    const record = {
      id: existing?.id || uid(), uid: user.id, month, baseSalary: user.monthlySalary,
      presentDays: calc.presentDays, halfDays: calc.halfDays,
      sundayDays: calc.sundayDays, sundayAmount: Math.round(calc.sundayAmount),
      perDay: Math.round(calc.perDay), earned: Math.round(calc.earned),
      overtimeHours: calc.overtimeHours,
      overtimeAmount: Math.round(calc.overtimeAmount), advance: Number(e.advance), deduction: Number(e.deduction),
      netPayable: calc.netPayable,
      paidAmount: markPaid ? calc.netPayable : existing?.paidAmount || 0,
      status: markPaid ? 'paid' : existing?.status || 'unpaid',
      paidAt: markPaid ? new Date().toISOString() : existing?.paidAt || null,
      mode: existing?.mode || 'UPI',
    };
    const salaries = existing
      ? state.salaries.map((s) => (s.id === existing.id ? record : s))
      : [...state.salaries, record];
    let payments = state.payments;
    if (markPaid && existing?.status !== 'paid') {
      payments = [...payments, {
        id: uid(), type: 'out', party: user.name, category: 'Salary', amount: calc.netPayable,
        mode: record.mode, date: todayStr(), note: `${month} salary`, copyPhotoUrl: '', jobId: '', createdBy: me.id,
      }];
    }
    patch({ salaries, payments });
    setToast(markPaid ? `${user.name} salary marked as paid, and a ledger entry was also added.` : 'Salary saved');
  };

  const totalNet = employees.reduce(
    (s, u) => s + computeSalary(u, month, state.attendance, editFor(u), state.settings).netPayable, 0,
  );

  return (
    <>
      <div className="panel">
        <div className="panel-head">
          <h2>{canManage ? 'All Salaries' : 'My Salary'}</h2>
          <label className="date-pick">Month <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></label>
        </div>
        <p className="muted">Salary is calculated only from admin-approved attendance. One Day Salary = Monthly Salary ÷ {Number(state.settings.salaryDaysInMonth) || 30}. An approved Sunday present day counts as one overtime day and earns One Day Salary extra; a Sunday half day earns 0.5 × One Day Salary extra. There is no hourly overtime on Sunday. Weekday overtime earns (One Day Salary ÷ 8) × {Number(state.settings.overtimeMultiplier) || 1.5} per hour. Net Payable = Regular Amount + Sunday Overtime Amount + Weekday Overtime Amount − Advance − Deduction.</p>
        {canManage && <p><strong>Total salary payable this month: {fmtMoney(totalNet)}</strong></p>}
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Employee</th><th>Monthly Salary</th><th>One Day Salary</th><th>Present Days</th><th>Half Days</th><th>Sunday Overtime Days</th><th>Overtime</th><th>Advance (₹)</th><th>Deduction (₹)</th><th>Net Payable</th><th>Status</th>{canManage && <th>Action</th>}</tr>
            </thead>
            <tbody>
              {employees.map((u) => {
                const e = editFor(u);
                const calc = computeSalary(u, month, state.attendance, e, state.settings);
                const saved = savedFor(u.id);
                return (
                  <tr key={u.id}>
                    <td><strong>{u.name}</strong><br /><small>{u.position}</small></td>
                    <td>{fmtMoney(u.monthlySalary)}</td>
                    <td>{fmtMoney(Math.round(calc.perDay))}</td>
                    <td>{calc.presentDays} days</td>
                    <td>{calc.halfDays}</td>
                    <td>{calc.sundayDays} days<br /><small>{fmtMoney(Math.round(calc.sundayAmount))}</small></td>
                    <td>{calc.overtimeHours} hours<br /><small>{fmtMoney(Math.round(calc.overtimeAmount))}</small></td>
                    <td>{isAdmin
                      ? <input className="num" type="number" value={e.advance} onChange={(ev) => setEdits({ ...edits, [u.id]: { ...e, advance: ev.target.value } })} />
                      : fmtMoney(e.advance)}</td>
                    <td>{isAdmin
                      ? <input className="num" type="number" value={e.deduction} onChange={(ev) => setEdits({ ...edits, [u.id]: { ...e, deduction: ev.target.value } })} />
                      : fmtMoney(e.deduction)}</td>
                    <td><strong>{fmtMoney(calc.netPayable)}</strong></td>
                    <td><Badge value={saved?.status || 'unpaid'} /></td>
                    {canManage && (
                      <td className="actions">
                        {isAdmin && <button className="btn small" onClick={() => saveSalary(u)}>Save</button>}
                        {isAdmin && saved?.status !== 'paid' && <button className="btn small primary" onClick={() => saveSalary(u, true)}>Mark as Paid</button>}
                        <button className="btn small" onClick={() => setPayslip({ user: u, calc, saved })}>Payslip</button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!canManage && (
          <button className="btn" onClick={() => setPayslip({ user: me, calc: computeSalary(me, month, state.attendance, editFor(me), state.settings), saved: savedFor(me.id) })}>
            View My Payslip
          </button>
        )}
      </div>

      {payslip && (
        <div className="modal-bg" onClick={() => setPayslip(null)}>
          <div className="modal payslip" onClick={(e) => e.stopPropagation()}>
            <h2>Shri Vinayak Engineering Solutions</h2>
            <p className="muted">Salary Payslip — {month} · IMT Manesar, Gurugram · {state.settings.phone}</p>
            <table className="payslip-table">
              <tbody>
                <tr><td>Employee</td><td><strong>{payslip.user.name}</strong> ({payslip.user.position})</td></tr>
                <tr><td>Monthly Salary</td><td>{fmtMoney(payslip.user.monthlySalary)}</td></tr>
                <tr><td>One Day Salary</td><td>{fmtMoney(Math.round(payslip.calc.perDay))}</td></tr>
                <tr><td>Present Days (Approved)</td><td>{payslip.calc.presentDays} days</td></tr>
                <tr><td>Half Days</td><td>{payslip.calc.halfDays}</td></tr>
                <tr><td>Sunday Overtime Days</td><td>{payslip.calc.sundayDays} days</td></tr>
                <tr><td>Sunday Overtime Amount</td><td>{fmtMoney(Math.round(payslip.calc.sundayAmount))}</td></tr>
                <tr><td>Overtime Hours</td><td>{payslip.calc.overtimeHours} hours</td></tr>
                <tr><td>Overtime Amount</td><td>{fmtMoney(Math.round(payslip.calc.overtimeAmount))}</td></tr>
                <tr><td>Advance Deducted</td><td>− {fmtMoney(payslip.calc.advance)}</td></tr>
                <tr><td>Deduction</td><td>− {fmtMoney(payslip.calc.deduction)}</td></tr>
                <tr className="total"><td>Net Payable</td><td>{fmtMoney(payslip.calc.netPayable)}</td></tr>
                <tr><td>Status</td><td>{payslip.saved?.status === 'paid' ? `Paid (${fmtDate(payslip.saved.paidAt?.slice(0, 10))})` : 'Pending'}</td></tr>
              </tbody>
            </table>
            <div className="actions">
              <button className="btn primary" onClick={() => window.print()}>Print / PDF</button>
              <button className="btn" onClick={() => setPayslip(null)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/* ---------------- Payments Ledger ---------------- */
function Payments({ state, patch, me, isAdmin, setToast }) {
  const [form, setForm] = useState({
    type: 'in', party: '', category: 'Customer Payment', amount: '', mode: 'UPI',
    date: todayStr(), note: '', copyPhotoUrl: '',
  });
  const [filter, setFilter] = useState('all');
  const list = state.payments
    .filter((p) => filter === 'all' || p.type === filter)
    .slice().sort((a, b) => b.date.localeCompare(a.date));
  const totalIn = state.payments.filter((p) => p.type === 'in').reduce((s, p) => s + Number(p.amount), 0);
  const totalOut = state.payments.filter((p) => p.type === 'out').reduce((s, p) => s + Number(p.amount), 0);

  const add = (e) => {
    e.preventDefault();
    patch({ payments: [...state.payments, { id: uid(), ...form, amount: Number(form.amount), jobId: '', createdBy: me.id }] });
    setForm({ ...form, party: '', amount: '', note: '', copyPhotoUrl: '' });
    setToast('Ledger entry added');
  };
  const remove = (p) => {
    patch({ payments: state.payments.filter((x) => x.id !== p.id) });
    setToast('Entry deleted');
  };

  return (
    <>
      <div className="cards">
        <div className="stat-card static"><small>Total Money Received</small><strong className="ok-text">{fmtMoney(totalIn)}</strong></div>
        <div className="stat-card static"><small>Total Money Paid</small><strong className="warn-text">{fmtMoney(totalOut)}</strong></div>
        <div className="stat-card static"><small>Balance</small><strong>{fmtMoney(totalIn - totalOut)}</strong></div>
      </div>
      <div className="panel">
        <h2>Add Payment Entry (with Copy Photo)</h2>
        <form className="inline-form" onSubmit={add}>
          <label>Type
            <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              <option value="in">Money Received (In)</option>
              <option value="out">Money Paid (Out)</option>
            </select>
          </label>
          <label>Party / Name<input required value={form.party} onChange={(e) => setForm({ ...form, party: e.target.value })} placeholder="Customer / vendor name" /></label>
          <label>Category
            <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              <option>Customer Payment</option><option>Material</option><option>Salary</option>
              <option>Expense</option><option>Machine Repair</option><option>Advance</option><option>Other</option>
            </select>
          </label>
          <label>Amount (₹)<input required type="number" min="1" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></label>
          <label>Mode
            <select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}>
              <option>Cash</option><option>UPI</option><option>Bank</option><option>Cheque</option>
            </select>
          </label>
          <label>Date<input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></label>
          <label className="grow">Note<input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Bill number / work details" /></label>
          <label>Payment Copy Photo
            <input type="file" accept="image/*" onChange={(e) => fileToDataUrl(e.target.files[0], (url) => setForm({ ...form, copyPhotoUrl: url }), 'payment-copies')} />
          </label>
          {form.copyPhotoUrl && <img className="thumb" src={form.copyPhotoUrl} alt="Payment copy" />}
          <button className="btn primary" type="submit">Save Entry</button>
        </form>
      </div>
      <div className="panel">
        <div className="panel-head">
          <h2>Ledger Register</h2>
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">All</option><option value="in">Received Only</option><option value="out">Paid Only</option>
          </select>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Date</th><th>Party</th><th>Category</th><th>Mode</th><th>Amount</th><th>Copy</th><th>Note</th><th></th></tr></thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id}>
                  <td>{fmtDate(p.date)}</td>
                  <td><strong>{p.party}</strong></td>
                  <td>{p.category}</td><td>{p.mode}</td>
                  <td className={p.type === 'in' ? 'ok-text' : 'warn-text'}>
                    <strong>{p.type === 'in' ? '+' : '−'} {fmtMoney(p.amount)}</strong>
                  </td>
                  <td>{p.copyPhotoUrl
                    ? <a href={p.copyPhotoUrl} target="_blank" rel="noreferrer"><img className="thumb small" src={p.copyPhotoUrl} alt="Copy" /></a>
                    : <small className="muted">No copy</small>}</td>
                  <td>{p.note}</td>
                  <td>{isAdmin && <button className="btn small danger" onClick={() => remove(p)}>Delete</button>}</td>
                </tr>
              ))}
              {list.length === 0 && <tr><td colSpan="8" className="muted">No entries yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

/* ---------------- Jobs ---------------- */
function Jobs({ state, patch, me, canManage, userName, setToast }) {
  const [form, setForm] = useState({
    customer: '', customerMobile: '', workType: 'Laser Welding', description: '',
    quantity: 1, rate: '', advancePaid: 0, deliveryDate: todayStr(), assignedTo: '',
  });
  const [statusFilter, setStatusFilter] = useState('all');
  const employees = state.users.filter((u) => u.status === 'active' && u.role !== 'admin');
  const list = (canManage ? state.jobs : state.jobs.filter((j) => j.assignedTo === me.id))
    .filter((j) => statusFilter === 'all' || j.status === statusFilter)
    .slice().sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate));

  const add = (e) => {
    e.preventDefault();
    const total = Number(form.quantity) * Number(form.rate);
    patch({
      jobs: [...state.jobs, {
        id: uid(), ...form, quantity: Number(form.quantity), rate: Number(form.rate),
        advancePaid: Number(form.advancePaid), totalAmount: total, status: 'Pending',
        createdAt: new Date().toISOString(),
      }],
    });
    setForm({ ...form, customer: '', customerMobile: '', description: '', rate: '', advancePaid: 0 });
    setToast('Job added');
  };
  const setStatus = (job, status) => {
    patch({ jobs: state.jobs.map((j) => (j.id === job.id ? { ...j, status } : j)) });
    setToast(`Job status: ${status}`);
  };
  const addAdvance = (job) => {
    const amount = Number(prompt(`How much payment was received from ${job.customer}? (₹)`, ''));
    if (!amount || amount <= 0) return;
    patch({
      jobs: state.jobs.map((j) => (j.id === job.id ? { ...j, advancePaid: Number(j.advancePaid) + amount } : j)),
      payments: [...state.payments, {
        id: uid(), type: 'in', party: job.customer, category: 'Customer Payment', amount,
        mode: 'Cash', date: todayStr(), note: `${job.workType} job payment`, copyPhotoUrl: '', jobId: job.id, createdBy: me.id,
      }],
    });
    setToast('Payment also added to the ledger');
  };

  return (
    <>
      {canManage && (
        <div className="panel">
          <h2>Add New Job Work</h2>
          <form className="inline-form" onSubmit={add}>
            <label>Customer<input required value={form.customer} onChange={(e) => setForm({ ...form, customer: e.target.value })} /></label>
            <label>Customer Mobile<input inputMode="tel" value={form.customerMobile} onChange={(e) => setForm({ ...form, customerMobile: e.target.value })} /></label>
            <label>Work Type
              <select value={form.workType} onChange={(e) => setForm({ ...form, workType: e.target.value })}>
                {WORK_TYPES.map((w) => <option key={w}>{w}</option>)}
              </select>
            </label>
            <label className="grow">Work Details<input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="For example: die repair, 200 pcs bracket" /></label>
            <label>Quantity<input type="number" min="1" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} /></label>
            <label>Rate (₹)<input required type="number" min="0" value={form.rate} onChange={(e) => setForm({ ...form, rate: e.target.value })} /></label>
            <label>Advance Received (₹)<input type="number" min="0" value={form.advancePaid} onChange={(e) => setForm({ ...form, advancePaid: e.target.value })} /></label>
            <label>Delivery Date<input type="date" value={form.deliveryDate} onChange={(e) => setForm({ ...form, deliveryDate: e.target.value })} /></label>
            <label>Assign to Employee
              <select value={form.assignedTo} onChange={(e) => setForm({ ...form, assignedTo: e.target.value })}>
                <option value="">— Select —</option>
                {employees.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.position})</option>)}
              </select>
            </label>
            <button className="btn primary" type="submit">Add Job</button>
          </form>
        </div>
      )}
      <div className="panel">
        <div className="panel-head">
          <h2>{canManage ? 'All Jobs' : 'My Jobs'}</h2>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="all">All Statuses</option><option>Pending</option><option>Running</option><option>Ready</option><option>Delivered</option>
          </select>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Customer</th><th>Work</th><th>Qty × Rate</th><th>Total</th><th>Received</th><th>Balance Due</th><th>Delivery</th><th>Employee</th><th>Status</th>{canManage && <th>Action</th>}</tr></thead>
            <tbody>
              {list.map((j) => (
                <tr key={j.id}>
                  <td><strong>{j.customer}</strong><br /><small>{j.customerMobile}</small></td>
                  <td>{j.workType}<br /><small>{j.description}</small></td>
                  <td>{j.quantity} × {fmtMoney(j.rate)}</td>
                  <td>{fmtMoney(j.totalAmount)}</td>
                  <td className="ok-text">{fmtMoney(j.advancePaid)}</td>
                  <td className={j.totalAmount - j.advancePaid > 0 ? 'warn-text' : 'ok-text'}>
                    <strong>{fmtMoney(j.totalAmount - j.advancePaid)}</strong>
                  </td>
                  <td>{fmtDate(j.deliveryDate)}</td>
                  <td>{userName(j.assignedTo)}</td>
                  <td><Badge value={j.status} /></td>
                  {canManage && (
                    <td className="actions">
                      <select value={j.status} onChange={(e) => setStatus(j, e.target.value)}>
                        <option>Pending</option><option>Running</option><option>Ready</option><option>Delivered</option>
                      </select>
                      <button className="btn small" onClick={() => addAdvance(j)}>Payment Received</button>
                    </td>
                  )}
                </tr>
              ))}
              {list.length === 0 && <tr><td colSpan="10" className="muted">No jobs yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

/* ---------------- Notices ---------------- */
function Notices({ state, patch, me, isAdmin, userName, setToast }) {
  const [form, setForm] = useState({ title: '', message: '' });
  const add = (e) => {
    e.preventDefault();
    patch({ notices: [{ id: uid(), ...form, createdBy: me.id, createdAt: new Date().toISOString() }, ...state.notices] });
    setForm({ title: '', message: '' });
    setToast('Notice sent to all employees');
  };
  return (
    <>
      {isAdmin && (
        <div className="panel">
          <h2>Send New Notice</h2>
          <form className="inline-form" onSubmit={add}>
            <label>Title<input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
            <label className="grow">Message<input required value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} /></label>
            <button className="btn primary" type="submit">Send Notice</button>
          </form>
        </div>
      )}
      <div className="panel">
        <h2>All Notices</h2>
        {state.notices.map((n) => (
          <div key={n.id} className="row-item">
            <div>
              <strong>{n.title}</strong>
              <p>{n.message}</p>
              <small className="muted">{userName(n.createdBy)} · {fmtDate(n.createdAt.slice(0, 10))}</small>
            </div>
            {isAdmin && (
              <button className="btn small danger" onClick={() => patch({ notices: state.notices.filter((x) => x.id !== n.id) })}>
                Delete
              </button>
            )}
          </div>
        ))}
        {state.notices.length === 0 && <p className="muted">No notices yet.</p>}
      </div>
    </>
  );
}

/* ---------------- My Profile + Change Password ---------------- */
function Profile({ me, setToast }) {
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (form.newPassword.length < 6) return setError('New password must be at least 6 characters.');
    if (form.newPassword !== form.confirmPassword) return setError('New password and confirm password do not match.');
    if (form.newPassword === form.currentPassword) return setError('New password must be different from the current password.');
    setBusy(true);
    try {
      await changePassword(form.currentPassword, form.newPassword);
      setForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setToast('Password changed successfully. Other devices have been disconnected.');
    } catch (err) {
      setError(err.network ? 'The server is waking up, please wait and try again…' : err.message);
    } finally {
      setBusy(false);
    }
    return undefined;
  };

  return (
    <>
      <div className="panel">
        <h2>My I-Card</h2>
        <EmployeeIdCard user={me} />
        <p className="muted">You can log in with your Employee ID ({employeeCodeOf(me)}) and your password.</p>
      </div>
      <div className="panel">
        <h2>My Profile</h2>
        <div className="person-cell">
          <Avatar user={me} />
          <div>
            <strong>{me.name}</strong>
            <p className="muted">{roleLine(me)} · <Badge value={me.status} /></p>
            <p className="muted">Employee ID: {employeeCodeOf(me)} · {me.email} · {me.mobile || 'No mobile number'}</p>
            <p className="muted">Shift: {me.shiftStart || '09:00'} – {me.shiftEnd || '18:00'}{me.joiningDate ? ` · Joined: ${fmtDate(me.joiningDate)}` : ''}</p>
          </div>
        </div>
      </div>
      <div className="panel">
        <h2>Change Password</h2>
        {DEMO_MODE ? (
          <p className="muted">Password change is available in the live software. This is demo mode.</p>
        ) : (
          <form onSubmit={submit} className="grid2">
            <label className="span2">Current Password
              <input type="password" autoComplete="current-password" value={form.currentPassword}
                onChange={(e) => setForm({ ...form, currentPassword: e.target.value })} required />
            </label>
            <label>New Password
              <input type="password" autoComplete="new-password" value={form.newPassword}
                onChange={(e) => setForm({ ...form, newPassword: e.target.value })} required />
            </label>
            <label>Confirm New Password
              <input type="password" autoComplete="new-password" value={form.confirmPassword}
                onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })} required />
            </label>
            {error && <div className="alert span2">{error}</div>}
            <p className="muted span2">After changing, you will stay logged in on this device. All other devices will be disconnected.</p>
            <div className="span2 actions">
              <button className="btn primary" type="submit" disabled={busy}>
                {busy ? 'Changing…' : 'Change Password'}
              </button>
            </div>
          </form>
        )}
      </div>
    </>
  );
}

/* ---------------- Settings ---------------- */
function Settings({ state, patch, setState, setToast }) {
  const [form, setForm] = useState({ ...DEFAULT_SETTINGS, ...state.settings });
  const [locMsg, setLocMsg] = useState('');

  const useMyLocation = () => {
    if (!navigator.geolocation) return setLocMsg('GPS is not available');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm({ ...form, workshopLat: Number(pos.coords.latitude.toFixed(6)), workshopLng: Number(pos.coords.longitude.toFixed(6)) });
        setLocMsg('Workshop location is fixed from your current location. Now click Save.');
      },
      () => setLocMsg('Location permission was not granted.'),
      { enableHighAccuracy: true, timeout: 12000 },
    );
  };

  const save = (e) => {
    e.preventDefault();
    const { sundayMultiplier, ...formWithoutSundayMultiplier } = form;
    patch({ settings: {
      ...formWithoutSundayMultiplier,
      workshopLat: Number(form.workshopLat),
      workshopLng: Number(form.workshopLng),
      allowedRadiusMeters: Number(form.allowedRadiusMeters) || 100,
      overtimeMultiplier: Number(form.overtimeMultiplier) || 1.5,
      salaryDaysInMonth: Number(form.salaryDaysInMonth) || 30,
    } });
    setToast('Settings saved');
  };

  return (
    <div className="panel">
      <h2>Company Settings</h2>
      <form onSubmit={save} className="grid2">
        <label>Company Name<input value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} /></label>
        <label>Phone<input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
        <label className="span2">Address<input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></label>
        <label>Workshop Latitude<input type="number" step="any" value={form.workshopLat} onChange={(e) => setForm({ ...form, workshopLat: e.target.value })} /></label>
        <label>Workshop Longitude<input type="number" step="any" value={form.workshopLng} onChange={(e) => setForm({ ...form, workshopLng: e.target.value })} /></label>
        <label>Allowed Radius (meters)
          <input type="number" min="1" value={form.allowedRadiusMeters} onChange={(e) => setForm({ ...form, allowedRadiusMeters: e.target.value })} />
          <small>Employees can mark attendance only within this radius.</small>
        </label>
        <label>Default Shift<input value={`${form.shiftStart} – ${form.shiftEnd}`} disabled /></label>
        <label>Overtime Multiplier<input type="number" min="0" step="0.1" value={form.overtimeMultiplier} onChange={(e) => setForm({ ...form, overtimeMultiplier: e.target.value })} /></label>
        <label>Salary Days in Month<input type="number" min="1" step="1" value={form.salaryDaysInMonth} onChange={(e) => setForm({ ...form, salaryDaysInMonth: e.target.value })} /></label>
        <div className="span2 actions">
          <button type="button" className="btn primary big" onClick={useMyLocation}>Fix Workshop Location (use my current location)</button>
          <button className="btn primary" type="submit">Save</button>
        </div>
        {locMsg && <p className="muted span2">{locMsg}</p>}
      </form>
      {DEMO_MODE && (<>
      <hr />
      <h3>Demo Data</h3>
      <p className="muted">Click this to reset the sample data and see a fresh demo. Real data is stored in the MongoDB database.</p>
      <button
        className="btn danger"
        onClick={() => { if (confirm('Reset the demo data?')) { setState(resetDemoData()); setToast('Demo data has been reset'); } }}
      >
        Reset Demo Data
      </button>
      </>)}
    </div>
  );
}

/* Runs on the /employee route inside the company website.
   The .sv-emp wrapper keeps employee.css scoped away from the site. */
export default function EmployeeApp() {
  return (
    <div className="sv-emp">
      <EmployeeInner />
    </div>
  );
}
