import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import { AuthProvider, useAuth } from './auth/AuthProvider';
import { AppLayout } from './components/layout/AppLayout';
import { CustomersPage } from './pages/CustomersPage';
import { DashboardPage } from './pages/DashboardPage';
import { DocumentRoute } from './pages/DocumentDetail';
import { DocumentsPage, SECTIONS } from './pages/DocumentsPage';
import { ExpensesPage } from './pages/ExpensesPage';
import { LoginPage } from './pages/LoginPage';
import { ProductsPage } from './pages/ProductsPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import { VerifactuPage } from './pages/VerifactuPage';

function RequireAuth({ children }: { children: ReactNode }) {
  const { session, loading } = useAuth();
  if (loading) return <p className="p-8 text-sm text-slate-500">Carregant…</p>;
  return session ? children : <Navigate to="/entrar" replace />;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/entrar" element={<LoginPage />} />
      <Route element={<RequireAuth><AppLayout /></RequireAuth>}>
        <Route index element={<DashboardPage />} />
        <Route path="factures" element={<DocumentsPage section={SECTIONS.invoices} />} />
        <Route path="factures/:id" element={<DocumentRoute section={SECTIONS.invoices} />} />
        <Route path="pressupostos" element={<DocumentsPage section={SECTIONS.quotes} />} />
        <Route path="pressupostos/:id" element={<DocumentRoute section={SECTIONS.quotes} />} />
        <Route path="albarans" element={<DocumentsPage section={SECTIONS.deliveryNotes} />} />
        <Route path="albarans/:id" element={<DocumentRoute section={SECTIONS.deliveryNotes} />} />
        <Route path="despeses" element={<ExpensesPage />} />
        <Route path="clients" element={<CustomersPage />} />
        <Route path="productes" element={<ProductsPage />} />
        <Route path="informes" element={<ReportsPage />} />
        <Route path="verifactu" element={<VerifactuPage />} />
        <Route path="configuracio" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export function Providers({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <AuthProvider>{children}</AuthProvider>
    </QueryClientProvider>
  );
}
