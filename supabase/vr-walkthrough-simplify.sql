-- Simplify existing vr_walkthrough_leads table to only Name, Mobile, Date, and Time Slot
-- Run once in Supabase → SQL Editor.

ALTER TABLE public.vr_walkthrough_leads
  DROP COLUMN IF EXISTS email,
  DROP COLUMN IF EXISTS age_group,
  DROP COLUMN IF EXISTS gender,
  DROP COLUMN IF EXISTS interested_plan,
  DROP COLUMN IF EXISTS fitness_goal,
  DROP COLUMN IF EXISTS heard_from,
  DROP COLUMN IF EXISTS message;

UPDATE public.vr_walkthrough_leads
SET preferred_date = COALESCE(preferred_date, CURRENT_DATE)
WHERE preferred_date IS NULL;

UPDATE public.vr_walkthrough_leads
SET preferred_time = '10:00 AM – 1:00 PM'
WHERE preferred_time IS NULL
   OR preferred_time NOT IN ('10:00 AM – 1:00 PM', '2:00 PM – 6:00 PM');

ALTER TABLE public.vr_walkthrough_leads
  ALTER COLUMN preferred_date SET NOT NULL,
  ALTER COLUMN preferred_time SET NOT NULL,
  DROP CONSTRAINT IF EXISTS vr_walkthrough_leads_preferred_time_check,
  ADD CONSTRAINT vr_walkthrough_leads_preferred_time_check
    CHECK (preferred_time IN ('10:00 AM – 1:00 PM', '2:00 PM – 6:00 PM'));

NOTIFY pgrst, 'reload schema';
