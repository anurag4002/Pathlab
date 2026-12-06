import useAuth from './useAuth';
import { canManageTestSetup, TEST_SETUP_KEY } from '../utils/permissions';

// Phase 25 — granular permission hook.
// Reads user.permissions which the backend stores as a Map (serialized
// as an object over the wire, or as a Map-like on the server). Admin
// implies all permissions. UI gating is cosmetic only — the server
// still enforces via permissionMiddleware / authorize.
export const PERMISSION_KEYS = ['billing', 'reports', 'rates', 'finance', 'settings', 'patients', 'delivery', 'testSetup'];

// testSetup has its own default (on unless false, see canManageTestSetup) and
// does not count as a configured matrix for the legacy allow-all rule.
const configuredKeys = (perms) => (perms
  ? (typeof perms.keys === 'function' ? Array.from(perms.keys()) : Object.keys(perms))
  : []).filter((k) => k !== 'testSetup');

const readPerm = (permissions, key) => {
  if (!permissions) return false;
  if (typeof permissions.get === 'function') {
    try {
      return !!permissions.get(key);
    } catch (e) {
      return false;
    }
  }
  return !!permissions[key];
};

const usePermission = (key) => {
  const { user } = useAuth();
  if (!user) return false;
  if (key === TEST_SETUP_KEY) return canManageTestSetup(user);
  if (user.role === 'Admin' || user.role === 'superadmin') return true;
  const perms = user.permissions;
  const keys = configuredKeys(perms);
  // Legacy behaviour: no matrix configured yet -> allow (server does the same).
  if (keys.length === 0) return true;
  if (!key) return false;
  return readPerm(perms, key);
};

export const usePermissions = () => {
  const { user } = useAuth();
  const can = (key) => {
    if (!user) return false;
    if (key === TEST_SETUP_KEY) return canManageTestSetup(user);
    if (user.role === 'Admin' || user.role === 'superadmin') return true;
    const perms = user.permissions;
    const keys = configuredKeys(perms);
    if (keys.length === 0) return true;
    return readPerm(perms, key);
  };
  return { can, permissions: user?.permissions || {}, role: user?.role };
};

export default usePermission;
