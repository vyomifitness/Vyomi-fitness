-- Offer of Employment letters sent from Admin → Offer Letters.
-- Run once in Supabase → SQL Editor.
-- Every offer is saved here, whether the email went out (SENT) or not (FAILED). Failed ones can be resent.

CREATE TABLE IF NOT EXISTS public.offer_letters (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_ref        TEXT NOT NULL,                     -- VFC/HR/2026/001
  offer_date       DATE NOT NULL,                     -- date printed on the letter (India time)
  candidate_name   TEXT NOT NULL CHECK (char_length(candidate_name) BETWEEN 2 AND 120),
  email            TEXT NOT NULL,
  phone            TEXT NOT NULL,
  designation      TEXT NOT NULL,
  department       TEXT NOT NULL,
  monthly_salary   NUMERIC(12, 2) NOT NULL CHECK (monthly_salary > 0),
  date_of_joining  DATE NOT NULL,
  work_schedule    TEXT NOT NULL,
  probation_period TEXT NOT NULL,
  reporting_to     TEXT NOT NULL,
  signatory_name   TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'FAILED' CHECK (status IN ('SENT', 'FAILED')),
  error            TEXT,                              -- why the last send failed
  message_id       TEXT,                              -- Gmail message id of the last successful send
  send_attempts    INTEGER NOT NULL DEFAULT 0,
  sent_at          TIMESTAMPTZ,
  created_by       TEXT,                              -- staff member who created the offer
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS offer_letters_offer_ref_key   ON public.offer_letters (offer_ref);
CREATE INDEX        IF NOT EXISTS offer_letters_created_at_idx  ON public.offer_letters (created_at DESC);
CREATE INDEX        IF NOT EXISTS offer_letters_status_idx      ON public.offer_letters (status);

-- No policies: only the server's service role can read or write offer letters.
ALTER TABLE public.offer_letters ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
