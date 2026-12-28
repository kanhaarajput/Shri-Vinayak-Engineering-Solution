// Data store abstraction.
// DEMO mode (only with VITE_EMPLOYEE_DEMO=1) = localStorage seed sample data.
// REAL mode (default) = company MongoDB backend API (Render) — see api.js.
// The state shape is the same in both modes:
// users, attendance, leaves, salaries, payments, jobs, notices, settings, sessionUid
// In real mode, App.jsx loads/polls data from GET /employee/state and every
// patch() diff is sent by syncToApi() to POST /employee/sync.
// The backend enforces permission rules (an employee cannot change their own
// role/status/salary/position or attendance status; only admin/manager approve).
// Profile photo/payment copy: Cloudinary upload is tried first; otherwise a
// compressed base64 data URL (max ~300KB) is saved in the document field.
import { hasToken, syncState, uploadPhoto } from './api.js';

export const DEMO_MODE = import.meta.env.VITE_EMPLOYEE_DEMO === '1';
const KEY = 'shri_vinayak_software_v1';

export const POSITIONS = [
  'Owner/Admin', 'Manager', 'Supervisor', 'VMC Operator', 'Wire Cut EDM Operator',
  'Laser Welding Operator', 'EDM Drilling Operator', 'CAD Designer',
  'Quality Inspector', 'Accountant', 'Helper', 'Delivery Boy',
];

export const WORK_TYPES = [
  'Laser Welding', 'Laser Engraving', 'VMC Machining', 'Wire Cut EDM',
  'EDM Drilling', 'Die / Mould', 'Jig / Fixture', 'Argon Welding', 'Other',
];

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
export const todayStr = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const monthStr = (d = new Date()) => todayStr(d).slice(0, 7);
export const fmtMoney = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
export const fmtTime = (iso) =>
  iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '—';
