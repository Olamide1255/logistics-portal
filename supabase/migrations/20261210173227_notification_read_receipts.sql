-- Per-user notification acknowledgements. The notification itself remains shared
-- with its tenant/role audience; only the read receipt belongs to one employee.
CREATE TABLE public.notification_reads (
  notification_id uuid NOT NULL
    REFERENCES public.notifications(id) ON DELETE CASCADE,
  user_id uuid NOT NULL
    REFERENCES auth.users(id) ON DELETE CASCADE,
  read_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notification_reads_pkey PRIMARY KEY (notification_id, user_id)
);

CREATE INDEX notification_reads_user_id_idx
  ON public.notification_reads (user_id, notification_id);

ALTER TABLE public.notification_reads ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.notification_reads FROM anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.notification_reads TO authenticated;

CREATE POLICY notification_reads_select_own
ON public.notification_reads
FOR SELECT
TO authenticated
USING (
  user_id = (SELECT auth.uid())
  AND EXISTS (
    SELECT 1
    FROM public.notifications n
    WHERE n.id = notification_id
  )
);

CREATE POLICY notification_reads_insert_own
ON public.notification_reads
FOR INSERT
TO authenticated
WITH CHECK (
  user_id = (SELECT auth.uid())
  AND EXISTS (
    SELECT 1
    FROM public.notifications n
    WHERE n.id = notification_id
  )
);
