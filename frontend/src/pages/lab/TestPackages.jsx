import React, { useState, useEffect, useMemo } from 'react';
import useStickyState from '../../utils/useStickyState';
import { getPackages, createPackage, updatePackage, deletePackage } from '../../services/packageService';
import { getTests } from '../../services/testService';
import { getPanels } from '../../services/panelService';
import formatCurrency from '../../utils/formatCurrency';
import useClientPagination from '../../hooks/useClientPagination';
import { Plus, Edit2, Trash2 } from 'lucide-react';
import { DataTable, PageHeader, Button, Modal, Input, Select, ConfirmDialog, StatusBadge, RowMenu, TestCombobox, AdvancedFilterBar } from '../../components/common';
import { notify } from '../../components/common/Toast/toast';
import { useUiVersion } from '../../utils/uiVersion';
import TestChecklist from './v2/TestChecklist';
import './v2/labSetupV2.css';

const STATUS_OPTIONS = [
  { value: 'Active', label: 'Active' },
  { value: 'Inactive', label: 'Inactive' }
];

const TestPackages = () => {
  const [packages, setPackages] = useState([]);
  const [panels, setPanels] = useState([]);
  const [tests, setTests] = useState([]);
  const [loading, setLoading] = useState(false);

  // Form States
  const [formOpen, setFormOpen] = useStickyState('formOpen', false);
  const [editingPackage, setEditingPackage] = useStickyState('editingPackage', null);
  const [formData, setFormData] = useStickyState('formData', { name: '', price: '', gender: 'All', includedTests: [], description: '', status: 'Active' });
  // New look: a new package being built survives an accidental close.
  const isV2 = useUiVersion() === 'v2';
  const [createDraft, setCreateDraft] = useStickyState('createDraft', null);
  const closeForm = () => { if (isV2 && !editingPackage) setCreateDraft(formData); setFormOpen(false); };
  const [errors, setErrors] = useState({});
  const [submitLoading, setSubmitLoading] = useState(false);

  // Delete State
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteLoading, setDeleteLoading] = useState(false);

  // Search + client-side pagination (GET /api/packages returns the full list).
  const [search, setSearch] = useStickyState('search', '');
  const [statusFilter, setStatusFilter] = useStickyState('statusFilter', '');
  const filteredPackages = useMemo(() => {
    const q = search.trim().toLowerCase();
    return packages.filter((p) => {
      if (statusFilter && p.status !== statusFilter) return false;
      if (!q) return true;
      return String(p.name || '').toLowerCase().includes(q);
    });
  }, [packages, search, statusFilter]);
  const pg = useClientPagination(filteredPackages, 10);

  const fetchPackages = async () => {
    setLoading(true);
    try {
      const res = await getPackages();
      if (res.success) {
        setPackages(res.data);
      }
    } catch (err) {
      console.error('Failed to fetch packages list', err);
    } finally {
      setLoading(false);
    }
  };

  const fetchTestsList = async () => {
    try {
      const res = await getTests({ status: 'Active' });
      if (res.success) {
        setTests(res.data);
      }
    } catch (err) {
      console.error('Failed to load active tests', err);
    }
  };

  useEffect(() => {
    fetchPackages();
    fetchTestsList();
    getPanels().then((res) => { if (res?.success) setPanels(res.data || []); }).catch(() => {});
  }, []);

  const handleOpenCreate = () => {
    setEditingPackage(null);
    setFormData(isV2 && createDraft ? createDraft : { name: '', price: '', gender: 'All', includedTests: [], description: '', status: 'Active' });
    setErrors({});
    setFormOpen(true);
  };

  const handleOpenEdit = (pkg) => {
    setEditingPackage(pkg);
    setFormData({
      name: pkg.name,
      price: String(pkg.price || 0),
      gender: pkg.gender || 'All',
      includedTests: pkg.includedTests?.map(t => t._id) || [],
      description: pkg.description || '',
      status: pkg.status
    });
    setErrors({});
    setFormOpen(true);
  };

  const handleTestCheckboxChange = (testId) => {
    setFormData(prev => {
      const isChecked = prev.includedTests.includes(testId);
      if (isChecked) {
        return {
          ...prev,
          includedTests: prev.includedTests.filter(id => id !== testId)
        };
      } else {
        return {
          ...prev,
          includedTests: [...prev.includedTests, testId]
        };
      }
    });
  };

  // Add or remove a whole panel / package's tests at once (e.g. CBC).
  const setManyTests = (ids, on) => {
    setFormData((prev) => {
      const current = prev.includedTests.map(String);
      const next = on ? [...new Set([...current, ...ids.map(String)])] : current.filter((id) => !ids.map(String).includes(id));
      return { ...prev, includedTests: next };
    });
  };
  const idOf = (t) => String(t?._id || t);
  const pickGroups = [
    ...panels.filter((p) => p.status !== 'Inactive').map((p) => ({ _id: p._id, kind: 'Panel', name: p.name, price: p.price, testIds: [...new Set((p.tests || []).map(idOf))] })),
    ...packages.filter((p) => p.status !== 'Inactive' && String(p._id) !== String(editingPackage?._id)).map((p) => ({ _id: p._id, kind: 'Package', name: p.name, price: p.price, testIds: [...new Set((p.includedTests || []).map(idOf))] }))
  ].filter((g) => g.testIds.length > 0);

  const validate = () => {
    const errs = {};
    if (!formData.name.trim()) errs.name = 'Package name is required';
    if (!formData.price || isNaN(formData.price) || Number(formData.price) < 0) {
      errs.price = 'Valid package price is required';
    }
    if (formData.includedTests.length === 0) {
      errs.includedTests = 'Please select at least one test to include in the package';
    }
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleFormSubmit = async (e) => {
    e.preventDefault();
    if (!validate()) return;

    setSubmitLoading(true);
    try {
      let res;
      const payload = {
        ...formData,
        price: Number(formData.price)
      };

      if (editingPackage) {
        res = await updatePackage(editingPackage._id, payload);
      } else {
        res = await createPackage(payload);
      }

      if (res.success) {
        setFormOpen(false);
        if (!editingPackage) setCreateDraft(null);
        fetchPackages();
      }
    } catch (err) {
      setErrors({ api: err.response?.data?.message || 'Failed to save package' });
    } finally {
      setSubmitLoading(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setDeleteLoading(true);
    try {
      const res = await deletePackage(deleteTarget._id);
      if (res.success) {
        setDeleteTarget(null);
        fetchPackages();
      }
    } catch (err) {
      notify(err.response?.data?.message || 'Failed to delete package');
    } finally {
      setDeleteLoading(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Test Packages Setup"
        subtitle={isV2 ? 'Health check-ups: several tests together at a discounted price.' : 'Combine individual tests into discounted custom health profiles'}
        action={
          <Button variant="primary" onClick={handleOpenCreate}>
            <Plus size={16} /> {isV2 ? 'New package' : 'Create Package'}
          </Button>
        }
      />

      <AdvancedFilterBar
        showSearchButton={false}
        showClearButton={!!(search || statusFilter)}
        onClear={() => { setSearch(''); setStatusFilter(''); pg.reset(); }}
        values={{ search, status: statusFilter }}
        onChange={(key, value) => {
          pg.reset();
          if (key === 'search') setSearch(value);
          else if (key === 'status') setStatusFilter(value);
        }}
        fields={[
          { key: 'search', label: 'Search', type: 'text', size: 'lg', placeholder: 'Search packages…' },
          { key: 'status', label: 'Status', type: 'select', options: STATUS_OPTIONS, placeholder: 'All statuses' }
        ]}
      />

      <DataTable
        headers={isV2 ? ['Package', 'Tests in it', 'Price', 'For', 'Status', ''] : ['Package Name', 'Included Tests', 'Price', 'Applicable Gender', 'Status', 'Actions']}
        data={pg.paged}
        loading={loading}
        emptyMessage="No test packages defined in the system."
        pagination={{
          total: pg.total,
          page: pg.page,
          limit: pg.limit,
          pages: pg.pages,
          onPageChange: pg.goToPage,
          onLimitChange: pg.setLimit,
        }}
        renderRow={(pkg) => isV2 ? (() => {
          const list = [...new Map((pkg.includedTests || []).map((x) => [String(x?._id || x), x])).values()].filter((x) => x && x.name);
          const sepPrice = list.reduce((sum, t) => sum + (Number(t.price) || 0), 0);
          return (
          <tr key={pkg._id}>
            <td><button type="button" className="ls-link" onClick={() => handleOpenEdit(pkg)}>{pkg.name}</button>{pkg.description ? <div className="muted">{pkg.description}</div> : null}</td>
            <td>
              <div className="ls-included"><b>{list.length} test{list.length === 1 ? '' : 's'}</b>{list.length ? ': ' : ''}{list.slice(0, 4).map((t) => t.name).join(', ')}{list.length > 4 ? ` and ${list.length - 4} more` : ''}</div>
            </td>
            <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
              <div className="strong">{formatCurrency(pkg.price)}</div>
              {sepPrice > Number(pkg.price) ? <div className="muted">{formatCurrency(sepPrice)} separately</div> : null}
            </td>
            <td>{pkg.gender === 'All' || !pkg.gender ? 'Everyone' : pkg.gender}</td>
            <td><StatusBadge status={pkg.status} /></td>
            <td>
              <div className="ls-actions">
                <Button variant="secondary" size="sm" onClick={() => handleOpenEdit(pkg)}>Edit</Button>
                <RowMenu items={[{ label: 'Delete package', danger: true, onClick: () => setDeleteTarget(pkg) }]} />
              </div>
            </td>
          </tr>
          );
        })() : (
          <tr key={pkg._id}>
            <td style={{ fontWeight: '600' }}>{pkg.name}</td>
            <td>
              <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                {pkg.includedTests?.map(t => (
                  <span key={t._id} style={{ fontSize: '0.75rem', backgroundColor: '#f1f5f9', padding: '2px 6px', borderRadius: '4px' }}>
                    {t.code}
                  </span>
                ))}
              </div>
            </td>
            <td style={{ fontWeight: '600', color: 'var(--primary-color)' }}>
              {formatCurrency(pkg.price)}
            </td>
            <td>{pkg.gender}</td>
            <td>
              <StatusBadge status={pkg.status} />
            </td>
            <td>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  className="btn btn-secondary"
                  style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                  onClick={() => handleOpenEdit(pkg)}
                >
                  <Edit2 size={14} />
                </button>
                <button
                  className="btn btn-danger"
                  style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                  onClick={() => setDeleteTarget(pkg)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </td>
          </tr>
        )}
      />

      {/* Package Creation Modal */}
      <Modal
        isOpen={formOpen}
        onClose={closeForm}
        variant="drawer"
        title={isV2 ? (editingPackage ? `Edit ${editingPackage.name}` : 'New package') : editingPackage ? 'Edit Package details' : 'Build Custom Test Package'}
        footer={
          <>
            <Button variant="secondary" onClick={closeForm} disabled={submitLoading}>
              Cancel
            </Button>
            <Button variant="primary" onClick={handleFormSubmit} loading={submitLoading}>
              Save package
            </Button>
          </>
        }
      >
        <form onSubmit={handleFormSubmit} className="modal-form">
          {errors.api && <div className="form-error">{errors.api}</div>}
          
          <Input
            label="Package Name"
            name="name"
            value={formData.name}
            onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
            error={errors.name}
            placeholder="e.g. Full Body Checkup"
            required
          />

          <div style={{ display: 'flex', gap: '16px' }}>
            <Input
              label="Package Cost Price"
              name="price"
              type="number"
              value={formData.price}
              onChange={(e) => setFormData(prev => ({ ...prev, price: e.target.value }))}
              error={errors.price}
              required
              style={{ flex: 1 }}
            />
            <Select
              label="Gender Restriction"
              name="gender"
              value={formData.gender}
              onChange={(e) => setFormData(prev => ({ ...prev, gender: e.target.value }))}
              options={[
                { value: 'All', label: 'All Genders' },
                { value: 'Male', label: 'Male Only' },
                { value: 'Female', label: 'Female Only' }
              ]}
              required
              style={{ flex: 1 }}
            />
          </div>

          {isV2 ? (
            <TestChecklist tests={tests} selected={formData.includedTests} onToggle={handleTestCheckboxChange} onSetMany={setManyTests} groups={pickGroups} error={errors.includedTests} price={formData.price} />
          ) : (
          <>
          {/* Checklist of tests — Phase 12 combobox quick-add + legacy checklist */}
          <div className="form-group">
            <label className="form-label" htmlFor="pkg-add-group">Add a whole panel or package (e.g. CBC)</label>
            <select id="pkg-add-group" className="form-control" value="" onChange={(e) => {
              const g = pickGroups.find((x) => `${x.kind}:${x._id}` === e.target.value);
              if (g) setManyTests(g.testIds, true);
            }}>
              <option value="">Choose a panel or package to add its tests...</option>
              {pickGroups.map((g) => <option key={`${g.kind}:${g._id}`} value={`${g.kind}:${g._id}`}>{g.kind}: {g.name} ({g.testIds.length} tests)</option>)}
            </select>
          </div>
          <div className="form-group">
            <TestCombobox
              label="Quick add test to package"
              placeholder="Type to find and add a test…"
              onSelect={(t) => setFormData(prev => (
                prev.includedTests.includes(t._id) ? prev : { ...prev, includedTests: [...prev.includedTests, t._id] }
              ))}
            />
          </div>
          <div className="form-group">
            <label className="form-label" style={{ marginBottom: '8px' }}>
              Select Tests to Include {errors.includedTests && <span className="form-error"> - {errors.includedTests}</span>}
            </label>
            <div style={{ border: '1px solid var(--border-color)', borderRadius: 'var(--border-radius-sm)', maxHeight: '180px', overflowY: 'auto', padding: '8px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              {tests.map(test => (
                <label key={test._id} style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.825rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={formData.includedTests.includes(test._id)}
                    onChange={() => handleTestCheckboxChange(test._id)}
                  />
                  <span>{test.name} ({test.code})</span>
                </label>
              ))}
            </div>
          </div>
          </>
          )}

          <Input
            label="Brief Description"
            name="description"
            value={formData.description}
            onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
          />

          <Select
            label="Package Status"
            name="status"
            value={formData.status}
            onChange={(e) => setFormData(prev => ({ ...prev, status: e.target.value }))}
            options={[
              { value: 'Active', label: 'Active' },
              { value: 'Inactive', label: 'Inactive' }
            ]}
            required
          />

        </form>
      </Modal>

      {/* Delete Confirmation */}
      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteConfirm}
        loading={deleteLoading}
        title="Delete Test Package?"
        message={`Are you sure you want to permanently delete the custom package ${deleteTarget?.name}?`}
      />
    </div>
  );
};

export default TestPackages;
