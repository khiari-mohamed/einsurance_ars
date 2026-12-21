import { BadRequestException } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import { SequenceService } from "../../shared/services/sequence.service";
import { SinistreValidationService } from "./sinistre-validation.service";
import { SinistreNotificationService } from "./sinistre-notification.service";
import { CashCallService } from "./cash-call.service";
import { SinistresService } from "./sinistres.service";

type Placement = {
  reassureurId: string;
  partPct: number;
};

function createScenario(options: {
  type?: "TRAITE" | "FACULTATIVE";
  reassuranceType?: "PROPORTIONNEL" | "NON_PROPORTIONNEL";
  headerPlacements?: Placement[];
  sectionPlacements?: Placement[];
  layers?: Array<{
    id: string;
    priorite: number;
    portee: number;
    placements: Placement[];
  }>;
}) {
  const section = {
    id: "section-1",
    anneeSouscription: 2026,
    placements: options.sectionPlacements ?? [],
  };
  const layers = options.layers ?? [];
  const affaire = {
    id: "affaire-1",
    type: options.type ?? "TRAITE",
    statut: "PLACEMENT_REALISE",
    isActive: true,
    currency: "TND",
    reassureurs: options.headerPlacements ?? [],
    facultativeData:
      (options.type ?? "TRAITE") === "FACULTATIVE"
        ? {
            reassuranceType: options.reassuranceType ?? "PROPORTIONNEL",
            nonProportionalLines: layers,
          }
        : null,
    traiteData:
      (options.type ?? "TRAITE") === "FACULTATIVE"
        ? null
        : {
            reassuranceType: options.reassuranceType ?? "PROPORTIONNEL",
            sections: [section],
            nonProportionalLines: layers,
          },
  };
  const createdParticipationRows: Array<
    Placement & { layerId: string | null; montantPart: number }
  > = [];
  const tx = {
    sinistre: {
      create: jest.fn().mockResolvedValue({ id: "sinistre-1" }),
      findUnique: jest.fn().mockImplementation(async () => ({
        id: "sinistre-1",
        xolTermsSnapshot: null,
        cumulReglementAnterieursInitial: 0,
        cumulReglementAnterieursJusquaExercice: new Date().getUTCFullYear() - 1,
        participations: createdParticipationRows.map((row, index) => ({
          ...row,
          id: `participation-${index + 1}`,
        })),
        affaire: {
          facultativeData: affaire.facultativeData,
          traiteData: {
            nonProportionalLines:
              affaire.traiteData?.nonProportionalLines ?? [],
          },
        },
      })),
      update: jest.fn().mockResolvedValue({}),
    },
    sinistreParticipation: {
      createMany: jest.fn().mockImplementation(async ({ data }) => {
        createdParticipationRows.push(...data);
        return { count: data.length };
      }),
      update: jest.fn().mockResolvedValue({}),
    },
    sinistrePayment: { findMany: jest.fn().mockResolvedValue([]) },
    sinistrePaymentParticipation: { findMany: jest.fn().mockResolvedValue([]) },
    sinistreEvent: { create: jest.fn().mockResolvedValue({}) },
    sinistreAudit: { create: jest.fn().mockResolvedValue({}) },
    workflowTask: { create: jest.fn().mockResolvedValue({}) },
  };
  const prisma = {
    affaire: { findUnique: jest.fn().mockResolvedValue(affaire) },
    traiteAffaire: {
      findUnique: jest.fn().mockResolvedValue({
        dateEffet: new Date("2020-01-01T00:00:00.000Z"),
        dateEcheance: new Date("2030-12-31T00:00:00.000Z"),
      }),
    },
    facultativeAffaire: {
      findUnique: jest.fn().mockResolvedValue({
        dateEffet: new Date("2020-01-01T00:00:00.000Z"),
        dateEcheance: new Date("2030-12-31T00:00:00.000Z"),
      }),
    },
    $transaction: jest.fn(
      async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    ),
  };
  const sequence = { next: jest.fn().mockResolvedValue("SIN-2026-0001") };
  const service = new SinistresService(
    prisma as unknown as PrismaService,
    sequence as unknown as SequenceService,
    {} as SinistreValidationService,
    {} as SinistreNotificationService,
    {} as CashCallService,
  );
  jest
    .spyOn(service, "findOne")
    .mockResolvedValue({ id: "sinistre-1" } as never);

  return { affaire, prisma, sequence, service, tx };
}

