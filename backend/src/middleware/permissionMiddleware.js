const { errorResponse } = require('../utils/response');
const MESSAGES = require('../constants/messages');

// Test setup (catalog: tests, normal ranges, panels, packages, categories,
// prices). Unlike the other keys it is ON unless explicitly set to false, so
// employees saved before the key existed keep access without a migration.
const TEST_SETUP_KEY = 'testSetup';

const permKeys = (perms) => (perms
  ? (typeof perms.keys === 'function' ? Array.from(perms.keys()) : Object.keys(perms))
  : []);
const readPerm = (perms, key) => {
  if (!perms) return undefined;
  return typeof perms.get === 'function' ? perms.get(key) : perms[key];
};

// Granular permission check (Labsmart FR-MANAGE).
// Admin implies all permissions. Others need user.permissions[key] === true.
// Usage: requirePermission('billing'), requirePermission('finance'), ...
function requirePermission(key) {
  return (req, res, next) => {
    if (!req.user) return errorResponse(res, MESSAGES.AUTH.UNAUTHORIZED, 401);
    if (req.user.role === 'Admin') return next();
    const perms = req.user.permissions;
    // No matrix configured for this user yet -> legacy role behaviour (allow).
    // Once any permission is set explicitly, the matrix is enforced.
    // (testSetup has its own default and does not count as "configured".)
    const keys = permKeys(perms).filter((k) => k !== TEST_SETUP_KEY);
    if (keys.length === 0) return next();
    if (readPerm(perms, key)) return next();
    return errorResponse(res, MESSAGES.AUTH.FORBIDDEN, 403);
  };
}

// Admin always; Employee unless testSetup is explicitly false; nobody else.
function canManageTestSetup(user) {
  if (!user) return false;
  if (user.role === 'Admin') return true;
  if (user.role !== 'Employee') return false;
  return readPerm(user.permissions, TEST_SETUP_KEY) !== false;
}

function requireTestSetup(req, res, next) {
  if (!req.user) return errorResponse(res, MESSAGES.AUTH.UNAUTHORIZED, 401);
  if (canManageTestSetup(req.user)) return next();
  return errorResponse(res, MESSAGES.AUTH.FORBIDDEN, 403);
}

const PERMISSION_KEYS = ['billing', 'reports', 'rates', 'finance', 'settings', 'patients', 'delivery', TEST_SETUP_KEY];

module.exports = { requirePermission, requireTestSetup, canManageTestSetup, PERMISSION_KEYS, TEST_SETUP_KEY };
