import { Injectable, BadRequestException } from '@nestjs/common';
import { FinancialMovementNature, FluxFacStep, PayeurPrime } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SequenceService } from '../../shared/services/sequence.service';
import { AmlService } from './aml.service';
import { acquireContractMutationLock } from '../affaires/affaire-mutation-lock';
import {
  fxToTndMillimes,
  millimesToString,
  rate6ToString,
  toMillimes,
} from '../../utils/money.util';

/**
 * CDC p.12 facultative payment flow, driven by FacultativeAffaire.payeurPrime.
 *
 * payeurPrime = ASSURE ("Client ARS", 4 movements):
 *   1. ENC_ASSURE      encaissement FROM the insured            (partyType ASSURE)
 *   2. DEC_CEDANTE_100 décaissement TO the cédante, 100% gross   (partyType CEDANTE)
 *   3. ENC_CEDANTE_NET encaissement FROM the cédante, net of cédante commission
 *   4. DEC_REASSUREURS décaissement TO each reinsurer, net of ARS brokerage
 *
 * payeurPrime = CEDANTE (CDC scenario B1, movements 3 & 4 only):
 *   3. ENC_CEDANTE_NET encaissement FROM the cédante, net of cédante commission
 *   4. DEC_REASSUREURS décaissement TO each reinsurer, net of ARS brokerage
 *
 * The amounts reconcile to ARS's brokerage: (primeCedée − commissionCédante) −
 * Σ primeNetteRéassureur = Σ commissionArs. Movements 1 & 2 are a gross
 * pass-through (insured → ARS → cédante) that cancel, so they never change the
 * net ARS retains.
 *
 * FIX (Finances pass): the previous implementation mislabeled every step — the
 * insured receipt was written as a CEDANTE encaissement under ENC_ASSURE, the
 * reinsurer payments were written under DEC_CEDANTE_100, the cédante-net receipt
 * held the ARS commission instead of primeNetteCédée, there was no DEC_REASSUREURS
 * step, payeurPrime was ignored, and nothing ran in a transaction (a mid-loop
 * failure left partial movements committed). Rewritten to the CDC semantics,
 * atomic, with the correct partyType / party FK / flowStep / amount per movement.
 */
@Injectable()
export class FourStepPaymentService {
  constructor(
    private prisma: PrismaService,
    private sequence: SequenceService,
    private aml: AmlService,
  ) {}

