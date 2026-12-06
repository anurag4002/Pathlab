export const canAccess = (userRole, allowedRoles) => {
  if (!allowedRoles || allowedRoles.length === 0) return true;
  return allowedRoles.includes(userRole);
};

export const isAdmin = (user) => {
  return user && user.role === 'Admin';
};
export const isEmployee = (user) => {
  return user && (user.role === 'Employee' || user.role === 'Admin');
};

// Test setup (tests, normal ranges, packages, panels, categories, prices).
// Admin always; an Employee unless the testSetup tick was switched off
// (no entry = allowed, so staff saved before the key existed keep access).
// Mirrors canManageTestSetup in backend/src/middleware/permissionMiddleware.js.
export const TEST_SETUP_KEY = 'testSetup';

const readPermission = (permissions, key) => {
  if (!permissions) return undefined;
  if (typeof permissions.get === 'function') {
    try { return permissions.get(key); } catch { return undefined; }
  }
  return permissions[key];
};

export const canManageTestSetup = (user) => {
  if (!user) return false;
  if (user.role === 'Admin' || user.role === 'superadmin') return true;
  if (user.role !== 'Employee') return false;
  return readPermission(user.permissions, TEST_SETUP_KEY) !== false;
};

// Menu / quick-action entries may name a permission on top of their roles.
export const hasNavPermission = (user, permission) => {
  if (!permission) return true;
  if (permission === TEST_SETUP_KEY) return canManageTestSetup(user);
  return true;
};
