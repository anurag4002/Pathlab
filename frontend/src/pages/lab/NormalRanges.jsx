import React, { lazy, Suspense, useEffect, useState } from 'react';
import useStickyState from '../../utils/useStickyState';
import { AlertTriangle, CheckCircle2, Edit2, RefreshCw } from 'lucide-react';
import { getTests, getCategories, updateTest } from '../../services/testService';
import useAuth from '../../hooks/useAuth';
import { canManageTestSetup } from '../../utils/permissions';
import useDebounce from '../../hooks/useDebounce';
import {
  PageHeader,
  Button,
  DataTable,
  Modal,
  Input,
  Select,
  StatusBadge,
  AdvancedFilterBar
} from '../../components/common';
import '../../styles/NormalRanges.css';
import AgeReferenceEditor from '../../components/lab/AgeReferenceEditor';
import { normalizeAgeRanges, formatAgeRanges } from '../../utils/ageReferenceRanges';
import { useUiVersion } from '../../utils/uiVersion';
import './v2/labSetupV2.css';

/* New look: each range on its own plain line - who it is for, then the values. */
const num = (v) => v !== null && v !== undefined && v !== '';
const span = (low, high) => (num(low) && num(high) ? `${low} - ${high}` : num(low) ? `${low} or more` : num(high) ? `up to ${high}` : '');
const whoFor = (band) => {
  const sex = !band.sex || band.sex === 'Any' ? 'Everyone' : band.sex;
  const unit = band.ageMaxUnit || band.ageMinUnit || 'y';
  const wholeLife = (!num(band.ageMin) || Number(band.ageMin) === 0) && (!num(band.ageMax) || (unit === 'y' && Number(band.ageMax) >= 100));
  return wholeLife ? sex : `${sex}, ${num(band.ageMin) ? band.ageMin : 0}-${band.ageMax ?? ''} ${unit === 'y' ? 'years' : unit === 'm' ? 'months' : 'days'}`;
};
const rangeLines = (test) => {
  if (test.referenceRanges?.length) {
    return test.referenceRanges.map((b) => ({ who: whoFor(b), value: b.referenceRange || span(b.normalLow, b.normalHigh), critical: span(b.criticalLow, b.criticalHigh) }));
  }
  const lines = [];
  if (test.maleReferenceRange || test.femaleReferenceRange) {
    if (test.maleReferenceRange) lines.push({ who: 'Male', value: test.maleReferenceRange });
    if (test.femaleReferenceRange) lines.push({ who: 'Female', value: test.femaleReferenceRange });
  } else if (test.referenceRange || num(test.normalLow) || num(test.normalHigh)) {
    lines.push({ who: test.sexApplicable && test.sexApplicable !== 'Any' ? test.sexApplicable : 'Everyone', value: test.referenceRange || span(test.normalLow, test.normalHigh) });
  }
  if (lines.length) lines[0].critical = span(test.criticalLow, test.criticalHigh);
  return lines;
};
const ReferenceDataReview = lazy(() => import('../../components/lab/ReferenceDataReview'));

/* Option lists mirror existing backend enums on the Test model — no business
   data lives here. sexApplicable: Any | Male | Female. status: Active | Inactive. */
const SEX_APPLICABLE_OPTIONS = [
  { value: 'Any', label: 'Any' },
  { value: 'Male', label: 'Male' },
  { value: 'Female', label: 'Female' }
];

const TEST_STATUS_OPTIONS = [
  { value: 'Active', label: 'Active' },
  { value: 'Inactive', label: 'Inactive' }
];

const EMPTY_FORM = {
  referenceRange: '',
  maleReferenceRange: '',
  femaleReferenceRange: '',
  normalLow: '',
  normalHigh: '',
  criticalLow: '',
  criticalHigh: '',
  ageMin: '',
  ageMax: '',
  sexApplicable: 'Any',
  referenceRanges: []
};

const NUMERIC_FIELDS = [
  { key: 'normalLow', label: 'Normal low' },
  { key: 'normalHigh', label: 'Normal high' },
  { key: 'criticalLow', label: 'Critical low' },
  { key: 'criticalHigh', label: 'Critical high' },
  { key: 'ageMin', label: 'Age from' },
  { key: 'ageMax', label: 'Age to' }
];

/* Surfaces only the backend's user-facing `message` field (never stack traces),
   with sensible fallbacks per failure type. */
