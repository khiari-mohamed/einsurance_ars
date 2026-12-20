import { ConflictException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  AffaireType,
  CashCallInitiateur,
  CashCallStatut,
  DecaissementStatut,
  FinancialPartyType,
  Prisma,
  PrismaClient,
  RecoveryMethod,
  SinistreEventType,
  SinistreRecoveryStatut,
  SinistreStatut,
} from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { EmailService } from "../../shared/services/email.service";
import { NotificationService } from "../../shared/services/notification.service";
import { CashCallService } from "./cash-call.service";

const databaseUrl = process.env.SINISTRES_INTEGRITY_TEST_DATABASE_URL;
const affaireId = process.env.SINISTRES_INTEGRITY_TEST_AFFAIRE_ID;
const userId = process.env.SINISTRES_INTEGRITY_TEST_USER_ID;
const reassureurId = process.env.SINISTRES_INTEGRITY_TEST_REASSUREUR_ID;
const layerId = process.env.SINISTRES_INTEGRITY_TEST_LAYER_ID;
const integrationDescribe =
  databaseUrl && affaireId && userId && reassureurId && layerId
    ? describe
    : describe.skip;
const missingIntegrationVariables = [
  ["SINISTRES_INTEGRITY_TEST_DATABASE_URL", databaseUrl],
  ["SINISTRES_INTEGRITY_TEST_AFFAIRE_ID", affaireId],
  ["SINISTRES_INTEGRITY_TEST_USER_ID", userId],
  ["SINISTRES_INTEGRITY_TEST_REASSUREUR_ID", reassureurId],
  ["SINISTRES_INTEGRITY_TEST_LAYER_ID", layerId],
]
  .filter(([, value]) => !value)
  .map(([name]) => name);
if (missingIntegrationVariables.length > 0) {
  console.warn(
    `SKIPPED: Sinistres PostgreSQL integration tests require ${missingIntegrationVariables.join(", ")}.`,
  );
}

type Database = PrismaClient | Prisma.TransactionClient;

const roundMillimes = (amount: number) => Math.round(amount * 1000) / 1000;

