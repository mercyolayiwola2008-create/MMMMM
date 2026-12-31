/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { AssistantWidget } from './components/AssistantWidget';
import { AccessPendingView, SignInView } from './components/AuthGate';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SidebarLayout } from './components/SidebarLayout';
import { ToastBanner, type ToastMessage } from './components/ui';
import {
  ensureDefaultSections,
  resolveOrCreateUserRole,
  syncPendingStaffCosts,
} from './lib/db';
import { auth, friendlyErrorMessage, googleProvider, testConnection } from './lib/firebase';
import type { NavPage, RoleRecord, SectionRecord } from './lib/types';
import { DashboardPage } from './pages/DashboardPage';
import { ExpensesPage } from './pages/ExpensesPage';
import { ExpiryPage } from './pages/ExpiryPage';
import { ImportPage } from './pages/ImportPage';
import { InventoryPage } from './pages/InventoryPage';
import { PricingPage } from './pages/PricingPage';
import { PurchasesPage } from './pages/PurchasesPage';
import { ReorderPage } from './pages/ReorderPage';
import { ReportsPage } from './pages/ReportsPage';
import { SalesPage } from './pages/SalesPage';
import { SettingsPage } from './pages/SettingsPage';

function StoreShell() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userRole, setUserRole] = useState<RoleRecord | null>(null);
  const [accessDeniedEmail, setAccessDeniedEmail] = useState<string | null>(null);
  const [signInLoading, setSignInLoading] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);

  const [activePage, setActivePage] = useState<NavPage>('dashboard');
  const [sections, setSections] = useState<SectionRecord[]>([]);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const showToast = useCallback((msg: Omit<ToastMessage, 'id'>) => {
    setToast({ ...msg, id: String(Date.now() + Math.random()) });
  }, []);

  const bumpRefresh = useCallback(() => {
    setRefreshKey((k) => k + 1);
  }, []);

  const loadRoleAndBootstrap = useCallback(async (user: User) => {
    setAccessDeniedEmail(null);
    setSignInError(null);
    try {
      const role = await resolveOrCreateUserRole({
        uid: user.uid,
        email: user.email || '',
        displayName: user.displayName || user.email?.split('@')[0] || 'User',
      });
      if (!role) {
        setUserRole(null);
        setAccessDeniedEmail(user.email || 'Unknown email');
        return;
      }
      setUserRole(role);

      const secs = await ensureDefaultSections(role.role === 'owner');
      setSections(secs);

      // Silently calculate COGS & profit for any staff-created sales or write-offs
      if (role.role === 'owner') {
        const synced = await syncPendingStaffCosts();
        if (synced > 0) bumpRefresh();
      }
    } catch (err) {
      setSignInError(friendlyErrorMessage(err));
      setUserRole(null);
    }
  }, [bumpRefresh]);

  useEffect(() => {
    void testConnection();
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        await loadRoleAndBootstrap(user);
      } else {
        setUserRole(null);
        setAccessDeniedEmail(null);
      }
      setAuthReady(true);
    });
    return unsub;
  }, [loadRoleAndBootstrap]);

  const handleSignIn = async () => {
    setSignInLoading(true);
    setSignInError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sign in.';
      if (!msg.includes('popup-closed-by-user')) {
        setSignInError(friendlyErrorMessage(err));
      }
    } finally {
      setSignInLoading(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setUserRole(null);
    setActivePage('dashboard');
  };

  const handleReloadSections = async () => {
    if (!userRole) return;
    try {
      const secs = await ensureDefaultSections(userRole.role === 'owner');
      setSections(secs);
    } catch {
      // ignore
    }
    bumpRefresh();
  };

  // Prevent staff from navigating to owner-only pages
  const safePage: NavPage =
    userRole?.role !== 'owner' &&
    ['pricing', 'expenses', 'reports', 'import', 'settings'].includes(activePage)
      ? 'dashboard'
      : activePage;

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#FFE5D4] flex items-center justify-center p-6">
        <div className="soft-card px-8 py-7 flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-[#F4A27A] flex items-center justify-center font-extrabold text-[#1A1614]">
            M
          </div>
          <span className="text-sm font-semibold text-[#1A1614]">Loading M.Pharm Store…</span>
        </div>
      </div>
    );
  }

  if (!firebaseUser) {
    return <SignInView loading={signInLoading} error={signInError} onSignIn={() => void handleSignIn()} />;
  }

  if (accessDeniedEmail || !userRole) {
    return (
      <AccessPendingView
        email={accessDeniedEmail || firebaseUser.email || ''}
        onSignOut={() => void handleSignOut()}
        onRetry={() => void loadRoleAndBootstrap(firebaseUser)}
      />
    );
  }

  return (
    <SidebarLayout
      activePage={safePage}
      onNavigate={setActivePage}
      userRole={userRole}
      onSignOut={() => void handleSignOut()}
    >
      {safePage === 'dashboard' && (
        <DashboardPage
          userRole={userRole}
          onNavigate={setActivePage}
          onToast={showToast}
          refreshKey={refreshKey}
        />
      )}
      {safePage === 'inventory' && (
        <InventoryPage
          userRole={userRole}
          sections={sections}
          onToast={showToast}
          onGoToImport={() => setActivePage('import')}
          refreshKey={refreshKey}
        />
      )}
      {safePage === 'sales' && (
        <SalesPage
          userRole={userRole}
          onToast={showToast}
          onSaleCompleted={bumpRefresh}
        />
      )}
      {safePage === 'purchases' && (
        <PurchasesPage
          userRole={userRole}
          onToast={showToast}
          onDataChanged={bumpRefresh}
        />
      )}
      {safePage === 'expiry' && (
        <ExpiryPage userRole={userRole} onToast={showToast} refreshKey={refreshKey} />
      )}
      {safePage === 'reorder' && (
        <ReorderPage userRole={userRole} onToast={showToast} refreshKey={refreshKey} />
      )}
      {safePage === 'pricing' && userRole.role === 'owner' && (
        <PricingPage
          userRole={userRole}
          onToast={showToast}
          onDataChanged={bumpRefresh}
          refreshKey={refreshKey}
        />
      )}
      {safePage === 'expenses' && userRole.role === 'owner' && (
        <ExpensesPage
          userRole={userRole}
          onToast={showToast}
          onDataChanged={bumpRefresh}
        />
      )}
      {safePage === 'reports' && userRole.role === 'owner' && (
        <ReportsPage onToast={showToast} refreshKey={refreshKey} />
      )}
      {safePage === 'import' && userRole.role === 'owner' && (
        <ImportPage
          userRole={userRole}
          onToast={showToast}
          onDataChanged={() => void handleReloadSections()}
        />
      )}
      {safePage === 'settings' && userRole.role === 'owner' && (
        <SettingsPage
          userRole={userRole}
          onToast={showToast}
          onSettingsChanged={() => void handleReloadSections()}
        />
      )}

      <AssistantWidget userRole={userRole} />
      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
    </SidebarLayout>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <StoreShell />
    </ErrorBoundary>
  );
}
