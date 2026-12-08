-- Website-visit leads: the 15-second popup on the public site (name + phone, verified by MiniMoth SMS OTP).
-- Run once in Supabase → SQL Editor.
-- Only verified numbers are ever written here (the API inserts after a successful OTP check),
-- and there is one row per phone number.

CREATE TABLE IF NOT EXISTS public.leads (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                  TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
  phone                 TEXT NOT NULL CHECK (phone ~ '^\+91[6-9][0-9]{9}$'),
  verified              BOOLEAN NOT NULL DEFAULT false,
  verification_provider TEXT,
  source                TEXT NOT NULL DEFAULT 'website_visit_popup',
  page_path             TEXT,
  status                TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW', 'CONTACTED', 'CONVERTED')),
  staff_notes           TEXT,
  verified_at           TIMESTAMPTZ,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS leads_phone_key      ON public.leads (phone);
CREATE INDEX        IF NOT EXISTS leads_created_at_idx ON public.leads (created_at DESC);
CREATE INDEX        IF NOT EXISTS leads_status_idx     ON public.leads (status);

-- No policies: public (anon) visitors can neither read nor write. Only the server's service role can.
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
