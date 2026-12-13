-- Offer letters are sent by email AND WhatsApp: per-channel delivery columns.
-- Already run in production (Supabase → SQL Editor). Safe to run again.

ALTER TABLE public.offer_letters
  ADD COLUMN IF NOT EXISTS email_sent_at       TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS whatsapp_sent_at    TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS whatsapp_message_id TEXT;

ALTER TABLE public.offer_letters ALTER COLUMN email SET NOT NULL;

COMMENT ON COLUMN public.offer_letters.message_id IS 'Gmail message id of the last successful email';

NOTIFY pgrst, 'reload schema';
