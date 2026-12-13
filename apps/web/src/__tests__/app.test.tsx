import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { AppRoutes, Providers } from '../App';

beforeAll(() => {
  // Recharts necessita ResizeObserver, que jsdom no implementa
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

function renderAt(path: string) {
  return render(<MemoryRouter initialEntries={[path]}><Providers><AppRoutes /></Providers></MemoryRouter>);
}

describe('aplicació', () => {
  it('demana iniciar sessió i, com a administrador, mostra el dashboard', async () => {
    sessionStorage.clear();
    renderAt('/');
    await userEvent.click(await screen.findByRole('button', { name: /Administrador/ }));
    expect(await screen.findByRole('heading', { name: 'Inici' })).toBeInTheDocument();
    expect(screen.getByText('Pendent de cobrament')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Configuració/ })).toBeInTheDocument();
  });

  it('el rol de consulta no veu la configuració ni pot crear factures', async () => {
    sessionStorage.clear();
    renderAt('/');
    await userEvent.click(await screen.findByRole('button', { name: /Consulta/ }));
    await screen.findByRole('heading', { name: 'Inici' });
    expect(screen.queryByRole('link', { name: /Configuració/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Nova factura/ })).not.toBeInTheDocument();
  });

  it('el formulari de client rebutja un NIF amb el dígit de control incorrecte', async () => {
    sessionStorage.setItem('vf-session', JSON.stringify({ userId: 'demo-admin', email: 'a@b.c', name: 'Admin', role: 'admin', demo: true }));
    renderAt('/clients');
    await userEvent.click(await screen.findByRole('button', { name: /Nou client/ }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('NIF / CIF'), 'B12345675');
    await userEvent.type(within(dialog).getByLabelText('Raó social'), 'Prova SL');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Desar' }));
    expect(await within(dialog).findByText(/NIF no vàlid/)).toBeInTheDocument();
  });

  it('bloqueja l\'emissió d\'una factura sense client i explica per què', async () => {
    sessionStorage.setItem('vf-session', JSON.stringify({ userId: 'demo-admin', email: 'a@b.c', name: 'Admin', role: 'admin', demo: true }));
    renderAt('/factures/nova?tipus=invoice');
    expect(await screen.findByText(/Una factura completa necessita un client/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Emetre/ })).toBeDisabled();
  });
});
