import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { repo } from './index';
import type { DocumentKind } from './types';

export const useCompany = () => useQuery({ queryKey: ['company'], queryFn: () => repo.getCompany() });
export const useMembers = () => useQuery({ queryKey: ['members'], queryFn: () => repo.listMembers() });
export const useTaxRates = () => useQuery({ queryKey: ['taxRates'], queryFn: () => repo.listTaxRates() });
export const useSeries = () => useQuery({ queryKey: ['series'], queryFn: () => repo.listSeries() });
export const useBankAccounts = () => useQuery({ queryKey: ['bankAccounts'], queryFn: () => repo.listBankAccounts() });
export const useCustomers = () => useQuery({ queryKey: ['customers'], queryFn: () => repo.listCustomers() });
export const useProducts = () => useQuery({ queryKey: ['products'], queryFn: () => repo.listProducts() });
export const useDocuments = (kinds?: DocumentKind[]) =>
  useQuery({ queryKey: ['documents', kinds?.join(',') ?? 'all'], queryFn: () => repo.listDocuments(kinds) });
export const useDocument = (id: string | undefined) =>
  useQuery({ queryKey: ['document', id], queryFn: () => (id ? repo.getDocument(id) : null), enabled: !!id });
export const usePayments = (documentId?: string) =>
  useQuery({ queryKey: ['payments', documentId ?? 'all'], queryFn: () => repo.listPayments(documentId) });
export const useExpenses = () => useQuery({ queryKey: ['expenses'], queryFn: () => repo.listExpenses() });
export const useRecords = () => useQuery({ queryKey: ['records'], queryFn: () => repo.listRecords() });

/** Mutació que invalida totes les consultes en acabar (les dades són petites i locals). */
export function useAction<TArgs, TResult>(fn: (args: TArgs) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries() });
}