export const fmtDate = (s) =>
  s ? new Date(s + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
export const fmtDateTime = (iso) =>
  iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

export function haversineMeters(a, b) {
  if (!a || !b) return null;
  const R = 6371000;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

// Approximate workshop location (IMT Manesar, Kankrola) — the admin sets the exact location in Settings.
const WORKSHOP = { lat: 28.3572, lng: 76.9384 };

function isoOn(dateStr, hhmm) {
  return new Date(`${dateStr}T${hhmm}:00`).toISOString();
}

function seed() {
  const today = todayStr();
  const now = new Date();
  const users = [
    { id: 'u_admin', name: 'Lalit Kumar Sengar (Admin)', mobile: '8860284072', email: 'admin@shrivinayak.local', password: 'admin123', role: 'admin', position: 'Owner/Admin', status: 'active', monthlySalary: 0, shiftStart: '09:00', shiftEnd: '18:00', address: 'Kankrola, IMT Manesar', bankUpi: '', aadhaarLast4: '', emergencyContact: '', joiningDate: '2024-01-01', photoUrl: '', createdAt: now.toISOString() },
    { id: 'u_suresh', name: 'Suresh Yadav (Sample)', mobile: '9812000001', email: 'suresh@shrivinayak.local', password: 'emp123', role: 'employee', position: 'VMC Operator', status: 'active', monthlySalary: 28000, shiftStart: '09:00', shiftEnd: '18:00', address: 'Manesar', bankUpi: 'suresh@upi', aadhaarLast4: '1234', emergencyContact: '9812000011', joiningDate: '2025-06-01', photoUrl: '', createdAt: now.toISOString() },
    { id: 'u_amit', name: 'Amit Kumar (Sample)', mobile: '9812000002', email: 'amit@shrivinayak.local', password: 'emp123', role: 'employee', position: 'Laser Welding Operator', status: 'active', monthlySalary: 25000, shiftStart: '09:00', shiftEnd: '18:00', address: 'Kankrola', bankUpi: 'amit@upi', aadhaarLast4: '5678', emergencyContact: '9812000012', joiningDate: '2025-08-15', photoUrl: '', createdAt: now.toISOString() },
    { id: 'u_rahul', name: 'Rahul Singh (Sample)', mobile: '9812000003', email: 'rahul@shrivinayak.local', password: 'emp123', role: 'employee', position: 'Wire Cut EDM Operator', status: 'active', monthlySalary: 26000, shiftStart: '09:00', shiftEnd: '18:00', address: 'Bawal', bankUpi: 'rahul@upi', aadhaarLast4: '9012', emergencyContact: '9812000013', joiningDate: '2025-03-10', photoUrl: '', createdAt: now.toISOString() },
    { id: 'u_priya', name: 'Priya Sharma (Sample)', mobile: '9812000004', email: 'priya@shrivinayak.local', password: 'emp123', role: 'manager', position: 'Accountant', status: 'active', monthlySalary: 22000, shiftStart: '09:30', shiftEnd: '18:00', address: 'Gurugram', bankUpi: 'priya@upi', aadhaarLast4: '3456', emergencyContact: '9812000014', joiningDate: '2025-01-20', photoUrl: '', createdAt: now.toISOString() },
    { id: 'u_deepak', name: 'Deepak Kumar (Sample)', mobile: '9812000005', email: 'deepak@shrivinayak.local', password: 'emp123', role: 'employee', position: '', status: 'pending', monthlySalary: 0, shiftStart: '09:00', shiftEnd: '18:00', address: 'Dharuhera', bankUpi: 'deepak@upi', aadhaarLast4: '7890', emergencyContact: '9812000015', joiningDate: today, photoUrl: '', createdAt: now.toISOString() },
  ];

  // APPROVED attendance for earlier working days this month (for the salary demo)
  const attendance = [];
  const activeIds = ['u_suresh', 'u_amit', 'u_rahul', 'u_priya'];
  for (let d = 1; d < now.getDate(); d++) {
    const date = new Date(now.getFullYear(), now.getMonth(), d);
    if (date.getDay() === 0) continue; // Sunday off
    const ds = todayStr(date);
    activeIds.forEach((id, i) => {
      if (id === 'u_amit' && d === 10) return; // one absent sample
      attendance.push({
        id: `att_${ds}_${id}`, uid: id, date: ds,
        checkInAt: isoOn(ds, i === 1 ? '09:12' : '08:58'), checkOutAt: isoOn(ds, '18:05'),
        checkInLocation: { ...WORKSHOP, accuracy: 12 }, checkOutLocation: { ...WORKSHOP, accuracy: 15 },
        lastLocation: { ...WORKSHOP, at: isoOn(ds, '18:05') },
        status: id === 'u_rahul' && d === 15 ? 'halfday' : 'approved',
        approvedBy: 'u_admin', approvedByName: 'Lalit Kumar Sengar (Admin)', approvedAt: isoOn(ds, '18:30'), adminRemark: '', updatedAt: isoOn(ds, '18:30'),
        lateMinutes: i === 1 ? 12 : 0, overtimeHours: d % 7 === 0 ? 1 : 0, pingCount: 18,
      });
    });
  }
  // Today's attendance — PENDING (final after the admin approves it in the evening)
  attendance.push(
    { id: 'att_today_suresh', uid: 'u_suresh', date: today, checkInAt: isoOn(today, '08:57'), checkOutAt: null, checkInLocation: { ...WORKSHOP, accuracy: 10 }, checkOutLocation: null, lastLocation: { lat: WORKSHOP.lat + 0.0004, lng: WORKSHOP.lng + 0.0003, at: new Date().toISOString() }, status: 'pending', approvedBy: '', approvedByName: '', approvedAt: null, adminRemark: '', updatedAt: now.toISOString(), lateMinutes: 0, overtimeHours: 0, pingCount: 6 },
    { id: 'att_today_amit', uid: 'u_amit', date: today, checkInAt: isoOn(today, '09:20'), checkOutAt: null, checkInLocation: { lat: WORKSHOP.lat + 0.004, lng: WORKSHOP.lng - 0.003, accuracy: 25 }, checkOutLocation: null, lastLocation: { lat: WORKSHOP.lat + 0.0002, lng: WORKSHOP.lng, at: new Date().toISOString() }, status: 'pending', approvedBy: '', approvedByName: '', approvedAt: null, adminRemark: '', updatedAt: now.toISOString(), lateMinutes: 20, overtimeHours: 0, pingCount: 4 },
  );

  const inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return todayStr(d); };

  return {
    users,
    attendance,
    leaves: [
      { id: 'lv1', uid: 'u_rahul', fromDate: inDays(3), toDate: inDays(4), type: 'Casual', reason: 'Work at home (Sample)', status: 'pending', decidedBy: '' },
      { id: 'lv2', uid: 'u_suresh', fromDate: inDays(-6), toDate: inDays(-6), type: 'Sick', reason: 'Fever (Sample)', status: 'approved', decidedBy: 'u_admin' },
    ],
    salaries: [],
    payments: [
      { id: 'pay1', type: 'in', party: 'ABC Auto Parts (Sample)', category: 'Customer Payment', amount: 45000, mode: 'Bank', date: inDays(-2), note: 'VMC job payment', copyPhotoUrl: '', jobId: 'job1', createdBy: 'u_admin' },
      { id: 'pay2', type: 'out', party: 'Steel Supplier (Sample)', category: 'Material', amount: 18000, mode: 'UPI', date: inDays(-1), note: 'MS plate purchased', copyPhotoUrl: '', jobId: '', createdBy: 'u_admin' },
      { id: 'pay3', type: 'in', party: 'XYZ Industries (Sample)', category: 'Customer Payment', amount: 12000, mode: 'Cash', date: today, note: 'Laser welding advance', copyPhotoUrl: '', jobId: 'job2', createdBy: 'u_admin' },
      { id: 'pay4', type: 'out', party: 'Electricity Bill (Sample)', category: 'Expense', amount: 9500, mode: 'UPI', date: inDays(-3), note: 'Workshop electricity', copyPhotoUrl: '', jobId: '', createdBy: 'u_admin' },
    ],
    jobs: [
      { id: 'job1', customer: 'ABC Auto Parts (Sample)', customerMobile: '9812000101', workType: 'VMC Machining', description: 'Bracket machining 200 pcs', quantity: 200, rate: 350, totalAmount: 70000, advancePaid: 45000, deliveryDate: inDays(2), status: 'Running', assignedTo: 'u_suresh', createdAt: now.toISOString() },
      { id: 'job2', customer: 'XYZ Industries (Sample)', customerMobile: '9812000102', workType: 'Laser Welding', description: 'Die repair welding', quantity: 1, rate: 25000, totalAmount: 25000, advancePaid: 12000, deliveryDate: inDays(1), status: 'Running', assignedTo: 'u_amit', createdAt: now.toISOString() },
      { id: 'job3', customer: 'PQR Tools (Sample)', customerMobile: '9812000103', workType: 'Wire Cut EDM', description: 'Punch cutting', quantity: 50, rate: 400, totalAmount: 20000, advancePaid: 0, deliveryDate: inDays(5), status: 'Pending', assignedTo: 'u_rahul', createdAt: now.toISOString() },
      { id: 'job4', customer: 'ABC Auto Parts (Sample)', customerMobile: '9812000101', workType: 'EDM Drilling', description: 'Hole drilling job', quantity: 100, rate: 150, totalAmount: 15000, advancePaid: 15000, deliveryDate: inDays(-1), status: 'Ready', assignedTo: 'u_rahul', createdAt: now.toISOString() },
    ],
    notices: [
      { id: 'nt1', title: 'Meeting tomorrow at 9 AM', message: 'All employees must be present at the workshop tomorrow at 9 AM. (Sample notice)', createdBy: 'u_admin', createdAt: now.toISOString() },
      { id: 'nt2', title: 'Safety rule', message: 'Always wear gloves and safety glasses while operating machines. (Sample notice)', createdBy: 'u_admin', createdAt: now.toISOString() },
    ],
    settings: {
      companyName: 'Shri Vinayak Engineering Solutions',
      address: 'Khewat No. 147, Mustil No. 4, Killa No. 10 Road, Kankrola Village, IMT Manesar, Gurugram, Haryana 122505',
      phone: '8860284072',
      workshopLat: WORKSHOP.lat, workshopLng: WORKSHOP.lng, allowedRadiusMeters: 100, overtimeMultiplier: 1.5, salaryDaysInMonth: 30,
      shiftStart: '09:00', shiftEnd: '18:00',
    },
    sessionUid: null,
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  const s = seed();
  saveState(s);
  return s;
}

export function saveState(state) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* ignore if the photo is too large */ }
}