const getApiErrorMessage = (err, fallback) => {
  if (err?.response) {
    const data = err.response.data;
    if (data && typeof data.message === 'string' && data.message.trim()) {
      return data.message;
    }
    const status = err.response.status;
    if (status === 401) return 'Your session has expired. Please log in again.';
    if (status === 403) return 'You do not have permission to perform this action.';
    if (status === 404) return 'The requested record was not found.';
    if (status === 409) return 'The record was changed elsewhere. Please refresh and try again.';
    if (status === 422) return 'The submitted data is invalid.';
    if (status >= 500) return 'Server error. Please try again.';
    return fallback;
  }
  if (err?.code === 'ECONNABORTED') return 'The request timed out. Please try again.';
  if (err?.request) return 'Network error. Please check your connection and try again.';
  return err?.message || fallback;
};

/* Range display — backend-provided strings/numbers only, never computed here. */
const formatTextRange = (test) => {
  if (test.referenceRanges?.length) return formatAgeRanges(test.referenceRanges);
  if (test.referenceRange) return test.referenceRange;
  const parts = [];
  if (test.maleReferenceRange) parts.push(`Male: ${test.maleReferenceRange}`);
  if (test.femaleReferenceRange) parts.push(`Female: ${test.femaleReferenceRange}`);
  return parts.length ? parts.join(' / ') : '—';
};

const formatNumericRange = (low, high) => {
  if (low == null && high == null) return '—';
  if (low != null && high != null) return `${low} - ${high}`;
  if (low != null) return `>= ${low}`;
  return `<= ${high}`;
};

