-- Retire the historical automatic owner grants that are no longer authorized.
-- The preceding guard rejects this migration if a legacy identity still holds
-- an active owner role; reconcile that account separately before retrying.
DELETE FROM public.admin_email_entitlements
WHERE role = 'owner'::public.app_role
  AND email IN ('admin@zertainity.in', 'viney.ragesh@zertainity.in');
