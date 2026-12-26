-- =====================================================================
-- 015 · Plantillas creadas y aprobadas desde el ERP (2026-12-26) · Madison OK
--
-- Caso real: para que Antuanet escriba primero a la lista del Instituto
-- Neumann hace falta una plantilla aprobada por Meta. Antes había que
-- crearla a mano en Twilio y copiar el HX. Ahora /campaigns la crea en
-- Twilio (Content API), la envía a aprobación y consulta su estado.
-- Aquí queda ese estado: pending | approved | rejected | paused | disabled.
-- Una plantilla solo se puede usar en campaña cuando está approved.
-- =====================================================================
ALTER TABLE public.whatsapp_templates ADD COLUMN IF NOT EXISTS approval_status text;
ALTER TABLE public.whatsapp_templates ADD COLUMN IF NOT EXISTS approval_reason text;
ALTER TABLE public.whatsapp_templates ADD COLUMN IF NOT EXISTS approval_checked_at timestamptz;

SELECT 'whatsapp_templates.approval_*', count(*) = 3
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'whatsapp_templates'
  AND column_name IN ('approval_status','approval_reason','approval_checked_at');
