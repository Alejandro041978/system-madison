-- =====================================================================
-- 016 · Pagos por Flywire con código único (2026-12-28) · Madison OK
--
-- Flujo real de la escuela: el cobro se hace en Flywire con un enlace fijo;
-- el ERP asigna a cada ficha un CÓDIGO ÚNICO (MOK-XXXXXX) que el estudiante
-- escribe como referencia al pagar. Después, el equipo exporta los cobros de
-- Flywire (CSV) y los importa en /leads/enrollments: el ERP casa cada cobro
-- con su ficha por el código, acumula lo pagado y marca la ficha «pagada»
-- cuando cubre el importe debido (pago único o cuotas).
--
-- agreements: importe estructurado del convenio (el texto `offer` sigue
-- siendo lo que el bot explica; aquí va lo que el ERP cobra).
-- enrollment_requests: código, importe debido/pagado, moneda, institución.
-- payments: un cobro importado = una fila; (provider, provider_ref) único
-- hace la importación idempotente.
--
-- Después de ejecutar este archivo, volver a ejecutar rls_lockdown.sql.
-- =====================================================================

ALTER TABLE public.agreements ADD COLUMN IF NOT EXISTS price numeric(10,2);
ALTER TABLE public.agreements ADD COLUMN IF NOT EXISTS installments integer NOT NULL DEFAULT 1 CHECK (installments BETWEEN 1 AND 12);
ALTER TABLE public.agreements ADD COLUMN IF NOT EXISTS installment_amount numeric(10,2);
ALTER TABLE public.agreements ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'USD';

ALTER TABLE public.enrollment_requests ADD COLUMN IF NOT EXISTS payment_code text;
ALTER TABLE public.enrollment_requests ADD COLUMN IF NOT EXISTS amount_due numeric(10,2);
ALTER TABLE public.enrollment_requests ADD COLUMN IF NOT EXISTS amount_paid numeric(10,2) NOT NULL DEFAULT 0;
ALTER TABLE public.enrollment_requests ADD COLUMN IF NOT EXISTS currency text;
ALTER TABLE public.enrollment_requests ADD COLUMN IF NOT EXISTS institution text;
ALTER TABLE public.enrollment_requests ADD COLUMN IF NOT EXISTS installments integer NOT NULL DEFAULT 1;
ALTER TABLE public.enrollment_requests ADD COLUMN IF NOT EXISTS installment_amount numeric(10,2);

-- Fichas anteriores a esta migración: código derivado del id (estable y único).
UPDATE public.enrollment_requests
SET payment_code = 'MOK-' || upper(substr(replace(id::text, '-', ''), 1, 6))
WHERE payment_code IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS enrollment_requests_payment_code_idx ON public.enrollment_requests(payment_code);

CREATE TABLE IF NOT EXISTS public.payments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enrollment_id  uuid NOT NULL REFERENCES public.enrollment_requests(id) ON DELETE CASCADE,
  provider       text NOT NULL DEFAULT 'flywire',
  provider_ref   text NOT NULL,              -- id del pago en la pasarela (o huella de la fila si no trae id)
  payment_code   text NOT NULL,              -- MOK-XXXXXX con el que se casó
  amount         numeric(10,2) NOT NULL,
  currency       text NOT NULL,
  paid_at        timestamptz,
  payer_name     text,
  raw            jsonb NOT NULL DEFAULT '{}'::jsonb,   -- la fila original del export, para auditoría
  imported_by    text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_ref)
);
GRANT ALL ON TABLE public.payments TO service_role;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS payments_enrollment_idx ON public.payments(enrollment_id);

-- Verificación.
SELECT c.relname AS tabla, c.relrowsecurity AS rls
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = 'payments'
UNION ALL
SELECT 'fichas_sin_codigo: ' || count(*)::text, count(*) = 0 FROM public.enrollment_requests WHERE payment_code IS NULL;
