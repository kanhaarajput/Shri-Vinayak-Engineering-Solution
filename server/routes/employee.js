// Employee software API on MongoDB (mounted at /api/employee).
// All data lives in NEW employee_* collections; existing website data untouched.
// Photos go to Cloudinary via env vars only (see /upload-photo).
const express = require('express');
const crypto = require('crypto');
const router = express.Router();

const {
  EmployeeUser,
  EmployeeSettings,
  EmployeeLocationPing,
  COLLECTIONS,
} = require('../models/EmployeeModels');
const { hashPassword, verifyPassword, signToken, verifyToken } = require('../utils/employeeAuth');

const COLLECTION_NAMES = Object.keys(COLLECTIONS);

/* ---------------- helpers ---------------- */

const newId = (prefix) => `${prefix}_${crypto.randomBytes(8).toString('hex')}`;

// Mongo doc -> frontend doc: _id becomes id, password material never leaves server.
function toClient(doc) {
  if (!doc) return null;
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  const { _id, password, passwordHash, tokenVersion, __v, ...rest } = obj;
  return { id: String(_id), ...rest };
}

// Incoming frontend doc -> stored doc. Never accept password/passwordHash via sync/import.
function toStored(doc) {
  const { id, _id, password, passwordHash, tokenVersion, __v, ...rest } = doc || {};
  return { _id: String(id || _id || ''), ...rest };
}

const ownerOf = (doc) => doc && (doc.uid || doc.userId || doc.employeeId || doc.assignedTo || '');

function haversineMeters(a, b) {
  if (!a || !b) return null;
  const lat1 = Number(a.lat); const lng1 = Number(a.lng);
  const lat2 = Number(b.lat); const lng2 = Number(b.lng);
  if (![lat1, lng1, lat2, lng2].every(Number.isFinite)) return null;
  const R = 6371000;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

async function upsertDoc(Model, stored) {
  await Model.updateOne({ _id: stored._id }, { $set: stored }, { upsert: true });
}

/* ---------------- Employee ID (SV001, SV002, ...) ---------------- */
const formatEmployeeCode = (n) => `SV${String(n).padStart(3, '0')}`;
const employeeCodeNumber = (code) => {
  const m = /^SV(\d+)$/i.exec(String(code || '').trim());
  return m ? Number(m[1]) : 0;
};
const normalizeEmployeeCode = (code) => {
  const n = employeeCodeNumber(code);
  return n > 0 ? formatEmployeeCode(n) : '';
};

async function nextEmployeeCode() {
  const users = await EmployeeUser.find({}).select('employeeCode').lean();
  const max = users.reduce((m, u) => Math.max(m, employeeCodeNumber(u.employeeCode)), 0);
  return formatEmployeeCode(max + 1);
}

// Assign codes to legacy users who do not have one yet (oldest first),
// and repair duplicates. Persists changes and mutates the given array.
async function ensureEmployeeCodes(users) {
  const list = [...users].sort((a, b) =>
    String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  const used = new Set();
  let max = 0;
  for (const u of list) {
    const code = normalizeEmployeeCode(u.employeeCode);
    if (code && !used.has(code)) { used.add(code); max = Math.max(max, employeeCodeNumber(code)); u.employeeCode = code; }
    else u.employeeCode = '';
  }
  for (const u of list) {
    if (!u.employeeCode) {
      max += 1;
      u.employeeCode = formatEmployeeCode(max);
      await EmployeeUser.updateOne({ _id: u._id }, { $set: { employeeCode: u.employeeCode } });
    }
  }
  return users;
}

/* ---------------- auth middleware ---------------- */
// Loads the FRESH user from DB — role/status always come from DB, not the token.
async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    const payload = verifyToken(token);
    if (!payload || !payload.uid) return res.status(401).json({ error: 'unauthorized' });
    const user = await EmployeeUser.findById(payload.uid).lean();
    if (!user) return res.status(401).json({ error: 'unauthorized' });
    // Disconnect / password change bumps tokenVersion; older tokens die here.
    // Tokens issued before this feature have no tv and count as version 0.
    if ((payload.tv || 0) !== (user.tokenVersion || 0)) {
      return res.status(401).json({ error: 'Session disconnected. Please login again.' });
    }
    req.me = toClient(user);
    req.meRaw = user;
    next();
  } catch (err) {
    next(err);
  }
}