export function resetDemoData() {
  localStorage.removeItem(KEY);
  return loadState();
}

/* ---------------- Real (MongoDB API) mode helpers ---------------- */

export const DEFAULT_SETTINGS = {
  companyName: 'Shri Vinayak Engineering Solutions',
  address: 'Khewat No. 147, Mustil No. 4, Killa No. 10 Road, Kankrola Village, IMT Manesar, Gurugram, Haryana 122505',
  phone: '8860284072',
  workshopLat: WORKSHOP.lat, workshopLng: WORKSHOP.lng, allowedRadiusMeters: 100, overtimeMultiplier: 1.5, salaryDaysInMonth: 30,
  shiftStart: '09:00', shiftEnd: '18:00',
};

export function emptyState() {
  return {
    users: [], attendance: [], leaves: [], salaries: [], payments: [],
    jobs: [], notices: [], settings: { ...DEFAULT_SETTINGS }, sessionUid: null,
  };
}

// Convert undefined to null; a password must never go to the API. Keep id so the backend upsert can match.
function sanitize(value) {
  if (value === undefined) return null;
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === 'password') continue;
      out[k] = sanitize(v);
    }
    return out;
  }
  return value;
}

const COLLECTIONS = ['users', 'attendance', 'leaves', 'salaries', 'payments', 'jobs', 'notices'];