const claimDto = {
  affaireId: "affaire-1",
  sectionId: "section-1",
  numerPolice: "POL-1",
  numeroSinistreCedante: "CED-1",
  dateSurvenance: "2026-03-01T00:00:00.000Z",
};

describe("SinistresService.create treaty placement resolution", () => {
  it("creates exactly the header participations when the selected section has none", async () => {
    const header = [
      { reassureurId: "re-1", partPct: 40 },
      { reassureurId: "re-2", partPct: 60 },
    ];
    const { service, tx } = createScenario({
      headerPlacements: header,
      sectionPlacements: [],
    });

    await service.create(claimDto, "user-1");

    expect(tx.sinistreParticipation.createMany).toHaveBeenCalledWith({
      data: [
        { ...header[0], montantPart: 0, sinistreId: "sinistre-1" },
        { ...header[1], montantPart: 0, sinistreId: "sinistre-1" },
      ],
    });
    expect(tx.sinistre.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ sectionId: "section-1" }),
      }),
    );
  });

  it("uses only explicit section participations when both placement sources exist", async () => {
    const header = [
      { reassureurId: "re-1", partPct: 40 },
      { reassureurId: "re-2", partPct: 60 },
    ];
    const section = [
      { reassureurId: "re-1", partPct: 30 },
      { reassureurId: "re-2", partPct: 70 },
    ];
    const { service, tx } = createScenario({
      headerPlacements: header,
      sectionPlacements: section,
    });

    await service.create(claimDto, "user-1");

    expect(tx.sinistreParticipation.createMany).toHaveBeenCalledWith({
      data: section.map((placement) => ({
        ...placement,
        montantPart: 0,
        sinistreId: "sinistre-1",
      })),
    });
  });

  it("rejects a proportional treaty with no effective placements before creating a claim", async () => {
    const { service, prisma, sequence, tx } = createScenario({
      headerPlacements: [],
      sectionPlacements: [],
    });

    await expect(service.create(claimDto, "user-1")).rejects.toThrow(
      BadRequestException,
    );

    expect(sequence.next).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.sinistre.create).not.toHaveBeenCalled();
  });

  it("preserves facultative proportional header participations", async () => {
    const header = [{ reassureurId: "re-1", partPct: 100 }];
    const { service, tx } = createScenario({
      type: "FACULTATIVE",
      headerPlacements: header,
    });

    await service.create({ ...claimDto, sectionId: undefined }, "user-1");

    expect(tx.sinistreParticipation.createMany).toHaveBeenCalledWith({
      data: [
        {
          ...header[0],
          montantPart: 0,
          sinistreId: "sinistre-1",
        },
      ],
    });
  });

  it.each(["TRAITE", "FACULTATIVE"] as const)(
    "preserves layer-specific %s XOL participations and terms",
    async (type) => {
      const layer = {
        id: "layer-1",
        priorite: 500,
        portee: 800,
        placements: [{ reassureurId: "re-layer", partPct: 100 }],
      };
      const { service, tx } = createScenario({
        type,
        reassuranceType: "NON_PROPORTIONNEL",
        headerPlacements: [],
        layers: [layer],
      });

      await service.create(
        type === "FACULTATIVE"
          ? { ...claimDto, sectionId: undefined }
          : claimDto,
        "user-1",
      );

      expect(tx.sinistreParticipation.createMany).toHaveBeenCalledWith({
        data: [
          {
            reassureurId: "re-layer",
            layerId: "layer-1",
            partPct: 100,
            montantPart: 0,
            sinistreId: "sinistre-1",
          },
        ],
      });
      expect(tx.sinistre.create.mock.calls[0][0].data.xolTermsSnapshot).toEqual(
        expect.objectContaining({
          layers: [{ layerId: "layer-1", priority: "500", limit: "800" }],
        }),
      );
    },
  );
});
