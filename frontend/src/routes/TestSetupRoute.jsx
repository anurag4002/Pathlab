import React from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import useAuth from '../hooks/useAuth';
import { canManageTestSetup } from '../utils/permissions';

// Test setup screens (tests, normal ranges, packages, panels, categories,
// rate list, rate revision): Admin, or an Employee whose testSetup tick is
// not switched off. Everyone else gets the same redirect as RoleRoute.
const TestSetupRoute = () => {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!canManageTestSetup(user)) {
    if (user?.role === 'Referrer') return <Navigate to="/referrer" replace />;
    return <Navigate to="/dashboard" replace />;
  }
  return <Outlet />;
};

export default TestSetupRoute;
