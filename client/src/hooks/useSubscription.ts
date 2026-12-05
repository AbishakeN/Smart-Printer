import { useQuery } from '@tanstack/react-query';
import type { UserSubscription } from '@smartprint/shared';
import { useAuth } from './useAuth';
import { apiFetch } from '@/lib/api';

interface CurrentSubscriptionResponse {
  hasAccess: boolean;
  subscription: UserSubscription | null;
  activeSubscription: UserSubscription | null;
  latestSubscription: UserSubscription | null;
}

export function useSubscription() {
  const { user, loading: authLoading } = useAuth();

  const query = useQuery({
    queryKey: ['my-subscription', user?.id ?? null],
    queryFn: () => apiFetch<CurrentSubscriptionResponse>('/subscriptions/current'),
    enabled: !authLoading && Boolean(user),
    staleTime: 15_000,
  });

  return {
    hasAccess: Boolean(query.data?.hasAccess),
    subscription: query.data?.subscription ?? null,
    activeSubscription: query.data?.activeSubscription ?? null,
    latestSubscription: query.data?.latestSubscription ?? null,
    isLoading: authLoading || (Boolean(user) && query.isLoading),
    refetch: query.refetch,
  };
}