const NormalRanges = () => {
  const isV2 = useUiVersion() === 'v2';
  const { user } = useAuth();
  // Same rule as the server's test updates: Admin, or Employee with test setup.
  const canEdit = canManageTestSetup(user);

  // Server-backed list state
  const [tests, setTests] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [feedback, setFeedback] = useState(null); // { type, text }

  // Filters — search/category/status are server-side (GET /tests params);
  // gender is applied to the already-fetched list because the API exposes no
  // sex filter parameter.
  const [search, setSearch] = useStickyState('search', '');
  const debouncedSearch = useDebounce(search, 400);
  const [categoryFilter, setCategoryFilter] = useStickyState('categoryFilter', '');
  const [statusFilter, setStatusFilter] = useStickyState('statusFilter', '');
  const [genderFilter, setGenderFilter] = useStickyState('genderFilter', '');

  // Edit modal state — the server stays the source of truth
  const [editing, setEditing] = useStickyState('editing', null);
  const [formData, setFormData] = useStickyState('formData', EMPTY_FORM);
  const [formErrors, setFormErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);

  // Load the range list from the backend (server-side search/filter).
  useEffect(() => {
    let active = true;
    setLoading(true);
    const params = {};
    if (debouncedSearch.trim()) params.search = debouncedSearch.trim();
    if (categoryFilter) params.category = categoryFilter;
    if (statusFilter) params.status = statusFilter;

    getTests(params)
      .then((res) => {
        if (!active) return;
        setTests(Array.isArray(res?.data) ? res.data : []);
        setLoadError(null);
      })
      .catch((err) => {
        if (!active) return;
        setTests([]);
        setLoadError(getApiErrorMessage(err, 'Failed to load normal ranges.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [debouncedSearch, categoryFilter, statusFilter, reloadKey]);

  // Category filter options (optional — the list works without them).
  useEffect(() => {
    let active = true;
    getCategories()
      .then((res) => {
        if (!active || !Array.isArray(res?.data)) return;
        setCategories(res.data.map((c) => ({ value: c._id, label: c.name })));
      })
      .catch(() => {
        // Filter options are non-critical; leave the select empty on failure.
      });
    return () => {
      active = false;
    };
  }, []);

  const refresh = () => {
    setFeedback(null);
    setReloadKey((key) => key + 1);
  };

  const openEdit = (test) => {
    setEditing(test);
    setFormData({
      referenceRange: test.referenceRange || '',
      maleReferenceRange: test.maleReferenceRange || '',
      femaleReferenceRange: test.femaleReferenceRange || '',
      normalLow: test.normalLow ?? '',
      normalHigh: test.normalHigh ?? '',
      criticalLow: test.criticalLow ?? '',
      criticalHigh: test.criticalHigh ?? '',
      ageMin: test.ageMin ?? '',
      ageMax: test.ageMax ?? '',
      sexApplicable: test.sexApplicable || 'Any',
      referenceRanges: test.referenceRanges || []
    });
    setFormErrors({});
    setFeedback(null);
  };

  const closeEdit = () => {
    if (saving) return;
    setEditing(null);
    setFormErrors({});
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    setFormErrors((prev) => {
      if (!prev[name]) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  };

  /* Validation limited to field-level consistency rules the API contract
     implies (min <= max, age from <= age to). Backend validation remains
     authoritative. */
  const validate = () => {
    const errs = {};
    const numbers = {};
    NUMERIC_FIELDS.forEach(({ key, label }) => {
      const raw = String(formData[key]).trim();
      if (raw === '') {
        numbers[key] = null;
        return;
      }
      const value = Number(raw);
      if (Number.isNaN(value)) {
        errs[key] = `${label} must be a number.`;
        numbers[key] = null;
      } else {
        numbers[key] = value;
      }
    });

    if (
      numbers.normalLow != null &&
      numbers.normalHigh != null &&
      numbers.normalLow > numbers.normalHigh
    ) {
      errs.normalHigh = 'Normal low cannot be greater than normal high.';
    }
    if (
      numbers.criticalLow != null &&
      numbers.criticalHigh != null &&
      numbers.criticalLow > numbers.criticalHigh
    ) {
      errs.criticalHigh = 'Critical low cannot be greater than critical high.';
    }
    if (numbers.ageMin != null && numbers.ageMax != null && numbers.ageMin > numbers.ageMax) {
      errs.ageMax = 'Age from cannot be greater than age to.';
    }

    setFormErrors(errs);
    return { valid: Object.keys(errs).length === 0, numbers };
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!editing || saving) return;
    const { valid, numbers } = validate();
    if (!valid) return;

    setSaving(true);
    setFormErrors({});

    // Identity fields are carried over unchanged (the backend's test
    // validation requires them); only the range fields below are edited.
    let payload = {
      name: editing.name,
      code: editing.code,
      category: editing.category?._id || editing.category || null,
      sampleType: editing.sampleType,
      price: editing.price,
      referenceRange: String(formData.referenceRange).trim(),
      maleReferenceRange: String(formData.maleReferenceRange).trim(),
      femaleReferenceRange: String(formData.femaleReferenceRange).trim(),
      normalLow: numbers.normalLow,
      normalHigh: numbers.normalHigh,
      criticalLow: numbers.criticalLow,
      criticalHigh: numbers.criticalHigh,
      ageMin: numbers.ageMin,
      ageMax: numbers.ageMax,
      sexApplicable: formData.sexApplicable,
      referenceRanges: normalizeAgeRanges(formData.referenceRanges),
    };
    if (payload.referenceRanges.length) payload.referenceRange = formatAgeRanges(payload.referenceRanges);
    if (editing.parameterCode) {
      const ranges = Object.fromEntries(Object.entries(payload).filter(([key]) => !['name', 'code', 'category', 'sampleType', 'price'].includes(key)));
      payload = { parameters: editing.parent.parameters.map((parameter) => parameter.code === editing.parameterCode ? { ...parameter, ...ranges } : parameter) };
    }

    try {
      const res = await updateTest(editing._id, payload);
      if (res?.success) {
        const savedName = editing.name;
        setEditing(null);
        setFormData(EMPTY_FORM);
        setFeedback({
          type: 'success',
          text: res.message || `Normal ranges updated for ${savedName}.`
        });
        // Refetch — the backend response/list stays the source of truth.
        setReloadKey((key) => key + 1);
      } else {
        setFormErrors({ api: res?.message || 'Failed to save normal ranges.' });
      }
    } catch (err) {
      // Entered values are untouched — the user can correct and retry.
      const data = err?.response?.data;
      const fieldErrors = data?.errors;
      const nextErrors = {};
      let apiMessage = getApiErrorMessage(err, 'Failed to save normal ranges. Please try again.');
      if (fieldErrors && typeof fieldErrors === 'object') {
        const external = [];
        Object.entries(fieldErrors).forEach(([field, message]) => {
          if (Object.prototype.hasOwnProperty.call(EMPTY_FORM, field)) {
            nextErrors[field] = message;
          } else {
            external.push(message);
          }
        });
        if (external.length) apiMessage = `${apiMessage} ${external.join(' ')}`;
      }
      nextErrors.api = apiMessage;
      setFormErrors(nextErrors);
    } finally {
      setSaving(false);
    }
  };

  const hasFilters = Boolean(
    debouncedSearch.trim() || categoryFilter || statusFilter || genderFilter
  );

  // Edit individual parameters as well as standalone tests using the same ranges.
  const rangeTests = tests.flatMap((test) => test.parameters?.length ? test.parameters.map((parameter) => ({
    ...test, ...parameter, name: `${test.name}: ${parameter.name}`, parent: test, parameterCode: parameter.code,
    normalLow: parameter.normalLow ?? null, normalHigh: parameter.normalHigh ?? null,
    criticalLow: parameter.criticalLow ?? null, criticalHigh: parameter.criticalHigh ?? null,
    ageMin: parameter.ageMin ?? null, ageMax: parameter.ageMax ?? null,
    maleReferenceRange: parameter.maleReferenceRange || '', femaleReferenceRange: parameter.femaleReferenceRange || '',
    sexApplicable: parameter.sexApplicable || 'Any', referenceRanges: parameter.referenceRanges || []
  })) : [test]);
  const visibleTests = genderFilter ? rangeTests.filter((test) => test.referenceRanges?.length
    ? test.referenceRanges.some((band) => band.sex === 'Any' || band.sex === genderFilter)
    : test.sexApplicable === 'Any' || test.sexApplicable === genderFilter) : rangeTests;

  const headers = [
    'Test',
    'Category',
    'Unit',
    'Reference Range',
    'Normal Range',
    'Critical Range',
    'Age Range',
    'Gender',
    'Status',
    ...(canEdit ? ['Actions'] : [])
  ];

  const renderRowV2 = (test) => {
    const lines = rangeLines(test);
    const crit = lines.filter((l) => l.critical);
    return (
      <tr key={`${test._id}:${test.parameterCode || ''}`}>
        <td>
          {canEdit ? <button type="button" className="ls-link" onClick={() => openEdit(test)}>{test.name}</button> : <span className="strong">{test.name}</span>}
          <div className="muted">{[test.code, test.category?.name].filter(Boolean).join(' · ')}</div>
        </td>
        <td>
          {lines.length ? (
            <div className="ls-range">
              {lines.slice(0, 4).map((l, i) => <span key={i}><small>{l.who}:</small> {l.value || '-'} {test.unit || ''}</span>)}
              {lines.length > 4 && <small>and {lines.length - 4} more</small>}
            </div>
          ) : <span className="muted">Not set</span>}
        </td>
        <td>{crit.length ? <div className="ls-range">{crit.slice(0, 3).map((l, i) => <span key={i} className="ls-crit">{crit.length > 1 ? <small>{l.who}: </small> : null}{l.critical}</span>)}</div> : <span className="muted">-</span>}</td>
        <td><StatusBadge status={test.status} /></td>
        {canEdit && (
          <td><Button size="sm" variant="secondary" aria-label={`Edit normal ranges for ${test.name}`} onClick={() => openEdit(test)}>Edit</Button></td>
        )}
      </tr>
    );
  };

  const renderRow = (test) => (
    <tr key={`${test._id}:${test.parameterCode || ''}`}>
      <td>
        <div className="nr-test-name">{test.name}</div>
        <div className="nr-sub">{test.code}</div>
      </td>
      <td>{test.category?.name || 'Uncategorized'}</td>
      <td className="nr-range">{test.unit || '—'}</td>
      <td className="nr-reference" title={formatTextRange(test)}>
        {formatTextRange(test)}
      </td>
      <td className="nr-range">{test.referenceRanges?.length ? 'By age / sex' : formatNumericRange(test.normalLow, test.normalHigh)}</td>
      <td className="nr-range">{test.referenceRanges?.length ? test.referenceRanges.some(band => band.criticalLow != null || band.criticalHigh != null) ? 'By age / sex' : '—' : formatNumericRange(test.criticalLow, test.criticalHigh)}</td>
      <td className="nr-range">{test.referenceRanges?.length ? `${test.referenceRanges.length} age / sex bands` : `${formatNumericRange(test.ageMin, test.ageMax)}${test.ageMin != null || test.ageMax != null ? ' years' : ''}`}</td>
      <td>{test.referenceRanges?.length ? [...new Set(test.referenceRanges.map((band) => band.sex))].join(', ') : test.sexApplicable || 'Any'}</td>
      <td>
        <StatusBadge status={test.status} />
      </td>
      {canEdit && (
        <td>
          <Button
            size="sm"
            variant="secondary"
            icon={<Edit2 size={14} />}
            aria-label={`Edit normal ranges for ${test.name}`}
            onClick={() => openEdit(test)}
          >
            Edit
          </Button>
        </td>
      )}
    </tr>
  );

  return (
    <div className="normal-ranges-page">
      <PageHeader
        title="Normal Range Management"
        subtitle={isV2 ? 'The normal and danger values for each test, by sex and age. These print on reports.' : 'View and manage laboratory reference ranges stored on test master records.'}
        action={
          <Button
            variant="secondary"
            size="sm"
            icon={<RefreshCw size={16} />}
            onClick={refresh}
            disabled={loading}
          >
            Refresh
          </Button>
        }
      />

      {feedback && (
        <div className="nr-banner nr-banner-success" role="status">
          <CheckCircle2 size={16} aria-hidden="true" />
          <span>{feedback.text}</span>
        </div>
      )}

      {loadError ? (
        <div className="nr-banner nr-banner-error" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{loadError}</span>
          <Button variant="secondary" size="sm" onClick={refresh}>
            Retry
          </Button>
        </div>
      ) : (
        <>
          <AdvancedFilterBar
            showSearchButton={false}
            showClearButton={false}
            values={{ category: categoryFilter, status: statusFilter, gender: genderFilter }}
            onChange={(key, value) => {
              if (key === 'category') setCategoryFilter(value);
              else if (key === 'status') setStatusFilter(value);
              else if (key === 'gender') setGenderFilter(value);
            }}
            fields={[
              { key: 'category', label: 'Category', type: 'select', options: categories, placeholder: 'All categories' },
              { key: 'status', label: 'Status', type: 'select', options: TEST_STATUS_OPTIONS, placeholder: 'All statuses' },
              { key: 'gender', label: 'Gender', type: 'select', options: SEX_APPLICABLE_OPTIONS, placeholder: 'All genders' }
            ]}
          />

          <DataTable
            stickyActions={canEdit}
            toolbarActions={<Button size="sm" variant="secondary" onClick={() => setReviewOpen(true)}>{isV2 ? 'Check for missing ranges' : 'Review reference data'}</Button>}
            headers={isV2 ? ['Test', 'Normal range', 'Danger (critical)', 'Status', ...(canEdit ? [''] : [])] : headers}
            data={visibleTests}
            loading={loading}
            emptyTitle={hasFilters ? 'No matching results' : 'No normal ranges found'}
            emptyMessage={
              hasFilters
                ? 'No normal ranges match your current search or filters.'
                : 'No laboratory normal ranges are available yet. Ranges are stored on test records in the Test Master.'
            }
            searchValue={search}
            onSearchChange={(e) => setSearch(e.target.value)}
            searchPlaceholder="Search by test name or code..."
            renderRow={isV2 ? renderRowV2 : renderRow}
          />
        </>
      )}

      {reviewOpen && <Suspense fallback={<p role="status">Loading reference review…</p>}>
        <ReferenceDataReview open onClose={() => setReviewOpen(false)} tests={tests} />
      </Suspense>}
      <Modal
        isOpen={!!editing}
        onClose={closeEdit}
        variant="drawer"
        title={isV2 ? `Normal ranges - ${editing?.name || ''}` : 'Edit Normal Ranges'}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={closeEdit} disabled={saving}>
              Cancel
            </Button>
            <Button variant="primary" onClick={handleSubmit} loading={saving}>
              Save Changes
            </Button>
          </>
        }
      >
        {editing && (
          <form className="nr-form" onSubmit={handleSubmit} noValidate>
            <div className="nr-context">
              <div>
                <span className="nr-context-label">Test</span>
                <span className="nr-context-value">
                  {editing.name} ({editing.code})
                </span>
              </div>
              <div>
                <span className="nr-context-label">Category</span>
                <span className="nr-context-value">
                  {editing.category?.name || 'Uncategorized'}
                </span>
              </div>
              <div>
                <span className="nr-context-label">Unit</span>
                <span className="nr-context-value">{editing.unit || '—'}</span>
              </div>
              <div>
                <span className="nr-context-label">Status</span>
                <span className="nr-context-value">
                  {editing.status ? <StatusBadge status={editing.status} /> : '—'}
                </span>
              </div>
            </div>
            <p className="nr-hint">
              Test identity, category, unit, and status are managed in Test Master. This
              form edits reference ranges only.
            </p>

            {formErrors.api && (
              <div className="nr-banner nr-banner-error" role="alert">
                <AlertTriangle size={16} aria-hidden="true" />
                <span>{formErrors.api}</span>
              </div>
            )}

            <AgeReferenceEditor ranges={formData.referenceRanges} disabled={saving} error={formErrors.referenceRanges}
              onChange={(referenceRanges) => setFormData((prev) => ({ ...prev, referenceRanges,
                ...(referenceRanges.length || prev.referenceRanges.length ? { referenceRange: formatAgeRanges(referenceRanges) } : {}),
                ...(prev.referenceRanges.length && !referenceRanges.length ? { normalLow: '', normalHigh: '', criticalLow: '', criticalHigh: '', maleReferenceRange: '', femaleReferenceRange: '' } : {})
              }))} />

            {!formData.referenceRanges.length && <>
            <section className="nr-form-section" aria-labelledby="nr-text-ranges-heading">
              <h3 id="nr-text-ranges-heading" className="nr-form-section-title">
                Reference range (text)
              </h3>
              <div className="nr-form-grid">
                <Input
                  label="Default"
                  name="referenceRange"
                  value={formData.referenceRange}
                  onChange={handleChange}
                  error={formErrors.referenceRange}
                />
                <Input
                  label="Male"
                  name="maleReferenceRange"
                  value={formData.maleReferenceRange}
                  onChange={handleChange}
                  error={formErrors.maleReferenceRange}
                />
                <Input
                  label="Female"
                  name="femaleReferenceRange"
                  value={formData.femaleReferenceRange}
                  onChange={handleChange}
                  error={formErrors.femaleReferenceRange}
                />
              </div>
            </section>

            <section className="nr-form-section" aria-labelledby="nr-normal-heading">
              <h3 id="nr-normal-heading" className="nr-form-section-title">
                Normal range (numeric)
              </h3>
              <div className="nr-form-grid">
                <Input
                  label="Normal Low"
                  name="normalLow"
                  type="number"
                  step="any"
                  value={formData.normalLow}
                  onChange={handleChange}
                  error={formErrors.normalLow}
                />
                <Input
                  label="Normal High"
                  name="normalHigh"
                  type="number"
                  step="any"
                  value={formData.normalHigh}
                  onChange={handleChange}
                  error={formErrors.normalHigh}
                />
              </div>
            </section>

            <section className="nr-form-section" aria-labelledby="nr-critical-heading">
              <h3 id="nr-critical-heading" className="nr-form-section-title">
                Critical range (numeric)
              </h3>
              <div className="nr-form-grid">
                <Input
                  label="Critical Low"
                  name="criticalLow"
                  type="number"
                  step="any"
                  value={formData.criticalLow}
                  onChange={handleChange}
                  error={formErrors.criticalLow}
                />
                <Input
                  label="Critical High"
                  name="criticalHigh"
                  type="number"
                  step="any"
                  value={formData.criticalHigh}
                  onChange={handleChange}
                  error={formErrors.criticalHigh}
                />
              </div>
            </section>

            <section
              className="nr-form-section"
              aria-labelledby="nr-applicability-heading"
            >
              <h3 id="nr-applicability-heading" className="nr-form-section-title">
                Age &amp; gender applicability
              </h3>
              <div className="nr-form-grid">
                <Input
                  label="Age From (years)"
                  name="ageMin"
                  type="number"
                  step="any"
                  value={formData.ageMin}
                  onChange={handleChange}
                  error={formErrors.ageMin}
                />
                <Input
                  label="Age To (years)"
                  name="ageMax"
                  type="number"
                  step="any"
                  value={formData.ageMax}
                  onChange={handleChange}
                  error={formErrors.ageMax}
                />
                <Select
                  label="Gender"
                  name="sexApplicable"
                  value={formData.sexApplicable}
                  onChange={handleChange}
                  options={SEX_APPLICABLE_OPTIONS}
                  placeholder=""
                  error={formErrors.sexApplicable}
                />
              </div>
            </section>
            </>}
          </form>
        )}
      </Modal>
    </div>
  );
};

export default NormalRanges;
