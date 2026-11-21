-- AddForeignKey
ALTER TABLE "Bordereau" ADD CONSTRAINT "Bordereau_cedanteId_fkey" FOREIGN KEY ("cedanteId") REFERENCES "Cedante"("id") ON DELETE SET NULL ON UPDATE CASCADE;
