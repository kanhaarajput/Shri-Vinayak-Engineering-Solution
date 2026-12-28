// Employee software models — NEW collections prefixed employee_.
// Existing website collections/routes/data are untouched.
// Docs come from the frontend with a string `id` primary key, stored as _id.
// strict:false so the frontend doc shape can evolve without schema migrations.
const mongoose = require('mongoose');

function makeModel(name, collection) {
  if (mongoose.models[name]) return mongoose.models[name];
  const schema = new mongoose.Schema(
    { _id: { type: String, required: true } },
    { strict: false, collection, versionKey: false }
  );
  return mongoose.model(name, schema);
}

const EmployeeUser = makeModel('EmployeeUser', 'employee_users');
const EmployeeAttendance = makeModel('EmployeeAttendance', 'employee_attendance');
const EmployeeLeave = makeModel('EmployeeLeave', 'employee_leaves');
const EmployeeSalary = makeModel('EmployeeSalary', 'employee_salaries');
const EmployeePayment = makeModel('EmployeePayment', 'employee_payments');
const EmployeeJob = makeModel('EmployeeJob', 'employee_jobs');
const EmployeeNotice = makeModel('EmployeeNotice', 'employee_notices');
const EmployeeSettings = makeModel('EmployeeSettings', 'employee_settings');
const EmployeeLocationPing = makeModel('EmployeeLocationPing', 'employee_location_pings');

// Frontend collection name -> model
const COLLECTIONS = {
  users: EmployeeUser,
  attendance: EmployeeAttendance,
  leaves: EmployeeLeave,
  salaries: EmployeeSalary,
  payments: EmployeePayment,
  jobs: EmployeeJob,
  notices: EmployeeNotice,
};

module.exports = {
  EmployeeUser,
  EmployeeAttendance,
  EmployeeLeave,
  EmployeeSalary,
  EmployeePayment,
  EmployeeJob,
  EmployeeNotice,
  EmployeeSettings,
  EmployeeLocationPing,
  COLLECTIONS,
};