// Send the backend the diff between the state before and after patch():
// new/changed docs = upserts, removed docs = deletes, changed settings = settings.
// Live location syncs in the attendance doc's lastLocation field
// (there is no separate locationPings history anymore).
export async function syncToApi(prev, next, meId) {
  const upserts = {};
  const deletes = {};
  for (const col of COLLECTIONS) {
    const before = new Map((prev[col] || []).map((d) => [d.id, d]));
    const after = new Map((next[col] || []).map((d) => [d.id, d]));
    const changed = [];
    for (const [id, docData] of after) {
      const old = before.get(id);
      if (!old || JSON.stringify(old) !== JSON.stringify(docData)) {
        changed.push(sanitize(docData));
      }
    }
    if (changed.length) upserts[col] = changed;
    const removed = [...before.keys()].filter((id) => !after.has(id));
    if (removed.length) deletes[col] = removed;
  }
  const settings =
    JSON.stringify(prev.settings) !== JSON.stringify(next.settings)
      ? sanitize(next.settings)
      : null;
  if (!Object.keys(upserts).length && !Object.keys(deletes).length && !settings) {
    return { ok: true, rejected: [] };
  }
  return syncState({ upserts, deletes, settings });
}

// Upload the compressed data URL to Cloudinary and return its URL.
// With no token (registration photo), in demo mode, on 501 (Cloudinary not
// configured), or on any failure, return the data URL — a photo never blocks.
export async function uploadPhotoOrDataUrl(dataUrl, folder = 'employee') {
  if (!dataUrl || !dataUrl.startsWith('data:') || DEMO_MODE || !hasToken()) return dataUrl;
  try {
    const url = await uploadPhoto(dataUrl, folder);
    return url || dataUrl;
  } catch {
    return dataUrl;
  }
}

/* ---------------- Image compression (base64, max ~300KB) ---------------- */

const MAX_IMAGE_BYTES = 300 * 1024;
const dataUrlBytes = (url) => Math.ceil(((url.split(',')[1] || '').length * 3) / 4);

// Compress the photo on a canvas to max 800px, JPEG 0.7, and return a data URL.
// If it is still too large, lower the quality/dimensions and try again.
export function compressImageFile(file) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error('No photo was selected'));
    if (!file.type.startsWith('image/')) return reject(new Error('Please upload only a photo (image)'));
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      let maxDim = 800;
      let quality = 0.7;
      for (let attempt = 0; attempt < 6; attempt++) {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        const url = canvas.toDataURL('image/jpeg', quality);
        if (dataUrlBytes(url) <= MAX_IMAGE_BYTES) return resolve(url);
        if (quality > 0.45) quality -= 0.12;
        else maxDim = Math.round(maxDim * 0.75);
      }
      reject(new Error('The photo is too large. Please try a smaller photo'));
    };
    img.onerror = () => { URL.revokeObjectURL(objectUrl); reject(new Error('Could not read the photo')); };
    img.src = objectUrl;
  });
}
