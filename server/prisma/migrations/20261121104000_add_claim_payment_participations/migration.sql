CREATE TABLE "SinistrePaymentParticipation" (
  "id" TEXT NOT NULL,
  "paymentId" TEXT NOT NULL,
  "reassureurCode" TEXT NOT NULL,
  "partPct" DECIMAL(7,4) NOT NULL,
  "montantPart" DECIMAL(20,3) NOT NULL,
  CONSTRAINT "SinistrePaymentParticipation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SinistrePaymentParticipation_paymentId_fkey"
    FOREIGN KEY ("paymentId") REFERENCES "SinistrePayment"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "SinistrePaymentParticipation_paymentId_reassureurCode_key"
  ON "SinistrePaymentParticipation"("paymentId", "reassureurCode");
