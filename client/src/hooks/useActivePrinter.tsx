import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Printer } from '@smartprint/shared';
import { useAuth } from '@/hooks/useAuth';
import { apiFetch } from '@/lib/api';
import {
  disconnectBluetoothDevice,
  disconnectUsbDevice,
  subscribeHardwareConnectionState,
} from '@/lib/liveHardwarePrinters';

interface ActivePrinterContextValue {
  printers: Printer[];
  activePrinter: Printer | null;
  loading: boolean;
  setActivePrinter: (printer: Printer) => Promise<void>;
  disconnectActivePrinter: (targetPrinter?: Printer) => Promise<void>;
  refreshPrinters: () => Promise<void>;
}

const ActivePrinterContext = createContext<ActivePrinterContextValue | undefined>(undefined);

const ACTIVE_PRINTER_STORAGE_KEY = 'expressprint_active_printer_id';

export function ActivePrinterProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const shopId = user?.shopId || '';
  const [, setHardwareTick] = useState(0);

  useEffect(() => {
    return subscribeHardwareConnectionState(() => setHardwareTick((t) => t + 1));
  }, []);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['printers', shopId, user?.id ?? null],
    queryFn: () => apiFetch<{ printers: Printer[] }>(`/printers/${shopId}`),
    enabled: Boolean(shopId && ['super_admin', 'admin', 'staff'].includes(user?.role || '')),
    refetchInterval: 12000,
  });

  const printers = data?.printers ?? [];

  const activePrinter = useMemo(() => {
    const onlineHardware = printers.filter(
      (p) => p.status === 'online' && p.connection_type !== 'virtual_pdf'
    );
    if (onlineHardware.length === 0) return null;
    const savedId = localStorage.getItem(ACTIVE_PRINTER_STORAGE_KEY);
    return (
      onlineHardware.find((p) => p.is_default) ??
      (savedId ? onlineHardware.find((p) => p.id === savedId) : undefined) ??
      onlineHardware[0] ??
      null
    );
  }, [printers]);

  const setActivePrinter = useCallback(
    async (printer: Printer) => {
      if (!shopId) return;
      await apiFetch(`/printers/${shopId}/${printer.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_default: true, status: 'online' }),
      });
      localStorage.setItem(ACTIVE_PRINTER_STORAGE_KEY, printer.id);
      await refetch();
    },
    [refetch, shopId]
  );

  const disconnectActivePrinter = useCallback(
    async (targetPrinter?: Printer) => {
      const target = targetPrinter ?? activePrinter;
      if (!shopId || !target) return;

      if (target.connection_type === 'bluetooth') {
        disconnectBluetoothDevice(target.system_printer_name || target.name);
      } else if (target.connection_type === 'usb') {
        await disconnectUsbDevice(target.system_printer_name || target.name);
      }

      await apiFetch(`/printers/${shopId}/${target.id}/disconnect`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      if (localStorage.getItem(ACTIVE_PRINTER_STORAGE_KEY) === target.id) {
        localStorage.removeItem(ACTIVE_PRINTER_STORAGE_KEY);
      }
      await refetch();
    },
    [activePrinter, refetch, shopId]
  );

  const refreshPrinters = useCallback(async () => {
    await refetch();
  }, [refetch]);

  return (
    <ActivePrinterContext.Provider
      value={{
        printers,
        activePrinter,
        loading: isLoading,
        setActivePrinter,
        disconnectActivePrinter,
        refreshPrinters,
      }}
    >
      {children}
    </ActivePrinterContext.Provider>
  );
}

export function useActivePrinter() {
  const ctx = useContext(ActivePrinterContext);
  if (!ctx) {
    throw new Error('useActivePrinter must be used inside ActivePrinterProvider');
  }
  return ctx;
}