const isAdmin = (me) => me.role === 'admin' && me.status === 'active';
const isManager = (me) => me.role === 'manager' && me.status === 'active';
const isStaff = (me) => isAdmin(me) || isManager(me); // admin or manager, active

/* ---------------- health ---------------- */

router.get('/health', (req, res) => res.json({ ok: true, service: 'employee' }));

/* ---------------- register / login ---------------- */

router.post('/auth/register', async (req, res, next) => {
  try {
    const { name, email, password, phone, photo, ...extra } = req.body || {};
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Name, email, and password are required' });
    }
    const cleanEmail = String(email).trim().toLowerCase();
    const existing = await EmployeeUser.findOne({ email: cleanEmail }).lean();
    if (existing) return res.status(409).json({ error: 'This email is already registered' });

    // First admin bootstrap: no admin yet AND (email matches EMPLOYEE_ADMIN_EMAIL,
    // or that env is unset -> first registered user becomes admin).
    const adminExists = await EmployeeUser.exists({ role: 'admin' });
    const adminEmail = (process.env.EMPLOYEE_ADMIN_EMAIL || '').trim().toLowerCase();
    const becomesAdmin = !adminExists && (!adminEmail || cleanEmail === adminEmail);

    // Extra profile fields allowed, but never privilege fields from the client.
    const { role, status, position, monthlySalary, salary, id, _id, passwordHash, tokenVersion, employeeCode, ...safeExtra } = extra;

    const user = {
      _id: newId('u'),
      ...safeExtra,
      name: String(name),
      email: cleanEmail,
      mobile: phone || safeExtra.mobile || '',
      photoUrl: photo || safeExtra.photoUrl || '',
      employeeCode: await nextEmployeeCode(),
      role: becomesAdmin ? 'admin' : 'employee',
      status: becomesAdmin ? 'active' : 'pending',
      position: becomesAdmin ? 'Owner/Admin' : '',
      monthlySalary: 0,
      shiftStart: safeExtra.shiftStart || '09:00',
      shiftEnd: safeExtra.shiftEnd || '18:00',
      passwordHash: hashPassword(password),
      tokenVersion: 0,
      createdAt: new Date().toISOString(),
    };
    await EmployeeUser.create(user);
    const clientUser = toClient(user);
    const token = signToken({ uid: clientUser.id, email: cleanEmail, role: clientUser.role, tv: 0 });
    return res.status(201).json({ token, user: clientUser });
  } catch (err) {
    next(err);
  }
});

router.post('/auth/login', async (req, res, next) => {
  try {
    const { identifier, email, password } = req.body || {};
    const loginId = String(identifier || email || '').trim();
    if (!loginId || !password) return res.status(400).json({ error: 'Employee ID / email and password are required' });
    const cleanEmail = loginId.toLowerCase();
    const cleanCode = normalizeEmployeeCode(loginId);
    let user = null;
    if (cleanCode) {
      // Legacy users may not have a code yet — assign before matching.
      await ensureEmployeeCodes(await EmployeeUser.find({}).lean());
      user = await EmployeeUser.findOne({ employeeCode: cleanCode }).lean();
    } else {
      user = await EmployeeUser.findOne({ email: cleanEmail }).lean();
    }
    if (!user) return res.status(401).json({ error: 'Incorrect Employee ID / email or password' });
    if (!user.passwordHash) {
      // Imported from Firebase without a password — must set one via register/reset flow.
      return res.status(401).json({ error: 'password-not-set' });
    }
    if (!verifyPassword(password, user.passwordHash)) {
      return res.status(401).json({ error: 'Incorrect Employee ID / email or password' });
    }
    const clientUser = toClient(user);
    const token = signToken({ uid: clientUser.id, email: user.email, role: clientUser.role, tv: user.tokenVersion || 0 });
    return res.json({ token, user: clientUser });
  } catch (err) {
    next(err);
  }
});

/* ---------------- change password / reset / disconnect ---------------- */

