import type { UserRole } from '@smartprint/shared';
import { getSupabaseAdmin } from '../config/supabase.js';

export async function recordAuditLog(params: {
  shopId: string | null;
  actorId: string | null;
  actorRole: UserRole | 'print_agent' | 'system';
  action: string;
  targetType: string;
  targetId?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
}): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('audit_logs').insert({
    shop_id: params.shopId,
    actor_id: params.actorId,
    actor_role: params.actorRole,
    action: params.action,
    target_type: params.targetType,
    target_id: params.targetId ?? null,
    details: params.details ?? {},
    ip_address: params.ipAddress ?? null,
  });
  if (error) {
    console.error('[AuditLog] Failed to insert audit log:', error.message);
  }
}