// This suite writes immutable financial rows. Use a disposable sinistres_test database and discard it afterward.
integrationDescribe("Sinistres PostgreSQL integrity", () => {
  let first: PrismaClient;
  let second: PrismaClient;
  let currency: string;
  let otherCurrency: string;
  let cedanteId: string;
  let partPct: number;
  let layerPriority: number;
  let layerLimit: number;
  let otherReassureurId: string;
  let otherAffaireSameCurrencyId: string;
  let workflowAffaireIds: string[];

  beforeAll(async () => {
    if (!databaseUrl || !affaireId || !userId || !reassureurId || !layerId) {
      throw new Error(
        "Set SINISTRES_INTEGRITY_TEST_DATABASE_URL, _AFFAIRE_ID, _USER_ID, _REASSUREUR_ID, and _LAYER_ID.",
      );
    }

    const parsedUrl = new URL(databaseUrl);
    const databaseName = decodeURIComponent(parsedUrl.pathname.slice(1));
    if (!/^sinistres[_-]test([_-]|$)/i.test(databaseName)) {
      throw new Error(
        "This suite writes immutable financial history; its database name must start with sinistres_test.",
      );
    }
    if (
      !["localhost", "127.0.0.1", "[::1]"].includes(
        parsedUrl.hostname.toLowerCase(),
      ) &&
      !parsedUrl.hostname.toLowerCase().includes("test")
    ) {
      throw new Error(
        "The Sinistres integration database host must be local or explicitly identify a test host.",
      );
    }

    first = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    second = new PrismaClient({ datasources: { db: { url: databaseUrl } } });

    const [affaire, user, layer] = await Promise.all([
      first.affaire.findUnique({
        where: { id: affaireId },
        select: { currency: true, cedanteId: true },
      }),
      first.user.findUnique({ where: { id: userId }, select: { id: true } }),
      first.nonProportionalLine.findUnique({
        where: { id: layerId },
        select: {
          priorite: true,
          portee: true,
          traite: { select: { affaireId: true } },
          facultative: { select: { affaireId: true } },
          placements: {
            where: { reassureurId },
            select: { partPct: true },
          },
        },
      }),
    ]);

    if (!affaire || !user || !layer || layer.placements.length !== 1) {
      throw new Error(
        "Fixtures must include an affaire, user, and XOL layer with exactly one placement for the configured reinsurer.",
      );
    }
    if (
      (layer.traite?.affaireId ?? layer.facultative?.affaireId) !== affaireId
    ) {
      throw new Error(
        "The configured XOL layer must belong to the configured affaire.",
      );
    }
    currency = affaire.currency;
    cedanteId = affaire.cedanteId;
    partPct = Number(layer.placements[0].partPct);
    layerPriority = Number(layer.priorite);
    layerLimit = Number(layer.portee);
    const [
      selectedOtherCurrency,
      otherReassureur,
      otherAffaireSameCurrency,
      facultativeAffaire,
      traiteAffaire,
      facObAffaire,
    ] = await Promise.all([
      first.currency.findFirst({
        where: { code: { not: currency } },
        select: { code: true },
      }),
      first.reassureur.findFirst({
        where: { id: { not: reassureurId } },
        select: { id: true },
      }),
      first.affaire.findFirst({
        where: { id: { not: affaireId }, currency },
        select: { id: true },
      }),
      first.affaire.findFirst({
        where: { type: AffaireType.FACULTATIVE },
        select: { id: true },
      }),
      first.affaire.findFirst({
        where: { type: AffaireType.TRAITE },
        select: { id: true },
      }),
      first.affaire.findFirst({
        where: { type: AffaireType.FAC_OB },
        select: { id: true },
      }),
    ]);
    if (!selectedOtherCurrency) {
      throw new Error(
        "The integration database must contain at least two currencies.",
      );
    }
    if (!otherReassureur) {
      throw new Error(
        "The integration database must contain another reinsurer for mismatch tests.",
      );
    }
    if (!otherAffaireSameCurrency) {
      throw new Error(
        "The integration database must contain another affaire in the configured currency for compensation tests.",
      );
    }
    if (!facultativeAffaire || !traiteAffaire || !facObAffaire) {
      throw new Error(
        "The integration database must contain FACULTATIVE, TRAITE, and FAC_OB affaires for settlement-checkpoint tests.",
      );
    }
    otherCurrency = selectedOtherCurrency.code;
    otherReassureurId = otherReassureur.id;
    otherAffaireSameCurrencyId = otherAffaireSameCurrency.id;
    workflowAffaireIds = [
      facultativeAffaire.id,
      traiteAffaire.id,
      facObAffaire.id,
    ];

    const requiredTriggers = [
      "ars_sinistre_payment_participation_guard",
      "ars_sinistre_recovery_guard",
      "ars_sinistre_recovery_integrity",
      "ars_sinistre_recovery_encaissement_update_guard",
      "ars_sinistre_recovery_decaissement_update_guard",
      "ars_cashcall_initiator",
      "ars_cashcall_receipt_guard",
      "ars_cashcall_receipt_movement_guard",
      "ars_sinistre_sap_audit_required",
      "ars_sinistre_settlement_checkpoint",
    ];
    const triggers = await first.$queryRawUnsafe<Array<{ tgname: string }>>(
      `SELECT tgname FROM pg_trigger
       WHERE NOT tgisinternal AND tgname = ANY($1::text[])`,
      requiredTriggers,
    );
    const installed = new Set(triggers.map((trigger) => trigger.tgname));
    const missing = requiredTriggers.filter((name) => !installed.has(name));
    if (missing.length > 0) {
      throw new Error(
        `Apply the Sinistres integrity migration to this disposable database first. Missing triggers: ${missing.join(", ")}`,
      );
    }
  }, 30000);

  afterAll(async () => {
    if (first) await first.$disconnect();
    if (second) await second.$disconnect();
  });

  async function createClaim(
    client: Database,
    claimAffaireId: string = affaireId!,
    openingBalance = 0,
  ): Promise<string> {
    const currentExercise = new Date().getUTCFullYear();
    const claim = await client.sinistre.create({
      data: {
        numero: `SIN-IT-${randomUUID()}`,
        affaireId: claimAffaireId,
        dateSurvenance: new Date(),
        cumulReglementAnterieursInitial: openingBalance,
        cumulReglementAnterieursJusquaExercice: currentExercise - 1,
      },
      select: { id: true },
    });
    return claim.id;
  }

  async function createClaimParticipation(
    client: Database,
    sinistreId: string,
    montantPart = 0,
  ): Promise<void> {
    await client.sinistreParticipation.create({
      data: {
        sinistreId,
        reassureurId: reassureurId!,
        layerId: layerId!,
        partPct,
        montantPart,
      },
    });
  }

  async function createPaidClaim(client: Database) {
    const sinistreId = await createClaim(client);
    await createClaimParticipation(client, sinistreId);

    const datePaiement = new Date();
    const exercice = datePaiement.getUTCFullYear();
    const montant100 = 1_000_000;
    const montantPart = roundMillimes((montant100 * partPct) / 100);
    const payment = await client.sinistrePayment.create({
      data: {
        sinistreId,
        montant100,
        datePaiement,
        exercice,
        createdByUserId: userId!,
      },
      select: { id: true },
    });
    await client.sinistrePaymentParticipation.create({
      data: {
        paymentId: payment.id,
        reassureurId: reassureurId!,
        layerId: layerId!,
        partPct,
        montantPart,
      },
    });
    await client.sinistreParticipation.updateMany({
      where: {
        sinistreId,
        reassureurId: reassureurId!,
        layerId: layerId!,
      },
      data: { montantPart },
    });
    return { sinistreId, paymentId: payment.id, montant100, montantPart };
  }

  async function createReceipt(
    client: PrismaClient,
    sinistreId: string | null,
    partyType: FinancialPartyType,
    receiptReassureurId: string | null = reassureurId!,
    receiptCurrency: string = currency,
  ) {
    return client.encaissement.create({
      data: {
        reference: `ENC-IT-${randomUUID()}`,
        sinistreId,
        partyType,
        reassureurId:
          partyType === FinancialPartyType.REASSUREUR
            ? receiptReassureurId
            : null,
        cedanteId: partyType === FinancialPartyType.CEDANTE ? cedanteId : null,
        montant: 100,
        currency: receiptCurrency,
      },
      select: { id: true },
    });
  }

  async function createDisbursement(
    client: PrismaClient,
    options: {
      affaireId: string;
      sinistreId?: string | null;
      receiptReassureurId?: string;
      currency?: string;
    },
  ) {
    return client.decaissement.create({
      data: {
        reference: `DEC-IT-${randomUUID()}`,
        affaireId: options.affaireId,
        sinistreId: options.sinistreId,
        partyType: FinancialPartyType.REASSUREUR,
        reassureurId: options.receiptReassureurId ?? reassureurId!,
        montant: 100,
        currency: options.currency ?? currency,
        statut: DecaissementStatut.EXECUTE,
        executedAt: new Date(),
      },
      select: { id: true },
    });
  }

  it("accepts a matching payment share and rejects a different percentage", async () => {
    const invalidPct = partPct < 99.9999 ? partPct + 0.0001 : partPct - 0.0001;
    await expect(
      first.$transaction(async (tx) => {
        const sinistreId = await createClaim(tx);
        await createClaimParticipation(tx, sinistreId);
        const payment = await tx.sinistrePayment.create({
          data: {
            sinistreId,
            montant100: 1000,
            datePaiement: new Date(),
            exercice: new Date().getUTCFullYear(),
            createdByUserId: userId!,
          },
        });
        await tx.sinistrePaymentParticipation.create({
          data: {
            paymentId: payment.id,
            reassureurId: reassureurId!,
            layerId: layerId!,
            partPct: invalidPct,
            montantPart: 1,
          },
        });
      }),
    ).rejects.toThrow();

    await expect(createPaidClaim(first)).resolves.toMatchObject({
      montant100: 1_000_000,
    });
  });

  it("serializes competing reversals so their total cannot exceed the payment", async () => {
    const fixture = await createPaidClaim(first);
    const reversalAmount = roundMillimes(fixture.montant100 * 0.6);
    const reversalShare = roundMillimes(fixture.montantPart * 0.6);

    const reverse = (client: PrismaClient) =>
      client.$transaction(async (tx) => {
        const reversal = await tx.sinistrePayment.create({
          data: {
            sinistreId: fixture.sinistreId,
            montant100: -reversalAmount,
            datePaiement: new Date(),
            exercice: new Date().getUTCFullYear(),
            createdByUserId: userId!,
            reversalOfId: fixture.paymentId,
            reversalReason: "Concurrent reversal integrity test",
          },
        });
        await tx.sinistrePaymentParticipation.create({
          data: {
            paymentId: reversal.id,
            reassureurId: reassureurId!,
            layerId: layerId!,
            partPct,
            montantPart: -reversalShare,
          },
        });
      });

    const results = await Promise.allSettled([reverse(first), reverse(second)]);
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === "rejected"),
    ).toHaveLength(1);

    const reversals = await first.sinistrePayment.findMany({
      where: { reversalOfId: fixture.paymentId },
      select: { montant100: true },
    });
    expect(
      reversals.reduce((sum, reversal) => sum + Number(reversal.montant100), 0),
    ).toBeGreaterThanOrEqual(-fixture.montant100);
  }, 30000);

  it("serializes recovery inserts so concurrent recoveries cannot exceed the paid share", async () => {
    const fixture = await createPaidClaim(first);
    const recoveryAmount = roundMillimes(fixture.montantPart * 0.6);
    const recover = (client: PrismaClient) =>
      client.sinistreRecovery.create({
        data: {
          sinistreId: fixture.sinistreId,
          reassureurId: reassureurId!,
          layerId: layerId!,
          methode: RecoveryMethod.ENCAISSEMENT_DIRECT,
          statut: SinistreRecoveryStatut.ATTENDU,
          montant: recoveryAmount,
          currency,
        },
      });

    const results = await Promise.allSettled([recover(first), recover(second)]);
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === "rejected"),
    ).toHaveLength(1);

    const recoveries = await first.sinistreRecovery.findMany({
      where: { sinistreId: fixture.sinistreId },
      select: { montant: true },
    });
    expect(
      recoveries.reduce((sum, recovery) => sum + Number(recovery.montant), 0),
    ).toBeLessThanOrEqual(fixture.montantPart);
  }, 30000);

  it("allows recovery against an opening-only XOL participation and enforces its ceiling", async () => {
    const openingBalance = layerPriority + 1_000_000;
    const openingRecoverable = Math.min(
      Math.max(openingBalance - layerPriority, 0),
      layerLimit,
    );
    const openingShare = roundMillimes((openingRecoverable * partPct) / 100);
    if (openingShare <= 0) {
      throw new Error("The configured XOL placement must produce a positive opening share.");
    }

    const sinistreId = await createClaim(first, affaireId!, openingBalance);
    await createClaimParticipation(first, sinistreId, openingShare);
    expect(
      await first.sinistrePayment.count({ where: { sinistreId } }),
    ).toBe(0);

    const partialRecovery = roundMillimes(openingShare / 2);
    await first.sinistreRecovery.create({
      data: {
        sinistreId,
        reassureurId: reassureurId!,
        layerId: layerId!,
        methode: RecoveryMethod.ENCAISSEMENT_DIRECT,
        statut: SinistreRecoveryStatut.ATTENDU,
        montant: partialRecovery,
        currency,
      },
    });
    await expect(
      first.sinistreRecovery.create({
        data: {
          sinistreId,
          reassureurId: reassureurId!,
          layerId: layerId!,
          methode: RecoveryMethod.ENCAISSEMENT_DIRECT,
          statut: SinistreRecoveryStatut.ATTENDU,
          montant: openingShare,
          currency,
        },
      }),
    ).rejects.toThrow();
  }, 30000);

  it("rejects a recovery when its reinsurer/layer participation is missing", async () => {
    const sinistreId = await createClaim(first);
    await expect(
      first.sinistreRecovery.create({
        data: {
          sinistreId,
          reassureurId: reassureurId!,
          layerId: layerId!,
          methode: RecoveryMethod.ENCAISSEMENT_DIRECT,
          statut: SinistreRecoveryStatut.ATTENDU,
          montant: 1,
          currency,
        },
      }),
    ).rejects.toThrow();
  }, 30000);

  it("rejects a payment reversal that would leave a settled recovery above the revised due", async () => {
    const fixture = await createPaidClaim(first);
    const receipt = await createReceipt(
      first,
      fixture.sinistreId,
      FinancialPartyType.REASSUREUR,
    );
    await first.sinistreRecovery.create({
      data: {
        sinistreId: fixture.sinistreId,
        reassureurId: reassureurId!,
        layerId: layerId!,
        methode: RecoveryMethod.ENCAISSEMENT_DIRECT,
        statut: SinistreRecoveryStatut.RECU,
        montant: fixture.montantPart,
        currency,
        encaissementId: receipt.id,
        dateRecovery: new Date(),
      },
    });

    const reversalAmount = roundMillimes(fixture.montant100 * 0.1);
    const reversalShare = roundMillimes(fixture.montantPart * 0.1);
    await expect(
      first.$transaction(async (tx) => {
        const reversal = await tx.sinistrePayment.create({
          data: {
            sinistreId: fixture.sinistreId,
            montant100: -reversalAmount,
            datePaiement: new Date(),
            exercice: new Date().getUTCFullYear(),
            createdByUserId: userId!,
            reversalOfId: fixture.paymentId,
            reversalReason: "Settled recovery reversal integrity test",
          },
          select: { id: true },
        });
        await tx.sinistrePaymentParticipation.create({
          data: {
            paymentId: reversal.id,
            reassureurId: reassureurId!,
            layerId: layerId!,
            partPct,
            montantPart: -reversalShare,
          },
        });
      }),
    ).rejects.toThrow();
  }, 30000);

  it("rejects recovery receipts from another claim, reinsurer, party or currency", async () => {
    const fixture = await createPaidClaim(first);
    const otherClaimId = await createClaim(first);
    const validReceipt = await createReceipt(
      first,
      fixture.sinistreId,
      FinancialPartyType.REASSUREUR,
    );
    const otherClaimReceipt = await createReceipt(
      first,
      otherClaimId,
      FinancialPartyType.REASSUREUR,
    );
    const unassignedReceipt = await createReceipt(
      first,
      null,
      FinancialPartyType.REASSUREUR,
    );
    const wrongReassureurReceipt = await createReceipt(
      first,
      fixture.sinistreId,
      FinancialPartyType.REASSUREUR,
      otherReassureurId,
    );
    const cedanteReceipt = await createReceipt(
      first,
      fixture.sinistreId,
      FinancialPartyType.CEDANTE,
      null,
    );
    const foreignCurrencyReceipt = await createReceipt(
      first,
      fixture.sinistreId,
      FinancialPartyType.REASSUREUR,
      reassureurId!,
      otherCurrency,
    );

    const recoveryData = {
      sinistreId: fixture.sinistreId,
      reassureurId: reassureurId!,
      layerId: layerId!,
      methode: RecoveryMethod.ENCAISSEMENT_DIRECT,
      statut: SinistreRecoveryStatut.RECU,
      montant: roundMillimes(fixture.montantPart * 0.1),
      currency,
    };

    await expect(
      first.sinistreRecovery.create({
        data: { ...recoveryData, encaissementId: otherClaimReceipt.id },
      }),
    ).rejects.toThrow();
    await expect(
      first.sinistreRecovery.create({
        data: { ...recoveryData, encaissementId: unassignedReceipt.id },
      }),
    ).rejects.toThrow();
    await expect(
      first.sinistreRecovery.create({
        data: { ...recoveryData, encaissementId: wrongReassureurReceipt.id },
      }),
    ).rejects.toThrow();
    await expect(
      first.sinistreRecovery.create({
        data: { ...recoveryData, encaissementId: cedanteReceipt.id },
      }),
    ).rejects.toThrow();
    await expect(
      first.sinistreRecovery.create({
        data: { ...recoveryData, encaissementId: foreignCurrencyReceipt.id },
      }),
    ).rejects.toThrow();

    await first.sinistreRecovery.create({
      data: { ...recoveryData, encaissementId: validReceipt.id },
    });
    await expect(
      first.encaissement.update({
        where: { id: validReceipt.id },
        data: { reassureurId: otherReassureurId },
      }),
    ).rejects.toThrow();
  });

  it("rejects recoveries linked to a different claim cash call or its other reinsurer receipt", async () => {
    const fixture = await createPaidClaim(first);
    const otherClaimId = await createClaim(first);
    const wrongClaimCall = await first.cashCall.create({
      data: {
        sinistreId: otherClaimId,
        montantDemande: 100,
        initiateur: CashCallInitiateur.CEDANTE,
      },
      select: { id: true },
    });
    const wrongReassureurReceipt = await createReceipt(
      first,
      fixture.sinistreId,
      FinancialPartyType.REASSUREUR,
      otherReassureurId,
    );
    const wrongReassureurCall = await first.cashCall.create({
      data: {
        sinistreId: fixture.sinistreId,
        montantDemande: 100,
        initiateur: CashCallInitiateur.CEDANTE,
        encaissementId: wrongReassureurReceipt.id,
      },
      select: { id: true },
    });
    const recoveryData = {
      sinistreId: fixture.sinistreId,
      reassureurId: reassureurId!,
      layerId: layerId!,
      methode: RecoveryMethod.ENCAISSEMENT_DIRECT,
      statut: SinistreRecoveryStatut.ATTENDU,
      montant: 1,
      currency,
    };

    await expect(
      first.sinistreRecovery.create({
        data: { ...recoveryData, cashCallId: wrongClaimCall.id },
      }),
    ).rejects.toThrow();
    await expect(
      first.sinistreRecovery.create({
        data: { ...recoveryData, cashCallId: wrongReassureurCall.id },
      }),
    ).rejects.toThrow();

    const matchingReceipt = await createReceipt(
      first,
      fixture.sinistreId,
      FinancialPartyType.REASSUREUR,
    );
    const matchingCall = await first.cashCall.create({
      data: {
        sinistreId: fixture.sinistreId,
        montantDemande: 100,
        initiateur: CashCallInitiateur.CEDANTE,
        encaissementId: matchingReceipt.id,
      },
      select: { id: true },
    });
    await first.sinistreRecovery.create({
      data: { ...recoveryData, cashCallId: matchingCall.id },
    });
    const anotherReassureurReceipt = await createReceipt(
      first,
      fixture.sinistreId,
      FinancialPartyType.REASSUREUR,
      otherReassureurId,
    );
    await expect(
      first.cashCall.update({
        where: { id: matchingCall.id },
        data: { encaissementId: anotherReassureurReceipt.id },
      }),
    ).rejects.toThrow();
  });

  it("blocks a recovery until a competing cash-call reassignment commits", async () => {
    const fixture = await createPaidClaim(first);
    const otherClaimId = await createClaim(first);
    const cashCall = await first.cashCall.create({
      data: {
        sinistreId: fixture.sinistreId,
        montantDemande: 100,
        initiateur: CashCallInitiateur.CEDANTE,
      },
      select: { id: true },
    });
    let updatePid = 0;
    let recoveryPid = 0;
    let signalUpdateStaged!: () => void;
    let releaseUpdate!: () => void;
    const updateStaged = new Promise<void>((resolve) => {
      signalUpdateStaged = resolve;
    });
    const holdUpdate = new Promise<void>((resolve) => {
      releaseUpdate = resolve;
    });
    const updateTransaction = first.$transaction(
      async (tx) => {
        const [backend] = await tx.$queryRaw<{ pid: number }[]>`
        SELECT pg_backend_pid() AS pid
      `;
        updatePid = backend.pid;
        await tx.cashCall.update({
          where: { id: cashCall.id },
          data: { sinistreId: otherClaimId },
        });
        signalUpdateStaged();
        await holdUpdate;
      },
      { timeout: 30000 },
    );
    const observer = new PrismaClient({
      datasources: { db: { url: databaseUrl! } },
    });
    let recoveryOutcome:
      | Promise<
          | { status: "fulfilled"; value: unknown }
          | { status: "rejected"; error: unknown }
        >
      | undefined;

    try {
      await Promise.race([
        updateStaged,
        updateTransaction.then(() => {
          throw new Error(
            "Cash-call update finished before the test released it.",
          );
        }),
      ]);

      recoveryOutcome = second
        .$transaction(
          async (tx) => {
            const [backend] = await tx.$queryRaw<{ pid: number }[]>`
            SELECT pg_backend_pid() AS pid
          `;
            recoveryPid = backend.pid;
            return tx.sinistreRecovery.create({
              data: {
                sinistreId: fixture.sinistreId,
                reassureurId: reassureurId!,
                layerId: layerId!,
                methode: RecoveryMethod.ENCAISSEMENT_DIRECT,
                statut: SinistreRecoveryStatut.ATTENDU,
                montant: 1,
                currency,
                cashCallId: cashCall.id,
              },
            });
          },
          { timeout: 30000 },
        )
        .then(
          (value) => ({ status: "fulfilled" as const, value }),
          (error: unknown) => ({ status: "rejected" as const, error }),
        );

      const recoveryStarted = Date.now();
      while (recoveryPid === 0 && Date.now() - recoveryStarted < 5000) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(recoveryPid).toBeGreaterThan(0);

      const lockWaitDeadline = Date.now() + 5000;
      let blockedByUpdate = false;
      while (Date.now() < lockWaitDeadline) {
        const [activity] = await observer.$queryRaw<
          {
            waitEventType: string | null;
            waitEvent: string | null;
            blockingPids: number[];
            queryText: string;
          }[]
        >`
          SELECT
            a.wait_event_type AS "waitEventType",
            a.wait_event AS "waitEvent",
            pg_blocking_pids(a.pid) AS "blockingPids",
            a.query AS "queryText"
          FROM pg_stat_activity a
          WHERE a.pid = ${recoveryPid}
        `;
        if (
          activity?.waitEventType === "Lock" &&
          (activity.waitEvent === "transactionid" ||
            activity.waitEvent === "AdvisoryLock") &&
          activity.blockingPids.includes(updatePid) &&
          activity.queryText.toLowerCase().includes("sinistrerecovery")
        ) {
          blockedByUpdate = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(blockedByUpdate).toBe(true);
    } finally {
      releaseUpdate();
      await updateTransaction;
      await observer.$disconnect();
    }

    const outcome = await recoveryOutcome;
    expect(outcome?.status).toBe("rejected");
    if (outcome?.status === "rejected") {
      expect(String(outcome.error)).toContain(
        "Recovery cash call must belong to the same claim",
      );
    }
    const [persistedCashCall, recoveryCount] = await Promise.all([
      first.cashCall.findUniqueOrThrow({
        where: { id: cashCall.id },
        select: { sinistreId: true },
      }),
      first.sinistreRecovery.count({ where: { cashCallId: cashCall.id } }),
    ]);
    expect(persistedCashCall.sinistreId).toBe(otherClaimId);
    expect(recoveryCount).toBe(0);
  }, 30000);

  it("allows only one concurrent payment request to claim a pending CashCall", async () => {
    const fixture = await createPaidClaim(first);
    const checkpointAt = new Date();
    await first.sinistre.update({
      where: { id: fixture.sinistreId },
      data: {
        reglementCedanteVerifieAt: checkpointAt,
        reglementCedanteVerifieParId: userId!,
        validatedAt: checkpointAt,
        validatedByUserId: userId!,
        avisTransmisAt: checkpointAt,
        comptabiliseAt: checkpointAt,
      },
    });
    const cashCall = await first.cashCall.create({
      data: {
        sinistreId: fixture.sinistreId,
        statut: CashCallStatut.EN_ATTENTE_PAIEMENT,
        montantDemande: 100,
        initiateur: CashCallInitiateur.CEDANTE,
      },
      select: { id: true },
    });

    let readers = 0;
    let releaseReaders!: () => void;
    const bothReadersReady = new Promise<void>((resolve) => {
      releaseReaders = resolve;
    });
    const makeTransactionAdapter = (tx: Prisma.TransactionClient) => ({
      cashCall: {
        findFirst: async (args: Prisma.CashCallFindFirstArgs) => {
          const result = await tx.cashCall.findFirst(args);
          if (args.where?.id === cashCall.id) {
            readers += 1;
            if (readers === 2) releaseReaders();
            await bothReadersReady;
          }
          return result;
        },
        updateMany: (args: Prisma.CashCallUpdateManyArgs) =>
          tx.cashCall.updateMany(args),
        findUniqueOrThrow: (args: Prisma.CashCallFindUniqueOrThrowArgs) =>
          tx.cashCall.findUniqueOrThrow(args),
      },
      sinistreEvent: {
        create: (args: Prisma.SinistreEventCreateArgs) =>
          tx.sinistreEvent.create(args),
      },
      sinistre: {
        update: (args: Prisma.SinistreUpdateArgs) => tx.sinistre.update(args),
      },
    });
    const prismaAdapter = {
      $transaction: (
        callback: (
          tx: ReturnType<typeof makeTransactionAdapter>,
        ) => Promise<unknown>,
      ) => first.$transaction((tx) => callback(makeTransactionAdapter(tx))),
    };
    const service = new CashCallService(
      prismaAdapter as unknown as PrismaService,
      { notifyRole: jest.fn() } as unknown as NotificationService,
      {} as EmailService,
    );

    const outcomes = await Promise.allSettled([
      service.recordPayment(fixture.sinistreId, cashCall.id, 100, userId!),
      service.recordPayment(fixture.sinistreId, cashCall.id, 125, userId!),
    ]);

    const succeeded = outcomes.filter(
      (outcome) => outcome.status === "fulfilled",
    );
    const failed = outcomes.filter((outcome) => outcome.status === "rejected");
    expect(readers).toBe(2);
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);
    if (failed[0].status === "rejected") {
      expect(failed[0].reason).toBeInstanceOf(ConflictException);
    }

    const [persistedCashCall, eventCount, persistedSinistre] =
      await Promise.all([
        first.cashCall.findUniqueOrThrow({ where: { id: cashCall.id } }),
        first.sinistreEvent.count({
          where: {
            sinistreId: fixture.sinistreId,
            type: SinistreEventType.RECUPERATION_ENCAISSEE,
          },
        }),
        first.sinistre.findUniqueOrThrow({
          where: { id: fixture.sinistreId },
          select: { statut: true },
        }),
      ]);
    expect(persistedCashCall.statut).toBe(CashCallStatut.PAIEMENT_RECU);
    expect([100, 125]).toContain(Number(persistedCashCall.montantRecu));
    expect(eventCount).toBe(1);
    expect(persistedSinistre.statut).toBe(SinistreStatut.RECUPERE);
  }, 30000);

  it("validates compensation disbursements by reinsurer, claim, affair and currency", async () => {
    const fixture = await createPaidClaim(first);
    const otherClaimId = await createClaim(first);
    const wrongReassureurPayment = await createDisbursement(first, {
      affaireId: affaireId!,
      receiptReassureurId: otherReassureurId,
    });
    const wrongAffairePayment = await createDisbursement(first, {
      affaireId: otherAffaireSameCurrencyId,
    });
    const wrongClaimPayment = await createDisbursement(first, {
      affaireId: affaireId!,
      sinistreId: otherClaimId,
    });
    const wrongCurrencyPayment = await createDisbursement(first, {
      affaireId: affaireId!,
      currency: otherCurrency,
    });
    const validPayment = await createDisbursement(first, {
      affaireId: affaireId!,
    });
    const recoveryData = {
      sinistreId: fixture.sinistreId,
      reassureurId: reassureurId!,
      layerId: layerId!,
      methode: RecoveryMethod.COMPENSATION,
      statut: SinistreRecoveryStatut.COMPENSE,
      montant: 1,
      currency,
    };

    for (const payment of [
      wrongReassureurPayment,
      wrongAffairePayment,
      wrongClaimPayment,
      wrongCurrencyPayment,
    ]) {
      await expect(
        first.sinistreRecovery.create({
          data: {
            ...recoveryData,
            compensationDecaissementId: payment.id,
          },
        }),
      ).rejects.toThrow();
    }

    const validRecovery = await first.sinistreRecovery.create({
      data: {
        ...recoveryData,
        compensationDecaissementId: validPayment.id,
      },
    });
    expect(validRecovery.compensationDecaissementId).toBe(validPayment.id);
    await expect(
      first.decaissement.update({
        where: { id: validPayment.id },
        data: { affaireId: otherAffaireSameCurrencyId },
      }),
    ).rejects.toThrow();
  });

  it("validates cash-call receipt claim, party type and currency", async () => {
    const sinistreId = await createClaim(first);
    const otherClaimId = await createClaim(first);
    const validReceipt = await createReceipt(
      first,
      sinistreId,
      FinancialPartyType.REASSUREUR,
    );
    const otherClaimReceipt = await createReceipt(
      first,
      otherClaimId,
      FinancialPartyType.REASSUREUR,
    );
    const cedanteReceipt = await createReceipt(
      first,
      sinistreId,
      FinancialPartyType.CEDANTE,
      null,
    );
    const wrongCurrencyReceipt = await createReceipt(
      first,
      sinistreId,
      FinancialPartyType.REASSUREUR,
      reassureurId!,
      otherCurrency,
    );

    await expect(
      first.cashCall.create({
        data: {
          sinistreId,
          montantDemande: 100,
          initiateur: CashCallInitiateur.ARS,
        },
      }),
    ).rejects.toThrow();
    await expect(
      first.cashCall.create({
        data: {
          sinistreId,
          montantDemande: 100,
          initiateur: CashCallInitiateur.CEDANTE,
        },
      }),
    ).resolves.toMatchObject({
      sinistreId,
      initiateur: CashCallInitiateur.CEDANTE,
    });

    await expect(
      first.cashCall.create({
        data: {
          sinistreId,
          montantDemande: 100,
          initiateur: CashCallInitiateur.CEDANTE,
          encaissementId: otherClaimReceipt.id,
        },
      }),
    ).rejects.toThrow();
    await expect(
      first.cashCall.create({
        data: {
          sinistreId,
          montantDemande: 100,
          initiateur: CashCallInitiateur.CEDANTE,
          encaissementId: wrongCurrencyReceipt.id,
        },
      }),
    ).rejects.toThrow();
    await expect(
      first.cashCall.create({
        data: {
          sinistreId,
          montantDemande: 100,
          initiateur: CashCallInitiateur.CEDANTE,
          encaissementId: cedanteReceipt.id,
        },
      }),
    ).rejects.toThrow();

    await expect(
      first.cashCall.create({
        data: {
          sinistreId,
          montantDemande: 100,
          initiateur: CashCallInitiateur.CEDANTE,
          encaissementId: validReceipt.id,
        },
      }),
    ).resolves.toMatchObject({ sinistreId, encaissementId: validReceipt.id });

    const callWithoutReceipt = await first.cashCall.create({
      data: {
        sinistreId,
        montantDemande: 100,
        initiateur: CashCallInitiateur.CEDANTE,
      },
      select: { id: true },
    });
    await expect(
      first.cashCall.update({
        where: { id: callWithoutReceipt.id },
        data: { encaissementId: otherClaimReceipt.id },
      }),
    ).rejects.toThrow();
    await expect(
      first.encaissement.update({
        where: { id: validReceipt.id },
        data: { sinistreId: otherClaimId },
      }),
    ).rejects.toThrow();
  });

  it("requires settlement verification for facultative, treaty and FAC_OB claims", async () => {
    for (const claimAffaireId of workflowAffaireIds) {
      const invalidClaimId = await createClaim(first, claimAffaireId);
      await expect(
        first.sinistre.update({
          where: { id: invalidClaimId },
          data: { statut: SinistreStatut.COMPTABILISE },
        }),
      ).rejects.toThrow();

      const validClaimId = await createClaim(first, claimAffaireId);
      await expect(
        first.sinistre.update({
          where: { id: validClaimId },
          data: {
            statut: SinistreStatut.COMPTABILISE,
            reglementCedanteVerifieAt: new Date(),
            reglementCedanteVerifieParId: userId!,
            validatedAt: new Date(),
            validatedByUserId: userId!,
            avisTransmisAt: new Date(),
            comptabiliseAt: new Date(),
          },
        }),
      ).resolves.toMatchObject({ statut: SinistreStatut.COMPTABILISE });
    }
  });

  it("requires same-transaction SAP audit records for inserts and corrections", async () => {
    const sinistreId = await createClaim(first);
    const exercice = new Date().getUTCFullYear();
    const dateArrete = new Date(Date.UTC(exercice, 11, 31));
    const snapshot = {
      sinistreId,
      exercice,
      dateArrete,
      reserves: 300,
      sap: 200,
    };

    await expect(
      first.$transaction((tx) => tx.sinistreSap.create({ data: snapshot })),
    ).rejects.toThrow();

    const created = await first.$transaction(async (tx) => {
      const sap = await tx.sinistreSap.create({ data: snapshot });
      await tx.sinistreAudit.create({
        data: {
          sinistreId,
          action: "SAP_ADJUSTED",
          before: { sap: null, reserves: null, exercice },
          after: { sap: 200, reserves: 300, exercice },
          userId: userId!,
        },
      });
      return sap;
    });

    await first.sinistreAudit.create({
      data: {
        sinistreId,
        action: "SAP_ADJUSTED",
        before: { sap: 200, reserves: 300, exercice },
        after: { sap: 250, reserves: 350, exercice },
        userId: userId!,
        createdAt: new Date(Date.now() + 60_000),
      },
    });
    await expect(
      first.$transaction((tx) =>
        tx.sinistreSap.update({
          where: { id: created.id },
          data: { sap: 250, reserves: 350 },
        }),
      ),
    ).rejects.toThrow();

    await expect(
      first.$transaction(async (tx) => {
        await tx.sinistreSap.update({
          where: { id: created.id },
          data: { sap: 250, reserves: 350 },
        });
        await tx.sinistreAudit.create({
          data: {
            sinistreId,
            action: "SAP_ADJUSTED",
            before: { sap: 200, reserves: 300, exercice },
            after: { sap: 250, reserves: 349, exercice },
            userId: userId!,
          },
        });
      }),
    ).rejects.toThrow();

    await expect(
      first.$transaction(async (tx) => {
        await tx.sinistreSap.update({
          where: { id: created.id },
          data: { sap: 250, reserves: 350 },
        });
        await tx.sinistreAudit.create({
          data: {
            sinistreId,
            action: "SAP_ADJUSTED",
            before: { sap: 200, reserves: 300, exercice },
            after: { sap: 250, reserves: 350, exercice },
            userId: userId!,
          },
        });
      }),
    ).resolves.toBeUndefined();
  }, 30000);
});
