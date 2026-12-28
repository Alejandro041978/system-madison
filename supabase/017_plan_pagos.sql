-- =====================================================================
-- 017_plan_pagos.sql · Madison OK (2026-12-28)
-- Plan de pagos por estudiante a partir de la ficha de inscripción.
--
-- Modelo (el mismo del módulo 4 / Blackwell): cada estudiante tiene cuotas
-- (account_charges, con vencimiento) y los pagos (account_payments) siempre
-- van contra una cuota. Saldo = Σ cuotas − Σ pagos. La ficha de inscripción
-- se formaliza en estudiante + matrícula + plan; el plan sale del importe
-- de la ficha (convenio o tarifa general), no del tarifario por créditos.
-- Los cobros de Flywire se aplican a la cuota más antigua con saldo.
--
-- Después de ejecutar este archivo, volver a ejecutar rls_lockdown.sql.
-- =====================================================================

-- Convenio: cada cuántos meses vence una cuota (Neumann: 2 cuotas, la 2ª a los 3 meses).
ALTER TABLE public.agreements ADD COLUMN IF NOT EXISTS installment_months integer NOT NULL DEFAULT 1
  CHECK (installment_months BETWEEN 1 AND 12);
UPDATE public.agreements SET installment_months = 3 WHERE institution = 'Instituto Neumann' AND installments = 2 AND installment_months = 1;

-- Ficha → estudiante y matrícula creados al formalizar.
ALTER TABLE public.enrollment_requests ADD COLUMN IF NOT EXISTS student_id uuid REFERENCES public.academic_students(id) ON DELETE SET NULL;
ALTER TABLE public.enrollment_requests ADD COLUMN IF NOT EXISTS enrollment_id uuid REFERENCES public.academic_student_enrollments(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS enrollment_requests_enrollment_idx ON public.enrollment_requests(enrollment_id) WHERE enrollment_id IS NOT NULL;

-- Cuotas generadas desde la ficha: origen propio para distinguirlas del plan por tarifario.
ALTER TABLE public.account_charges DROP CONSTRAINT IF EXISTS account_charges_source_check;
ALTER TABLE public.account_charges ADD CONSTRAINT account_charges_source_check CHECK (source IN ('plan','retiro','manual','ficha'));

-- Cobro importado (libro de Flywire) → pago contable aplicado a una cuota.
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS account_payment_id uuid REFERENCES public.account_payments(id) ON DELETE SET NULL;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS applied_note text;

-- Verificación: debe devolver 4 filas con true.
SELECT 'agreements.installment_months' AS col, count(*) = 1 AS ok FROM information_schema.columns WHERE table_schema='public' AND table_name='agreements' AND column_name='installment_months'
UNION ALL SELECT 'enrollment_requests.enrollment_id', count(*) = 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='enrollment_requests' AND column_name='enrollment_id'
UNION ALL SELECT 'payments.account_payment_id', count(*) = 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='payments' AND column_name='account_payment_id'
UNION ALL SELECT 'account_charges.source ficha', count(*) = 1 FROM pg_constraint WHERE conname = 'account_charges_source_check' AND pg_get_constraintdef(oid) LIKE '%ficha%';
