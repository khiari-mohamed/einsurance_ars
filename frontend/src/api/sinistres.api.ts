import api from "../lib/api";
import type {
  Sinistre,
  CreateSinistreDto,
  UpdateSinistreDto,
  AdjustSapDto,
  SinistreKpis,
  LossRatio,
  EvolutionPoint,
  ByCedantePoint,
  ByStatusPoint,
  AgingReport,
  SinistreEvent,
  SinistreStatut,
  SinistrePayment,
  SinistreRecovery,
  RecoveryMethod,
  CreateSinistrePaymentDto,
  UpdateSinistrePaymentDto,
  ReverseSinistrePaymentDto,
} from "../types/sinistre.types";
import type { SinistreAffaireRef } from "../types/sinistre.types";
import type {
  CashCall,
  CreateCashCallDto,
  RecordCashCallPaymentDto,
} from "../types/cash-call.types";

export interface SinistreFilters {
  affaireId?: string;
  statut?: SinistreStatut;
  cedanteId?: string;
  page?: number;
  limit?: number;
}

export interface SinistresListResponse {
  data: Sinistre[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface CreateSinistreRecoveryDto {
  reassureurId: string;
  layerId?: string;
  methode: RecoveryMethod;
  montant: number;
  encaissementId?: string;
  compensationDecaissementId?: string;
}

export const sinistresApi = {
  getAll: (filters?: SinistreFilters) =>
    api.get<SinistresListResponse>("/sinistres", { params: filters }),
  getEligibleAffaires: (dateSurvenance?: string, search?: string) =>
    api.get<SinistreAffaireRef[]>("/sinistres/eligible-affaires", {
      params: { dateSurvenance, search },
    }),
  getOne: (id: string) => api.get<Sinistre>(`/sinistres/${id}`),
  getPaymentExerciseSummary: (id: string, referenceYear: number) =>
    api.get<{
      referenceYear: number;
      reglementExerciceN: number;
      cumulReglementAnterieurs: number | null;
    }>(`/sinistres/${id}/payment-summary`, { params: { referenceYear } }),
  create: (data: CreateSinistreDto) => api.post<Sinistre>("/sinistres", data),
  update: (id: string, data: UpdateSinistreDto) =>
    api.put<Sinistre>(`/sinistres/${id}`, data),
  adjustSap: (id: string, data: AdjustSapDto) =>
    api.patch<Sinistre>(`/sinistres/${id}/adjust-sap`, data),

  // Workflow
  verifyCedanteSettlement: (id: string, note?: string) =>
    api.patch<Sinistre>(`/sinistres/${id}/verify-cedante-settlement`, { note }),
  submitValidation: (id: string, note?: string) =>
    api.patch<Sinistre>(`/sinistres/${id}/submit-validation`, { note }),
  approve: (id: string, note?: string) =>
    api.patch<Sinistre>(`/sinistres/${id}/approve`, { note }),
  reject: (id: string, motif: string) =>
    api.patch<Sinistre>(`/sinistres/${id}/reject`, { motif }),
  declareToReassureurs: (id: string, note?: string) =>
    api.patch<Sinistre>(`/sinistres/${id}/declare-reassureurs`, { note }),
  markRecovery: (id: string, note?: string) =>
    api.patch<Sinistre>(`/sinistres/${id}/recovery`, { note }),
  comptabilize: (id: string, note?: string) =>
    api.patch<Sinistre>(`/sinistres/${id}/comptabilise`, { note }),
  createRecovery: (id: string, data: CreateSinistreRecoveryDto) =>
    api.post<SinistreRecovery>(`/sinistres/${id}/recoveries`, data),
  settleRecovery: (
    id: string,
    recoveryId: string,
    data: { encaissementId?: string; compensationDecaissementId?: string },
  ) =>
    api.patch<SinistreRecovery>(
      `/sinistres/${id}/recoveries/${recoveryId}/settle`,
      data,
    ),
  cancelRecovery: (id: string, recoveryId: string, reason: string) =>
    api.patch<SinistreRecovery>(
      `/sinistres/${id}/recoveries/${recoveryId}/cancel`,
      { reason },
    ),
  finalizeRecovery: (id: string, note?: string) =>
    api.patch<Sinistre>(`/sinistres/${id}/recoveries/finalize`, { note }),
  close: (id: string, note?: string) =>
    api.patch<Sinistre>(`/sinistres/${id}/close`, { note }),

  // Cash Calls — each claim can have multiple calls, so mutations target one ID.
  triggerCashCall: (id: string, data: CreateCashCallDto) =>
    api.post<CashCall>(`/sinistres/${id}/cash-call`, data),
  advanceCashCall: (
    sinistreId: string,
    cashCallId: string,
    statut: string,
    note?: string,
  ) =>
    api.patch<CashCall>(
      `/sinistres/${sinistreId}/cash-calls/${cashCallId}/advance`,
      { statut, note },
    ),
  recordCashCallPayment: (
    sinistreId: string,
    cashCallId: string,
    data: RecordCashCallPaymentDto,
  ) =>
    api.post<CashCall>(
      `/sinistres/${sinistreId}/cash-calls/${cashCallId}/record-payment`,
      data,
    ),

  // Events
  getEvents: (id: string) =>
    api.get<SinistreEvent[]>(`/sinistres/${id}/events`),
  getPayments: (id: string) =>
    api.get<SinistrePayment[]>(`/sinistres/${id}/payments`),
  addPayment: (id: string, data: CreateSinistrePaymentDto) =>
    api.post<SinistrePayment>(`/sinistres/${id}/payments`, data),
  updatePayment: (
    id: string,
    paymentId: string,
    data: UpdateSinistrePaymentDto,
  ) => api.put<SinistrePayment>(`/sinistres/${id}/payments/${paymentId}`, data),
  reversePayment: (
    id: string,
    paymentId: string,
    data: ReverseSinistrePaymentDto,
  ) =>
    api.post<SinistrePayment>(
      `/sinistres/${id}/payments/${paymentId}/reversals`,
      data,
    ),

  // Analytics
  getKpis: (cedanteId?: string, year?: number) =>
    api.get<SinistreKpis>("/sinistres/analytics/kpis", {
      params: { cedanteId, year },
    }),
  getLossRatio: (cedanteId?: string, year?: number) =>
    api.get<LossRatio>("/sinistres/analytics/loss-ratio", {
      params: { cedanteId, year },
    }),
  getEvolution: (months = 12) =>
    api.get<EvolutionPoint[]>("/sinistres/analytics/evolution", {
      params: { months },
    }),
  getByCedante: (limit = 10) =>
    api.get<ByCedantePoint[]>("/sinistres/analytics/by-cedante", {
      params: { limit },
    }),
  getByStatus: () => api.get<ByStatusPoint[]>("/sinistres/analytics/by-status"),
  getAging: () => api.get<AgingReport>("/sinistres/analytics/aging"),
};

export default sinistresApi;
