import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';

/**
 * Subscribes to live Supabase Realtime updates for a specific job or shop queue.
 * Automatically falls back cleanly to React Query refetch intervals if Realtime is offline.
 */
export function useRealtimeJob(jobId?: string, shopId?: string) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!supabase || (!jobId && !shopId)) return;

    const filter = jobId ? `id=eq.${jobId}` : `shop_id=eq.${shopId}`;
    const channel = supabase
      .channel(`print-jobs-${jobId || shopId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'print_jobs', filter },
        () => {
          if (jobId) queryClient.invalidateQueries({ queryKey: ['job', jobId] });
          if (shopId) queryClient.invalidateQueries({ queryKey: ['admin-jobs', shopId] });
          queryClient.invalidateQueries({ queryKey: ['my-jobs'] });
        }
      )
      .subscribe();

    return () => {
      supabase?.removeChannel(channel);
    };
  }, [jobId, shopId, queryClient]);
}