  async executeForAffaire(affaireId: string, userId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      await acquireContractMutationLock(tx);

      const affaire = await tx.affaire.findUniqueOrThrow({
        where: { id: affaireId },
        include: {
          facultativeData: true,
          reassureurs: { include: { reassureur: { include: { bankAccounts: { where: { isDefault: true } } } } } },
          cedante: { include: { bankAccounts: { where: { isDefault: true } } } },
        },
      });

      if (affaire.type !== 'FACULTATIVE') {
        throw new BadRequestException('Le flux de paiement ne s\'applique qu\'aux affaires facultatives');
      }
      if (affaire.statut !== 'PLACEMENT_REALISE') {
        throw new BadRequestException('L\'affaire doit être placée avant d\'exécuter le flux de paiement');
      }
      const fac = affaire.facultativeData;
      if (!fac) {
        throw new BadRequestException('Données financières facultatives manquantes');
      }
      // FIX (Finances pass): the manual flow and the Situation batch-netting flow
      // are mutually exclusive settlement paths for the same money — running both
      // would pay the affaire twice.
      if (affaire.modePaiement !== 'PAR_AFFAIRE') {
        throw new BadRequestException(
          'Le flux de paiement ne s\'applique qu\'aux affaires en mode de paiement "Par Affaire" (hors situation) — cette affaire est réglée par situation.',
        );
      }
      if (affaire.reassureurs.length === 0) {
        throw new BadRequestException('Aucun réassureur sur cette affaire — impossible d\'exécuter le flux de paiement');
      }

      // Idempotency: this flow tags every movement with a flowStep. If any already
      // exists for the affaire it has run before — refuse rather than pay twice.
      const priorEncaissement = await tx.encaissement.findFirst({
        where: { affaireId, flowStep: { not: null } },
        select: { reference: true },
      });
      const priorDecaissement = priorEncaissement
        ? null
        : await tx.decaissement.findFirst({
            where: { affaireId, flowStep: { not: null } },
            select: { reference: true },
          });
      const prior = priorEncaissement ?? priorDecaissement;
      if (prior) {
        throw new BadRequestException(
          `Le flux de paiement a déjà été exécuté pour l'affaire ${affaire.numero} (référence: ${prior.reference})`,
        );
      }

      const currency = affaire.currency;
      const foreign = currency !== 'TND';
      const primeCedee = toMillimes(fac.primeCedee ?? '0');
      const commissionCedante = toMillimes(fac.commissionCedante ?? '0');
      const primeNetteCedante = primeCedee - commissionCedante;

      if (primeNetteCedante <= 0n) {
        throw new BadRequestException('Prime nette cédée nulle ou négative — vérifiez la commission cédante');
      }
      let totalNetteReassureur = 0n;
      let totalCommissionArs = 0n;
      let totalGrossReassureur = 0n;
      let totalCedanteCommissionReinsurers = 0n;
      for (const r of affaire.reassureurs) {
        const primeBrute = toMillimes(r.primeBrute ?? '0');
        const commissionCedanteR = toMillimes(r.commissionCedante ?? '0');
        const commissionArsR = r.commissionMode === 'FORFAITAIRE'
          ? toMillimes(r.commissionForfait ?? '0')
          : toMillimes(r.commissionArs ?? '0');
        const storedNetR = toMillimes(r.primeNetteReassureur ?? '0');
        const expectedNetR = primeBrute - commissionCedanteR - commissionArsR;
        if (primeBrute <= 0n || commissionCedanteR < 0n || commissionArsR < 0n || expectedNetR <= 0n) {
          throw new BadRequestException(`Placement réassureur ${r.reassureur.code}: montants ou commissions invalides`);
        }
        if (storedNetR !== expectedNetR) {
          throw new BadRequestException(
            `Placement réassureur ${r.reassureur.code}: prime nette incohérente (attendue ${millimesToString(expectedNetR)}, stockée ${millimesToString(storedNetR)})`,
          );
        }
        totalNetteReassureur += storedNetR;
        totalCommissionArs += commissionArsR;
        totalGrossReassureur += primeBrute;
        totalCedanteCommissionReinsurers += commissionCedanteR;
      }
      if (totalGrossReassureur !== primeCedee) {
        throw new BadRequestException(
          `Réconciliation facultative impossible: somme des primes brutes réassureurs ${millimesToString(totalGrossReassureur)}, prime cédée ${millimesToString(primeCedee)}`,
        );
      }
      if (totalCedanteCommissionReinsurers !== commissionCedante) {
        throw new BadRequestException(
          `Réconciliation facultative impossible: sommes des commissions cédantes ${millimesToString(totalCedanteCommissionReinsurers)}, affaire ${millimesToString(commissionCedante)}`,
        );
      }
      if (totalNetteReassureur <= 0n) {
        throw new BadRequestException('Aucune prime nette réassureur positive — rien à régler');
      }
      if (primeNetteCedante !== totalNetteReassureur + totalCommissionArs) {
        throw new BadRequestException(
          `Réconciliation facultative impossible: prime nette cédante ${millimesToString(primeNetteCedante)}, ` +
          `net réassureurs ${millimesToString(totalNetteReassureur)}, courtage ${millimesToString(totalCommissionArs)}`,
        );
      }

      // tauxRealisation = the deal's realization-rate snapshot (Affaire.roe).
      // tauxReglement is the rate at the actual payment date, unknown here: it is
      // set on validation (encaissement) or execution (décaissement), where the
      // FX gain/loss is posted.
      if (foreign && affaire.roe == null) {
        throw new BadRequestException('Taux de réalisation (ROE) manquant sur l’affaire');
      }
      const tauxRealisation = foreign ? rate6ToString(affaire.roe!) : '1.000000';
      const tauxReglementInitial = foreign ? undefined : '1.000000';
      // Convention: montantTnd is always at tauxRealisation
      const toTnd = (montantMillimes: bigint) =>
        foreign
          ? fxToTndMillimes(millimesToString(montantMillimes), tauxRealisation)
          : montantMillimes;

      const results: any[] = [];

      // ── Movement 1 + 2 (Client ARS only): insured → ARS → cédante (gross) ──
      if (fac.payeurPrime === PayeurPrime.ASSURE) {
        const step1Ref = await this.sequence.next('ENCAISSEMENT', tx);
        const step1 = await tx.encaissement.create({
          data: {
            reference: step1Ref,
            affaireId,
            partyType: 'ASSURE',
            nature: FinancialMovementNature.PREMIUM_PAYMENT,
            assureId: fac.assureId,
            montant: millimesToString(primeCedee),
            currency,
            tauxRealisation,
            montantTnd: millimesToString(toTnd(primeCedee)),
            flowStep: FluxFacStep.ENC_ASSURE,
            description: `ENC_ASSURE — Prime reçue de l'assuré — Affaire ${affaire.numero}`,
            createdByUserId: userId,
          },
        });
        results.push({ step: 1, type: 'ENCAISSEMENT', id: step1.id, montant: step1.montant });

        const cedanteBank = affaire.cedante.bankAccounts[0];
        let cedanteOrdreId: string | undefined;
        if (!cedanteBank) {
          results.push({
            step: 2, type: 'WARNING',
            message: `Aucun compte bancaire par défaut pour la cédante ${affaire.cedante.raisonSociale} — ordre de paiement à créer manuellement`,
          });
        } else if (foreign && !cedanteBank.swift) {
          results.push({
            step: 2, type: 'WARNING',
            message: `Compte bancaire cédante sans SWIFT — ordre de paiement non généré automatiquement pour ${affaire.cedante.raisonSociale}`,
          });
        } else {
          const opRef = await this.sequence.next('ORDRE_PAIEMENT', tx);
          const op = await tx.ordrePaiement.create({
            data: {
              reference: opRef,
              beneficiaire: affaire.cedante.raisonSociale,
              cedanteId: affaire.cedanteId,
              bankAccountId: cedanteBank.id,
              montant: millimesToString(primeCedee),
              currency,
              referenceAffaire: affaire.numero,
              signataires: [],
              createdByUserId: userId,
              beneficiaireBanque: cedanteBank.banque,
              beneficiaireAgence: cedanteBank.agence,
              beneficiaireRib: cedanteBank.rib,
              beneficiaireIban: cedanteBank.iban,
              beneficiaireSwift: cedanteBank.swift,
            },
          });
          cedanteOrdreId = op.id;
        }

        const step2Ref = await this.sequence.next('DECAISSEMENT', tx);
        const step2 = await tx.decaissement.create({
          data: {
            reference: step2Ref,
            affaireId,
            partyType: 'CEDANTE',
            nature: FinancialMovementNature.PREMIUM_PAYMENT,
            cedanteId: affaire.cedanteId,
            montant: millimesToString(primeCedee),
            currency,
            tauxRealisation,
            tauxReglement: tauxReglementInitial,
            montantTnd: millimesToString(toTnd(primeCedee)),
            flowStep: FluxFacStep.DEC_CEDANTE_100,
            ordrePaiementId: cedanteOrdreId,
            description: `DEC_CEDANTE_100 — Prime 100% versée à la cédante (sans commission) — Affaire ${affaire.numero}`,
            createdByUserId: userId,
          },
        });
        results.push({ step: 2, type: 'DECAISSEMENT', id: step2.id, montant: step2.montant, ordrePaiementId: cedanteOrdreId });
      }

      // ── Movement 3: cédante → ARS, net of cédante commission ──
      const step3Ref = await this.sequence.next('ENCAISSEMENT', tx);
      const step3 = await tx.encaissement.create({
        data: {
          reference: step3Ref,
          affaireId,
          partyType: 'CEDANTE',
          nature: FinancialMovementNature.PREMIUM_PAYMENT,
          cedanteId: affaire.cedanteId,
          montant: millimesToString(primeNetteCedante),
          currency,
          tauxRealisation,
          montantTnd: millimesToString(toTnd(primeNetteCedante)),
          flowStep: FluxFacStep.ENC_CEDANTE_NET,
          description: `ENC_CEDANTE_NET — Prime nette cédée reçue de la cédante — Affaire ${affaire.numero}`,
          createdByUserId: userId,
        },
      });
      results.push({ step: 3, type: 'ENCAISSEMENT', id: step3.id, montant: step3.montant });

      // ── Movement 4: ARS → each reinsurer, net of ARS brokerage ──
      for (const r of affaire.reassureurs) {
        const primeNetteR = toMillimes(r.primeNetteReassureur ?? '0');
        if (primeNetteR <= 0n) continue;

        const defaultBank = r.reassureur.bankAccounts[0];
        let ordrePaiementId: string | undefined;
        if (!defaultBank) {
          results.push({
            step: 4, type: 'WARNING', reassureur: r.reassureur.code,
            message: `Aucun compte bancaire par défaut — ordre de paiement à créer manuellement pour ${r.reassureur.raisonSociale}`,
          });
        } else if (foreign && !defaultBank.swift) {
          results.push({
            step: 4, type: 'WARNING', reassureur: r.reassureur.code,
            message: `Compte bancaire par défaut sans SWIFT — ordre de paiement non généré automatiquement pour ${r.reassureur.raisonSociale}`,
          });
        } else {
          const opRef = await this.sequence.next('ORDRE_PAIEMENT', tx);
          const op = await tx.ordrePaiement.create({
            data: {
              reference: opRef,
              beneficiaire: r.reassureur.raisonSociale,
              reassureurId: r.reassureurId,
              bankAccountId: defaultBank.id,
              montant: millimesToString(primeNetteR),
              currency,
              referenceAffaire: affaire.numero,
              signataires: [],
              createdByUserId: userId,
              beneficiaireBanque: defaultBank.banque,
              beneficiaireAgence: defaultBank.agence,
              beneficiaireRib: defaultBank.rib,
              beneficiaireIban: defaultBank.iban,
              beneficiaireSwift: defaultBank.swift,
            },
          });
          ordrePaiementId = op.id;
        }

        const step4Ref = await this.sequence.next('DECAISSEMENT', tx);
        const step4 = await tx.decaissement.create({
          data: {
            reference: step4Ref,
            affaireId,
            partyType: 'REASSUREUR',
            nature: FinancialMovementNature.PREMIUM_PAYMENT,
            reassureurId: r.reassureurId,
            montant: millimesToString(primeNetteR),
            currency,
            tauxRealisation,
            tauxReglement: tauxReglementInitial,
            montantTnd: millimesToString(toTnd(primeNetteR)),
            flowStep: FluxFacStep.DEC_REASSUREURS,
            ordrePaiementId,
            description: `DEC_REASSUREURS — Prime nette réassureur ${r.reassureur.code} (${r.partPct}%) — Affaire ${affaire.numero}`,
            createdByUserId: userId,
          },
        });
        results.push({ step: 4, type: 'DECAISSEMENT', reassureur: r.reassureur.code, id: step4.id, montant: step4.montant, ordrePaiementId });
      }

      await tx.auditLog.create({
        data: {
          userId,
          action: 'FOUR_STEP_PAYMENT_COMPLETED',
          entityType: 'Affaire',
          entityId: affaireId,
          after: {
            payeurPrime: fac.payeurPrime,
            steps: results,
            tauxRealisation,
          },
        },
      });

      return {
        affaireNumero: affaire.numero,
        payeurPrime: fac.payeurPrime,
        tauxApplique: tauxRealisation,
        tauxRealisation,
        steps: results,
      };
    });

    // AML screening runs after commit; a screening failure must not hide that
    // the movements were created.
    const movements = result.steps.filter((s) => s.type !== 'WARNING');
    for (const m of movements) {
      try {
        const aml = m.type === 'ENCAISSEMENT'
          ? await this.aml.checkEncaissement(m.id)
          : await this.aml.checkDecaissement(m.id);
        if (aml.flagged) {
          result.steps.push({ step: m.step, type: 'WARNING', message: `Alerte AML: ${aml.reason}` });
        }
      } catch {
        result.steps.push({ step: m.step, type: 'WARNING', message: `Contrôle AML non effectué pour le mouvement ${m.id}` });
      }
    }

    return result;
  }
}