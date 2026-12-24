-- =====================================================================
-- 014 · Convenios por institución (2026-12-24) · Madison OK
--
-- Caso real: la escuela recibe listas de interesados de instituciones
-- aliadas (universidades, empresas) con una oferta pactada por convenio.
-- Antuanet, el bot de ventas, debe ofrecer ESA oferta y no la general.
--
-- agreements: una fila por institución con el texto de la oferta que el
-- bot usará tal cual (precio, condiciones, cómo acceder). Se gestiona
-- desde /leads. sales_leads.institution enlaza el contacto con su convenio
-- (texto normalizado al importar; se empareja por igualdad exacta).
--
-- Después de ejecutar este archivo, volver a ejecutar rls_lockdown.sql.
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.agreements (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution  text NOT NULL UNIQUE,
  offer        text NOT NULL,            -- lo que el bot ofrece a quien viene de esta institución
  notes        text,                     -- uso interno (contacto en la institución, vigencia…)
  active       boolean NOT NULL DEFAULT true,
  created_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON TABLE public.agreements TO service_role;
ALTER TABLE public.agreements ENABLE ROW LEVEL SECURITY;
DROP TRIGGER IF EXISTS trg_agreements_updated_at ON public.agreements;
CREATE TRIGGER trg_agreements_updated_at BEFORE UPDATE ON public.agreements
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.sales_leads ADD COLUMN IF NOT EXISTS institution text;
CREATE INDEX IF NOT EXISTS sales_leads_institution_idx ON public.sales_leads(institution) WHERE institution IS NOT NULL;

-- Verificación: tabla con RLS + columna nueva.
SELECT c.relname AS tabla, c.relrowsecurity AS rls
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = 'agreements'
UNION ALL
SELECT 'sales_leads.institution', count(*) = 1
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'sales_leads' AND column_name = 'institution';
