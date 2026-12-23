-- A dedicated GED type is required for the immutable, system-generated PDF snapshot.
-- This is idempotent so it can be safely reconciled with environments where the value
-- may already have been provisioned manually.
ALTER TYPE "DocumentTypeCode" ADD VALUE IF NOT EXISTS 'BORDEREAU_EMIS';