import React from 'react';
import { PERMISSION_KEYS } from '../../../hooks/usePermission';

// Permission matrix editor. Works with an OBJECT map { key: true } and
// converts legacy arrays on the way in.
export const permsToMap = (perms) => {
  if (!perms) return {};
  if (Array.isArray(perms)) {
    const m = {};
    perms.forEach((k) => { m[k] = true; });
    return m;
  }
  if (typeof perms.get === 'function') {
    const m = {};
    try {
      Array.from(perms.keys()).forEach((k) => { m[k] = perms.get(k); });
    } catch (e) { /* ignore */ }
    return m;
  }
  return { ...perms };
};

const PERM_META = {
  billing: 'Create bills and collect payments',
  reports: 'Lab results entry, verification and printing',
  rates: 'Revise test catalog rates',
  finance: 'Expenses, dues and business ledgers',
  settings: 'Lab configuration, TAT and signatures',
  patients: 'Patient registry and case history',
  delivery: 'Messages, templates and notifications',
  testSetup: 'Tests, normal ranges, packages, panels, categories and prices'
};

const PERM_TITLE = { testSetup: 'Test setup' };

// testSetup is on unless explicitly false (staff saved before it existed keep
// it), so switching it off stores false instead of removing the key.
const DEFAULT_ON = ['testSetup'];
const isOn = (map, k) => (DEFAULT_ON.includes(k) ? map[k] !== false : !!map[k]);

const PermissionMatrix = ({ value, onChange, disabledReason }) => {
  const map = permsToMap(value);
  const toggle = (k) => {
    const next = { ...map };
    if (DEFAULT_ON.includes(k)) next[k] = !isOn(map, k);
    else if (next[k]) delete next[k];
    else next[k] = true;
    onChange(next);
  };
  const setAll = (on) => {
    if (on) {
      const next = {};
      PERMISSION_KEYS.forEach((k) => { next[k] = true; });
      onChange(next);
    } else {
      const next = {};
      DEFAULT_ON.forEach((k) => { next[k] = false; });
      onChange(next);
    }
  };

  return (
    <div>
      <div className="perm-matrix-head" style={{ marginBottom: '12px' }}>
        <label className="form-label" style={{ margin: 0 }}><span>Permissions</span></label>
        <div className="perm-matrix-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAll(true)}>All</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAll(false)}>None</button>
        </div>
      </div>
      {disabledReason && <p className="emp-form-hint" style={{ marginBottom: '12px' }}>{disabledReason}</p>}
      <div className="perm-grid">
        {PERMISSION_KEYS.map((k) => (
          <label key={k} className={`perm-card ${isOn(map, k) ? 'on' : ''}`}>
            <input type="checkbox" checked={isOn(map, k)} onChange={() => toggle(k)} />
            <span>
              <span className="perm-card-title">{PERM_TITLE[k] || k}</span>
              <span className="perm-card-desc" style={{ display: 'block' }}>{PERM_META[k] || ''}</span>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
};

export default PermissionMatrix;
