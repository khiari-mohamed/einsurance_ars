import {
  AffaireType,
  BordereauType,
  PrismaClient,
  ReassuranceType,
} from "@prisma/client";
import {
  acquireContractMutationLock,
  lockAffaireForMutation,
} from "../affaires/affaire-mutation-lock";
import { assertFacXolReinsurerCessionAllowed } from "./fac-xol-cession.guard";

const databaseUrl = process.env.CONTRACT_LOCK_TEST_DATABASE_URL;
const affaireId = process.env.CONTRACT_LOCK_TEST_AFFAIRE_ID;
const situationId = process.env.CONTRACT_LOCK_TEST_SITUATION_ID;
const situationLineId = process.env.CONTRACT_LOCK_TEST_SITUATION_LINE_ID;
const xolAffaireId = process.env.CONTRACT_LOCK_TEST_XOL_AFFAIRE_ID;
const integrationDescribe = databaseUrl ? describe : describe.skip;

const pause = (milliseconds: number) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

integrationDescribe("PostgreSQL contract mutation lock concurrency", () => {
  let first: PrismaClient;
  let second: PrismaClient;

  beforeAll(() => {
    if (
      !databaseUrl ||
      !affaireId ||
      !situationId ||
      !situationLineId ||
      !xolAffaireId
    ) {
      throw new Error(
        "Set CONTRACT_LOCK_TEST_DATABASE_URL and all CONTRACT_LOCK_TEST_* fixture IDs to run this opt-in suite.",
      );
    }

    const parsedUrl = new URL(databaseUrl);
    const databaseName = decodeURIComponent(parsedUrl.pathname.slice(1));
    if (!/(^|[_-])test([_-]|$)/i.test(databaseName)) {
      throw new Error(
        'The opt-in concurrency database name must explicitly contain "test".',
      );
    }
    if (
      !["localhost", "127.0.0.1", "[::1]"].includes(
        parsedUrl.hostname.toLowerCase(),
      ) &&
      !parsedUrl.hostname.toLowerCase().includes("test")
    ) {
      throw new Error(
        "The opt-in concurrency database host must be local or explicitly identify a test host.",
      );
    }

    first = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    second = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
  });

  afterAll(async () => {
    if (first) await first.$disconnect();
    if (second) await second.$disconnect();
  });

  it("serializes competing affair mutations without row/advisory lock inversion", async () => {
    let signalLocked: () => void = () => undefined;
    let releaseFirst: () => void = () => undefined;
    const locked = new Promise<void>((resolve) => {
      signalLocked = resolve;
    });
    const waitToCommit = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const firstMutation = first.$transaction(
      async (tx) => {
        await lockAffaireForMutation(tx, affaireId!);
        signalLocked();
        await waitToCommit;
        await tx.$executeRaw`UPDATE "Affaire" SET "updatedAt" = "updatedAt" WHERE "id" = ${affaireId}`;
      },
      { timeout: 10000 },
    );

    await Promise.race([
      locked,
      firstMutation.then(() => {
        throw new Error(
          "The first transaction completed before acquiring its fixture lock.",
        );
      }),
    ]);
    const secondMutation = second.$transaction(
      (tx) => lockAffaireForMutation(tx, affaireId!),
      { timeout: 10000 },
    );

    await pause(100);
    releaseFirst();
    await expect(
      Promise.all([firstMutation, secondMutation]),
    ).resolves.toHaveLength(2);
  }, 20000);

  it("checks situation contents after a concurrent SituationLine update commits", async () => {
    const line = await first.situationLine.findUnique({
      where: { id: situationLineId! },
      select: { situationId: true, affaireId: true, sectionId: true },
    });
    const xolAffaire = await first.affaire.findUnique({
      where: { id: xolAffaireId! },
      select: {
        isActive: true,
        type: true,
        facultativeData: { select: { reassuranceType: true } },
      },
    });
    if (!line || line.situationId !== situationId) {
      throw new Error(
        "The configured SituationLine fixture must belong to the configured Situation.",
      );
    }
    if (line.sectionId !== null) {
      throw new Error(
        "The configured SituationLine fixture must not reference a treaty section.",
      );
    }
    if (
      !xolAffaire?.isActive ||
      xolAffaire.type !== AffaireType.FACULTATIVE ||
      xolAffaire.facultativeData?.reassuranceType !==
        ReassuranceType.NON_PROPORTIONNEL
    ) {
      throw new Error(
        "The configured XOL affair fixture must be a FAC XOL affair.",
      );
    }

    const originalAffaireId = line.affaireId;
    if (originalAffaireId === xolAffaireId) {
      throw new Error(
        "The configured SituationLine must initially reference a non-XOL affair.",
      );
    }
    const originalAffaire = await first.affaire.findUnique({
      where: { id: originalAffaireId },
      select: {
        isActive: true,
        type: true,
        facultativeData: { select: { reassuranceType: true } },
      },
    });
    if (
      !originalAffaire?.isActive ||
      (originalAffaire.type === AffaireType.FACULTATIVE &&
        originalAffaire.facultativeData?.reassuranceType ===
          ReassuranceType.NON_PROPORTIONNEL)
    ) {
      throw new Error(
        "The configured SituationLine must initially reference a non-XOL affair.",
      );
    }

    let signalUpdated: () => void = () => undefined;
    let releaseUpdate: () => void = () => undefined;
    const updated = new Promise<void>((resolve) => {
      signalUpdated = resolve;
    });
    const waitToCommit = new Promise<void>((resolve) => {
      releaseUpdate = resolve;
    });
    const updateLine = first.$transaction(
      async (tx) => {
        await acquireContractMutationLock(tx);
        await tx.situationLine.update({
          where: { id: situationLineId! },
          data: { affaireId: xolAffaireId! },
        });
        signalUpdated();
        await waitToCommit;
      },
      { timeout: 10000 },
    );

    await Promise.race([
      updated,
      updateLine.then(() => {
        throw new Error(
          "The SituationLine transaction completed before updating its fixture.",
        );
      }),
    ]);
    const guardResult = second.$transaction(
      async (tx) => {
        try {
          await assertFacXolReinsurerCessionAllowed(
            BordereauType.CESSION_REASSUREUR,
            undefined,
            situationId,
            tx,
          );
          return "allowed";
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      },
      { timeout: 10000 },
    );

    await pause(100);
    releaseUpdate();
    try {
      await updateLine;
      await expect(guardResult).resolves.toContain("FAC XOL est suspendu");
    } finally {
      releaseUpdate();
      await updateLine.catch(() => undefined);
      await first.$transaction(async (tx) => {
        await acquireContractMutationLock(tx);
        await tx.situationLine.update({
          where: { id: situationLineId! },
          data: { affaireId: originalAffaireId },
        });
      });
    }
  }, 20000);
});
