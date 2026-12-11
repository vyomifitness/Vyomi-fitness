-- VR 360° walkthrough booking form (QR code → public form → admin dashboard)
-- Fields: Name, Mobile Number, Date, Time Slot ('10:00 AM – 1:00 PM' | '2:00 PM – 6:00 PM')

CREATE TABLE IF NOT EXISTS public.vr_walkthrough_leads (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name       TEXT NOT NULL,
  phone           TEXT NOT NULL,
  preferred_date  DATE NOT NULL,
  preferred_time  TEXT NOT NULL
                  CHECK (preferred_time IN ('10:00 AM – 1:00 PM', '2:00 PM – 6:00 PM')),
  consent         BOOLEAN NOT NULL DEFAULT true,
  status          TEXT NOT NULL DEFAULT 'NEW'
                  CHECK (status IN ('NEW', 'CONTACTED', 'COMPLETED', 'NOT_INTERESTED')),
  staff_notes     TEXT,
  source          TEXT NOT NULL DEFAULT 'qr',
  user_agent      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS vr_walkthrough_leads_created_idx ON public.vr_walkthrough_leads (created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS vr_walkthrough_leads_phone_key ON public.vr_walkthrough_leads (phone);
CREATE INDEX IF NOT EXISTS vr_walkthrough_leads_status_idx  ON public.vr_walkthrough_leads (status);

-- Only the server (service role) reads or writes this table; the public form goes through the API.
ALTER TABLE public.vr_walkthrough_leads ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
