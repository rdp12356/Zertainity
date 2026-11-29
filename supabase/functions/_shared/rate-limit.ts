/**
 * Distributed rate limiting via Supabase PostgreSQL RPC with explicit
 * resource-specific failure policies and trusted-proxy IP extraction.
 *
 * Security Policy:
 *  - Sensitive / privileged / cost-bearing resources FAIL CLOSED (`503`)
 *    whenever PostgreSQL rate-limit verification cannot complete.
 *  - Public, low-risk interactive endpoints (`support-chat`, `explain-analysis`)
 *    use an explicit per-isolate emergency sliding-window fallback when the DB
 *    is unavailable, preserving student help availability while still capping
 *    per-isolate request floods.
 */

import { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.39.3';

export type RateLimitFailureMode = 'closed' | 'emergency_fallback';

export interface RateLimitDecision {
  allowed: boolean;
  statusCode: 200 | 429 | 503;
  error?: string;
  mode: 'distributed' | 'emergency_fallback' | 'fail_closed';
}

export const RESOURCE_FAILURE_POLICY: Record<string, RateLimitFailureMode> = {
  'test-email-sender': 'closed',
  'generate-pdf': 'closed',
  'delete-own-account': 'closed',
  'consume-impersonation': 'closed',
  'create-impersonation': 'closed',
  'delete-user': 'closed',
  'invite-user': 'closed',
  'resend-invite': 'closed',
  'update-user-role': 'closed',
  'suspend-user': 'closed',
  'unsuspend-user': 'closed',
  'send-notification': 'closed',
  'export-users': 'closed',
  'list-users': 'closed',
  'update-user-profile': 'closed',
  'check-admin-exists': 'emergency_fallback',
  'support-chat': 'emergency_fallback',
  'explain-analysis': 'emergency_fallback',
};

const emergencyBuckets = new Map<string, number[]>();

function checkEmergencyFallback(
  key: string,
  resource: string,
  maxRequests: number,
  windowSecs: number,
): boolean {
  const bucketKey = `${resource}:${key}`;
  const now = Date.now();
  const windowMs = windowSecs * 1000;
  const recent = (emergencyBuckets.get(bucketKey) ?? []).filter((t) => now - t < windowMs);

  if (recent.length >= maxRequests) {
    emergencyBuckets.set(bucketKey, recent);
    return false;
  }

  recent.push(now);
  emergencyBuckets.set(bucketKey, recent);

  if (emergencyBuckets.size > 5_000) {
    for (const [k, v] of emergencyBuckets) {
      if (v.every((t) => now - t >= windowMs)) emergencyBuckets.delete(k);
    }
  }
  return true;
}

/**
 * Extracts the best available client IP without trusting client-spoofable
 * leftmost `X-Forwarded-For` values.
 *
 * Trust order:
 *  1. `cf-connecting-ip` (set authoritatively by Cloudflare edge proxy)
 *  2. `x-real-ip` (set by single-hop reverse proxy / gateway)
 *  3. Rightmost IP in `x-forwarded-for` (appended by the immediate trusted proxy,
 *     never leftmost which any external client can forge).
 */
export function getTrustedClientIp(req: Request): string {
  const isPlausibleIp = (v: string) =>
    /^(?:\d{1,3}\.){3}\d{1,3}$/.test(v) || (v.includes(':') && /^[0-9a-fA-F:]{2,45}$/.test(v));

  const cfIp = req.headers.get('cf-connecting-ip')?.trim();
  if (cfIp && isPlausibleIp(cfIp)) return cfIp;

  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp && isPlausibleIp(realIp)) return realIp;

  const xff = req.headers.get('x-forwarded-for');
  if (xff) {
    const hops = xff.split(',').map((h) => h.trim()).filter(Boolean);
    const rightmost = hops.at(-1);
    if (rightmost && isPlausibleIp(rightmost)) return rightmost;
  }

  return 'unknown';
}

export async function checkRateLimit(
  supabaseAdmin: SupabaseClient,
  key: string,
  resource: string,
  maxRequests: number,
  windowSecs: number,
): Promise<RateLimitDecision> {
  // Default unknown resources to fail CLOSED for defense in depth
  const failureMode: RateLimitFailureMode = RESOURCE_FAILURE_POLICY[resource] ?? 'closed';

  try {
    const { data, error } = await supabaseAdmin.rpc('check_rate_limit', {
      _key: key,
      _resource: resource,
      _max_requests: maxRequests,
      _window_secs: windowSecs,
    });

    if (error || typeof data !== 'boolean') {
      console.error(
        `[rate-limit] DB verification failed for ${resource} (policy=${failureMode}):`,
        error?.message ?? `unexpected response type (${typeof data})`,
      );
      if (failureMode === 'emergency_fallback') {
        const fallbackAllowed = checkEmergencyFallback(key, resource, maxRequests, windowSecs);
        return fallbackAllowed
          ? { allowed: true, statusCode: 200, mode: 'emergency_fallback' }
          : {
              allowed: false,
              statusCode: 429,
              error: 'Too many requests. Please try again later.',
              mode: 'emergency_fallback',
            };
      }
      return {
        allowed: false,
        statusCode: 503,
        error: 'Rate limit service unavailable. Please try again shortly.',
        mode: 'fail_closed',
      };
    }

    if (!data) {
      return {
        allowed: false,
        statusCode: 429,
        error: 'Rate limit exceeded. Please try again later.',
        mode: 'distributed',
      };
    }

    return { allowed: true, statusCode: 200, mode: 'distributed' };
  } catch (err) {
    console.error(`[rate-limit] Exception verifying ${resource} (policy=${failureMode}):`, err);
    if (failureMode === 'emergency_fallback') {
      const fallbackAllowed = checkEmergencyFallback(key, resource, maxRequests, windowSecs);
      return fallbackAllowed
        ? { allowed: true, statusCode: 200, mode: 'emergency_fallback' }
        : {
            allowed: false,
            statusCode: 429,
            error: 'Too many requests. Please try again later.',
            mode: 'emergency_fallback',
          };
    }
    return {
      allowed: false,
      statusCode: 503,
      error: 'Rate limit service unavailable. Please try again shortly.',
      mode: 'fail_closed',
    };
  }
}