// Bump tokenVersion (kills every existing token for that user) and
// optionally set other fields in the same update. Returns the new version.
async function bumpTokenVersion(uid, extraSet = {}) {
  await EmployeeUser.updateOne(
    { _id: String(uid) },
    { $inc: { tokenVersion: 1 }, ...(Object.keys(extraSet).length ? { $set: extraSet } : {}) },
  );
  const fresh = await EmployeeUser.findById(String(uid)).lean();
  return fresh ? (fresh.tokenVersion || 0) : 0;
}

const validNewPassword = (pw) => typeof pw === 'string' && pw.length >= 6;

// Any logged-in user changes their own password. Other sessions are
// disconnected; this device gets a fresh token and stays logged in.
router.post('/auth/change-password', requireAuth, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Current password and new password are required' });
    }
    if (!validNewPassword(newPassword)) {
      return res.status(400).json({ error: 'New password must be at least 6 characters' });
    }
    const user = req.meRaw;
    if (!user.passwordHash) {
      return res.status(400).json({ error: 'Password is not set for this account. Please ask the admin to reset it.' });
    }
    if (!verifyPassword(currentPassword, user.passwordHash)) {
      return res.status(401).json({ error: 'Current password is incorrect' });
    }
    const tv = await bumpTokenVersion(user._id, { passwordHash: hashPassword(newPassword) });
    const token = signToken({ uid: req.me.id, email: req.me.email, role: req.me.role, tv });
    return res.json({ ok: true, token });
  } catch (err) {
    next(err);
  }
});

