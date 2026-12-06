import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import formatCurrency from '../../../utils/formatCurrency';

// New look: pick the tests in a panel or package - search, tick, and see
// what is chosen (with what those tests cost on their own).
// Optional `groups` (panels / packages such as CBC, LFT): ticking one adds
// all of its tests at once; unticking removes them.
function GroupItem({ group, selected, onSetMany }) {
  const ref = useRef(null);
  const ids = group.testIds;
  const have = ids.filter((id) => selected.has(id)).length;
  const all = ids.length > 0 && have === ids.length;
  useEffect(() => { if (ref.current) ref.current.indeterminate = have > 0 && !all; }, [have, all]);
  return (
    <label className={`ls-pick-item ls-pick-group${all ? ' is-on' : ''}`}>
      <input ref={ref} type="checkbox" checked={all} onChange={() => onSetMany(ids, !all)} />
      <span className="ls-pick-name">
        {group.name} <small>{group.kind} · {ids.length} test{ids.length === 1 ? '' : 's'}{have > 0 && !all ? ` · ${have} added` : ''}</small>
      </span>
      <span className="ls-pick-price">{group.price != null ? formatCurrency(group.price) : ''}</span>
    </label>
  );
}

export default function TestChecklist({ tests = [], selected = [], onToggle, onSetMany, groups = [], error, price }) {
  const [query, setQuery] = useState('');
  const byId = useMemo(() => new Map(tests.map((t) => [String(t._id), t])), [tests]);
  const selectedSet = useMemo(() => new Set(selected.map(String)), [selected]);
  const chosen = selected.map((id) => byId.get(String(id))).filter(Boolean);
  const separate = chosen.reduce((sum, t) => sum + (Number(t.price) || 0), 0);
  const q = query.trim().toLowerCase();
  const list = q ? tests.filter((t) => `${t.name} ${t.code || ''}`.toLowerCase().includes(q)) : tests;
  const canGroup = typeof onSetMany === 'function' && groups.length > 0;
  const groupList = !canGroup ? [] : (q ? groups.filter((g) => `${g.name} ${g.kind}`.toLowerCase().includes(q)) : groups);
  const saving = Number(price) > 0 && separate > 0 ? separate - Number(price) : 0;
  return (
    <div className="form-group ls-pick">
      <div className="ls-pick-head">
        <label className="form-label" htmlFor="ls-pick-search">Tests included</label>
        <span className="ls-pick-sum">
          {chosen.length} chosen{separate > 0 ? ` · ${formatCurrency(separate)} if done separately` : ''}
          {saving > 0 ? <b> · patient saves {formatCurrency(saving)}</b> : null}
        </span>
      </div>
      {chosen.length > 0 && (
        <div className="ls-chips">
          {chosen.map((t) => (
            <span key={t._id} className="ls-chip">
              {t.name}
              <button type="button" aria-label={`Remove ${t.name}`} onClick={() => onToggle(t._id)}><X size={12} /></button>
            </span>
          ))}
        </div>
      )}
      <input id="ls-pick-search" type="search" className="form-control"
        placeholder={canGroup ? 'Type to find a test, panel (e.g. CBC) or package' : 'Type to find a test by name or code'}
        value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="ls-pick-list" role="group" aria-label="Tests">
        {groupList.length > 0 && <p className="ls-pick-section">Panels and packages - tick to add all their tests</p>}
        {groupList.map((g) => <GroupItem key={`${g.kind}:${g._id}`} group={g} selected={selectedSet} onSetMany={onSetMany} />)}
        {groupList.length > 0 && list.length > 0 && <p className="ls-pick-section">Single tests</p>}
        {list.length === 0 && groupList.length === 0 && <p className="muted" style={{ margin: 0, padding: '0.5rem' }}>No test matches "{query}".</p>}
        {list.map((t) => {
          const on = selectedSet.has(String(t._id));
          return (
            <label key={t._id} className={`ls-pick-item${on ? ' is-on' : ''}`}>
              <input type="checkbox" checked={on} onChange={() => onToggle(t._id)} />
              <span className="ls-pick-name">{t.name}{t.code ? <small> {t.code}</small> : null}</span>
              <span className="ls-pick-price">{formatCurrency(t.price)}</span>
            </label>
          );
        })}
      </div>
      {error && <p className="form-error">{error}</p>}
    </div>
  );
}
