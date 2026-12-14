export type CashCallStatut =
  | 'DECLENCHE'
  | 'REASSUREUR_CONTACTE'
  | 'EN_ATTENTE_PAIEMENT'
  | 'PAIEMENT_RECU'
  | 'LETTRE';

export interface CashCall {
  id: string;
  sinistreId: string;
  statut: CashCallStatut;
  montantDemande: number;
  montantRecu?: number | null;
  dateDeclenche: string;
  datePaiement?: string | null;
  notes?: string | null;
  encaissementId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCashCallDto {
  montantDemande: number;
  notes?: string;
}

export interface RecordCashCallPaymentDto {
  montantRecu: number;
  encaissementId: string;
}