// Admin sets a new password for any user (including self; UI uses
// change-password for self). The user is disconnected everywhere.
router.post('/admin/reset-password', requireAuth, async (req, res, next) => {
  try {
    if (!isAdmin(req.me)) return res.status(403).json({ error: 'Admin only' });
    const { uid, newPassword } = req.body || {};
    if (!uid || !newPassword) {
      return res.status(400).json({ error: 'User and new password are required' });
    }
    if (!validNewPassword(newPassword)) {
      return res.status(400).json({ error: 'New password must be at least 6 characters' });
    }
    const target = await EmployeeUser.findById(String(uid)).lean();
    if (!target) return res.status(404).json({ error: 'User not found' });
    await bumpTokenVersion(target._id, { passwordHash: hashPassword(newPassword) });
    return res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Admin disconnects a user: their token stops working on the next request.
router.post('/admin/disconnect', requireAuth, async (req, res, next) => {
  try {
    if (!isAdmin(req.me)) return res.status(403).json({ error: 'Admin only' });
    const { uid } = req.body || {};
    if (!uid) return res.status(400).json({ error: 'User is required' });
    const target = await EmployeeUser.findById(String(uid)).lean();
    if (!target) return res.status(404).json({ error: 'User not found' });
    await bumpTokenVersion(target._id);
    return res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/* ---------------- state (role-filtered) ---------------- */

router.get('/state', requireAuth, async (req, res, next) => {
  try {
    const me = req.me;
    const staff = isStaff(me);

    const [users, attendance, leaves, salaries, payments, jobs, notices, settingsDoc] =
      await Promise.all([
        COLLECTIONS.users.find({}).lean(),
        COLLECTIONS.attendance.find(staff ? {} : { uid: me.id }).lean(),
        COLLECTIONS.leaves.find(staff ? {} : { uid: me.id }).lean(),
        COLLECTIONS.salaries.find(staff ? {} : { uid: me.id }).lean(),
        staff ? COLLECTIONS.payments.find({}).lean() : Promise.resolve([]),
        COLLECTIONS.jobs.find(staff ? {} : { assignedTo: me.id }).lean(),
        COLLECTIONS.notices.find({}).lean(),
        EmployeeSettings.findById('company').lean(),
      ]);

    await ensureEmployeeCodes(users);
    const meFresh = users.find((u) => String(u._id) === me.id);
    if (meFresh) me.employeeCode = meFresh.employeeCode;

    const settings = settingsDoc ? toClient(settingsDoc) : {};
    delete settings.id;

    return res.json({
      me,
      // Staff see everyone; an employee sees only their own user doc.
      users: (staff ? users : users.filter((u) => String(u._id) === me.id)).map(toClient),
      attendance: attendance.map(toClient),
      leaves: leaves.map(toClient),
      salaries: salaries.map(toClient),
      payments: payments.map(toClient), // [] for employees
      jobs: jobs.map(toClient),
      notices: notices.map(toClient),
      settings,
    });
  } catch (err) {
    next(err);
  }
});

/* ---------------- sync (authorized upserts/deletes) ---------------- */

const EMPLOYEE_PROFILE_FIELDS = ['name', 'phone', 'mobile', 'photo', 'photoUrl', 'address', 'bankUpi', 'emergencyContact'];
const EMPLOYEE_ATTENDANCE_FIELDS = [
  'uid', 'date', 'checkInAt', 'checkOutAt', 'checkInLocation', 'checkOutLocation',
  'lastLocation', 'lateMinutes', 'overtimeHours', 'pingCount',
  'checkInDistanceMeters', 'insideWorkshop',
  'checkOutDistanceMeters', 'checkOutOutsideWorkshop', 'updatedAt',
];
const EMPLOYEE_LEAVE_FIELDS = ['uid', 'fromDate', 'toDate', 'type', 'reason'];

function pick(obj, fields) {
  const out = {};
  for (const f of fields) if (obj[f] !== undefined) out[f] = obj[f];
  return out;
}

// Returns { stored } to upsert, or { reason } to reject.
async function authorizeUpsert(me, collection, doc) {
  const stored = toStored(doc);
  if (!stored._id) return { reason: 'missing-id' };
  const existing = await COLLECTIONS[collection].findById(stored._id).lean();

  if (isAdmin(me)) {
    if (collection === 'users') {
      const wanted = normalizeEmployeeCode(stored.employeeCode);
      if (stored.employeeCode && !wanted) return { reason: 'Employee ID must be in SV001 format' };
      if (wanted) {
        const duplicate = await EmployeeUser.findOne({ employeeCode: wanted }).lean();
        if (duplicate && String(duplicate._id) !== stored._id) {
          return { reason: `Employee ID ${wanted} is already used by another employee` };
        }
        stored.employeeCode = wanted;
      } else if (existing && existing.employeeCode) {
        stored.employeeCode = existing.employeeCode;
      } else {
        stored.employeeCode = await nextEmployeeCode();
      }
      if (stored.email) stored.email = String(stored.email).trim().toLowerCase();
    }
    return { stored, existing };
  }

  const active = me.status === 'active';

  if (isManager(me)) {
    if (collection === 'users') {
      if (existing && existing.role === 'admin') {
        // Manager cannot change admin's role/status/salary.
        delete stored.role; delete stored.status;
        delete stored.monthlySalary; delete stored.salary;
      }
      if (stored.role === 'admin') delete stored.role; // cannot promote to admin
      // Manager cannot change an Employee ID; new manual users get one assigned.
      if (existing && existing.employeeCode) stored.employeeCode = existing.employeeCode;
      else if (!existing) stored.employeeCode = await nextEmployeeCode();
      else delete stored.employeeCode;
      if (stored.email) stored.email = String(stored.email).trim().toLowerCase();
    }
    return { stored, existing };
  }

  // Employee (or pending/inactive): very limited writes.
  if (collection === 'users') {
    if (stored._id !== me.id) return { reason: 'employees can only edit own profile' };
    if (!existing) return { reason: 'profile not found' };
    return { stored: { _id: stored._id, ...pick(stored, EMPLOYEE_PROFILE_FIELDS) }, existing };
  }

  if (!active) return { reason: 'account pending/inactive' };

  if (collection === 'attendance') {
    const docOwner = ownerOf(stored) || (existing && ownerOf(existing));
    if (docOwner !== me.id) return { reason: 'employees can only write own attendance' };
    const clean = { _id: stored._id, ...pick(stored, EMPLOYEE_ATTENDANCE_FIELDS), uid: me.id };
    // Employee can never approve own attendance.
    if (!existing) {
      clean.status = 'pending';
      clean.approvedBy = '';
      clean.approvedByName = '';
      clean.approvedAt = null;
      clean.adminRemark = '';
      clean.updatedAt = clean.updatedAt || new Date().toISOString();
    }
    return { stored: clean, existing };
  }

  if (collection === 'leaves') {
    const docOwner = ownerOf(stored) || (existing && ownerOf(existing));
    if (docOwner !== me.id) return { reason: 'employees can only write own leaves' };
    if (existing && existing.status !== 'pending') {
      return { reason: 'decided leave cannot be edited by employee' };
    }
    const clean = { _id: stored._id, ...pick(stored, EMPLOYEE_LEAVE_FIELDS), uid: me.id, status: 'pending' };
    if (!existing) clean.decidedBy = '';
    return { stored: clean, existing };
  }

  return { reason: `employees cannot write ${collection}` };
}

router.post('/sync', requireAuth, async (req, res, next) => {
  try {
    const me = req.me;
    const { upserts = {}, deletes = {}, settings = null } = req.body || {};
    const rejected = [];

    for (const collection of COLLECTION_NAMES) {
      const docs = Array.isArray(upserts[collection]) ? upserts[collection] : [];
      for (const doc of docs) {
        const { stored, existing, reason } = await authorizeUpsert(me, collection, doc);
        if (reason) {
          rejected.push({ collection, id: doc && doc.id, reason });
          continue;
        }
        // Fixed workshop location rule: a non-admin creating a NEW attendance
        // record must check in within the allowed radius (default 100 m).
        // Admin-created records bypass this check. If no workshop coordinates
        // are saved yet, validation is skipped.
        if (collection === 'attendance' && !existing && !isAdmin(me)) {
          const settingsDoc = await EmployeeSettings.findById('company').lean();
          const workshopLat = Number(settingsDoc && settingsDoc.workshopLat);
          const workshopLng = Number(settingsDoc && settingsDoc.workshopLng);
          if (Number.isFinite(workshopLat) && Number.isFinite(workshopLng)) {
            const radius = Number(settingsDoc.allowedRadiusMeters) || 100;
            const distance = haversineMeters(stored.checkInLocation, { lat: workshopLat, lng: workshopLng });
            if (distance === null || distance > radius) {
              rejected.push({ collection, id: doc && doc.id, reason: 'outside-workshop-radius' });
              continue;
            }
            stored.checkInDistanceMeters = distance;
            stored.insideWorkshop = true;
          }
        }
        await upsertDoc(COLLECTIONS[collection], stored);

        // Live location ping trail when attendance lastLocation changes.
        if (collection === 'attendance' && stored.lastLocation) {
          const prev = existing && existing.lastLocation;
          const changed = !prev ||
            prev.lat !== stored.lastLocation.lat ||
            prev.lng !== stored.lastLocation.lng ||
            prev.at !== stored.lastLocation.at;
          if (changed) {
            await EmployeeLocationPing.create({
              _id: newId('ping'),
              uid: stored.uid || ownerOf(stored) || me.id,
              attendanceId: stored._id,
              lat: stored.lastLocation.lat,
              lng: stored.lastLocation.lng,
              accuracy: stored.lastLocation.accuracy ?? null,
              at: stored.lastLocation.at || new Date().toISOString(),
              createdAt: new Date().toISOString(),
            });
          }
        }
      }
    }

    for (const collection of COLLECTION_NAMES) {
      const ids = Array.isArray(deletes[collection]) ? deletes[collection] : [];
      for (const id of ids) {
        let allowed = isAdmin(me);
        if (!allowed && collection === 'leaves' && me.status === 'active') {
          const existing = await COLLECTIONS.leaves.findById(String(id)).lean();
          allowed = !!existing && ownerOf(existing) === me.id && existing.status === 'pending';
        }
        if (!allowed) {
          rejected.push({ collection, id, reason: 'delete not allowed' });
          continue;
        }
        if (collection === 'users') {
          if (String(id) === me.id) {
            rejected.push({ collection, id, reason: 'You cannot delete your own account' });
            continue;
          }
          const target = await EmployeeUser.findById(String(id)).lean();
          if (target && target.role === 'admin') {
            const adminCount = await EmployeeUser.countDocuments({ role: 'admin', status: 'active' });
            if (adminCount <= 1) {
              rejected.push({ collection, id, reason: 'You cannot delete the last admin' });
              continue;
            }
          }
          // Cascade: remove the employee's own records with the account.
          await Promise.all([
            COLLECTIONS.attendance.deleteMany({ uid: String(id) }),
            COLLECTIONS.leaves.deleteMany({ uid: String(id) }),
            COLLECTIONS.salaries.deleteMany({ uid: String(id) }),
            EmployeeLocationPing.deleteMany({ uid: String(id) }),
          ]);
        }
        await COLLECTIONS[collection].deleteOne({ _id: String(id) });
      }
    }

    if (settings && typeof settings === 'object') {
      if (isAdmin(me)) {
        const { id, _id, password, passwordHash, ...clean } = settings;
        await upsertDoc(EmployeeSettings, { _id: 'company', ...clean });
      } else {
        rejected.push({ collection: 'settings', id: 'company', reason: 'settings admin only' });
      }
    }

    return res.json({ ok: true, rejected });
  } catch (err) {
    next(err);
  }
});

/* ---------------- import (admin only, Firebase migration) ---------------- */

router.post('/import', requireAuth, async (req, res, next) => {
  try {
    if (!isAdmin(req.me)) return res.status(403).json({ error: 'admin only' });
    const { collections = {}, settings = null } = req.body || {};
    const counts = {};
    let usersWithoutPassword = 0;

    for (const collection of COLLECTION_NAMES) {
      const docs = Array.isArray(collections[collection]) ? collections[collection] : [];
      counts[collection] = 0;
      for (const doc of docs) {
        const stored = toStored(doc);
        if (!stored._id) continue;
        if (collection === 'users') {
          const existing = await EmployeeUser.findById(stored._id).lean();
          if (existing && existing.passwordHash) {
            stored.passwordHash = existing.passwordHash; // keep already-set password
          } else {
            stored.passwordHash = null; // must use register/reset flow to set password
            usersWithoutPassword += 1;
          }
          stored.tokenVersion = existing ? (existing.tokenVersion || 0) : 0;
          if (stored.email) stored.email = String(stored.email).trim().toLowerCase();
          const wantedCode = normalizeEmployeeCode(stored.employeeCode);
          if (wantedCode) {
            const duplicate = await EmployeeUser.findOne({ employeeCode: wantedCode }).lean();
            stored.employeeCode = (!duplicate || String(duplicate._id) === stored._id) ? wantedCode : '';
          } else if (existing && existing.employeeCode) {
            stored.employeeCode = existing.employeeCode;
          } else {
            stored.employeeCode = '';
          }
        }
        await upsertDoc(COLLECTIONS[collection], stored);
        counts[collection] += 1;
      }
    }

    if (settings && typeof settings === 'object') {
      const { id, _id, password, passwordHash, ...clean } = settings;
      await upsertDoc(EmployeeSettings, { _id: 'company', ...clean });
      counts.settings = 1;
    }

    // Every imported/manual user must have a unique Employee ID.
    await ensureEmployeeCodes(await EmployeeUser.find({}).lean());

    return res.json({
      ok: true,
      counts,
      usersWithoutPassword,
      note: 'Imported users without passwordHash must set a password via register/reset flow before login.',
    });
  } catch (err) {
    next(err);
  }
});

/* ---------------- photo upload (Cloudinary, env vars only) ---------------- */

router.post('/upload-photo', requireAuth, async (req, res, next) => {
  try {
    const { dataUrl, folder } = req.body || {};
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      return res.status(400).json({ error: 'dataUrl (image) is required' });
    }
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
    const apiKey = process.env.CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_API_SECRET;
    const uploadPreset = process.env.CLOUDINARY_UPLOAD_PRESET;
    const uploadFolder = folder || 'shri-vinayak-employee';

    if (cloudName && apiKey && apiSecret) {
      const cloudinary = require('cloudinary').v2;
      cloudinary.config({ cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret });
      const result = await cloudinary.uploader.upload(dataUrl, { folder: uploadFolder });
      return res.json({ url: result.secure_url });
    }

    if (cloudName && uploadPreset) {
      const formData = new FormData();
      formData.append('file', dataUrl);
      formData.append('upload_preset', uploadPreset);
      formData.append('folder', uploadFolder);
      const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
        method: 'POST',
        body: formData,
      });
      if (!response.ok) {
        return res.status(502).json({ error: 'cloudinary-upload-failed' });
      }
      const data = await response.json();
      return res.json({ url: data.secure_url });
    }

    // Frontend falls back to storing the compressed data URL directly.
    return res.status(501).json({ error: 'cloudinary-not-configured' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
