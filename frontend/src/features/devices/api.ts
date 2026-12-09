import { useMutation, useQueryClient } from '@tanstack/react-query';
import { http, unwrap } from '../../shared/api/client';
import type { Schemas } from '../../shared/api/types';

export type Catalog = Schemas['Catalog'];
export type DeviceRow = Schemas['DeviceRow'];
export type BorrowingRow = Schemas['BorrowingRow'];
export type ProjectRef = Schemas['ProjectRef'];
export type CatalogKind = 'types' | 'paper-sizes' | 'projects';
export type BorrowingAction = 'accept' | 'reject' | 'hand-over' | 'return' | 'cancel';

export const catalogQuery = { queryKey: ['devices', 'catalog'] as const, queryFn: () => unwrap(http.GET('/api/v1/devices/catalog')) };
export const devicesQuery = { queryKey: ['devices', 'list'] as const, queryFn: () => unwrap(http.GET('/api/v1/devices')) };
export const borrowingsQuery = (statuses: string[]) => ({
  queryKey: ['devices', 'borrowings', statuses] as const,
  queryFn: () => unwrap(http.GET('/api/v1/devices/borrowings', { params: { query: statuses.length ? { status: statuses.join(',') } : {} } })),
});

/** Every write of the Devices area refreshes all its lists. */
function useDevicesWrite<T, R>(fn: (v: T) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ['devices'] }) });
}

export const useSaveDevice = () => useDevicesWrite((v: { id?: number; body: Schemas['DeviceIn'] }) =>
  v.id ? unwrap(http.PUT('/api/v1/devices/{id}', { params: { path: { id: v.id } }, body: v.body }))
    : unwrap(http.POST('/api/v1/devices', { body: v.body })));

export const useHideDevice = () => useDevicesWrite((id: number) => unwrap(http.DELETE('/api/v1/devices/{id}', { params: { path: { id } } })));

export const useSaveCatalogItem = () => useDevicesWrite((v: { kind: CatalogKind; id?: number; name: string; typeKind?: Schemas['TypeIn']['kind'] }) => {
  if (v.kind === 'types') {
    const body = { name: v.name, kind: v.typeKind ?? 'other' };
    return v.id ? unwrap(http.PUT('/api/v1/devices/catalog/types/{id}', { params: { path: { id: v.id } }, body }))
      : unwrap(http.POST('/api/v1/devices/catalog/types', { body }));
  }
  if (v.kind === 'paper-sizes') {
    return v.id ? unwrap(http.PUT('/api/v1/devices/catalog/paper-sizes/{id}', { params: { path: { id: v.id } }, body: { name: v.name } }))
      : unwrap(http.POST('/api/v1/devices/catalog/paper-sizes', { body: { name: v.name } }));
  }
  return v.id ? unwrap(http.PUT('/api/v1/devices/catalog/projects/{id}', { params: { path: { id: v.id } }, body: { name: v.name } }))
    : unwrap(http.POST('/api/v1/devices/catalog/projects', { body: { name: v.name } }));
});

export const useDeleteCatalogItem = () => useDevicesWrite((v: { kind: CatalogKind; id: number }) => {
  const params = { params: { path: { id: v.id } } };
  if (v.kind === 'types') return unwrap(http.DELETE('/api/v1/devices/catalog/types/{id}', params));
  if (v.kind === 'paper-sizes') return unwrap(http.DELETE('/api/v1/devices/catalog/paper-sizes/{id}', params));
  return unwrap(http.DELETE('/api/v1/devices/catalog/projects/{id}', params));
});

export const useRequestBorrowing = () => useDevicesWrite((body: Schemas['BorrowingIn']) => unwrap(http.POST('/api/v1/devices/borrowings', { body })));

export const useBorrowingAction = () => useDevicesWrite((v: { id: number; action: BorrowingAction }) =>
  unwrap(http.POST('/api/v1/devices/borrowings/{id}/{action}', { params: { path: { id: v.id, action: v.action } } })));
