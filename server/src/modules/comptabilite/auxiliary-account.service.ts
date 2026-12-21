import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateAuxiliaryAccountDto } from './dto/create-auxiliary-account.dto';

/** General accounts of the CDC journal schemas (same values as CDC_ACCOUNTS in the engine). */
const CDC_GENERAL = { cedante: '41130000', reassureur: '40130000' } as const;

@Injectable()
export class AuxiliaryAccountService {
  constructor(private prisma: PrismaService) {}

  findAll(planComptableId?: string) {
    return this.prisma.auxiliaryAccount.findMany({
      where: { isActive: true, ...(planComptableId && { planComptableId }) },
      include: {
        planComptable: true,
        cedante: { select: { code: true, raisonSociale: true } },
        reassureur: { select: { code: true, raisonSociale: true } },
        assure: { select: { code: true, raisonSociale: true } },
        coCourtier: { select: { code: true, raisonSociale: true } },
      },
      orderBy: { code: 'asc' },
    });
  }

  async create(data: CreateAuxiliaryAccountDto) {
    const owners = [data.cedanteId, data.reassureurId, data.assureId, data.coCourtId].filter(Boolean);
    if (owners.length !== 1) {
      throw new BadRequestException('Un compte auxiliaire doit appartenir à exactement un tiers (cédante, réassureur, assuré ou co-courtier)');
    }
    const plan = await this.prisma.planComptable.findUnique({ where: { id: data.planComptableId } });
    if (!plan) throw new NotFoundException('Compte général introuvable');
    if (!plan.isActive || !plan.isAuxiliary) {
      throw new BadRequestException(`Le compte ${plan.compte} doit être actif et configuré comme compte auxiliaire`);
    }
    return this.prisma.auxiliaryAccount.create({ data });
  }

  private async general(compte: string) {
    return this.prisma.planComptable.findFirst({ where: { compte, isActive: true } });
  }

  /**
   * Idempotent per (general account, code). An existing auxiliary account is reused ONLY if it already belongs to
   * the requested tiers; otherwise the request is refused instead of silently posting to another party's account.
   */
  private async ensure(compte: string, code: string, libelle: string, owner: { cedanteId?: string; reassureurId?: string }) {
    const plan = await this.general(compte);
    if (!plan) return null;
    const existing = await this.prisma.auxiliaryAccount.findUnique({ where: { planComptableId_code: { planComptableId: plan.id, code } } });
    if (existing) {
      const sameOwner =
        (owner.cedanteId && existing.cedanteId === owner.cedanteId && !existing.reassureurId && !existing.assureId && !existing.coCourtId) ||
        (owner.reassureurId && existing.reassureurId === owner.reassureurId && !existing.cedanteId && !existing.assureId && !existing.coCourtId);
      if (!sameOwner) throw new ConflictException(`Le compte auxiliaire ${code} appartient déjà à un autre tiers`);
      return existing;
    }
    try {
      return await this.prisma.auxiliaryAccount.create({ data: { planComptableId: plan.id, code, libelle, ...owner } });
    } catch (e) {
      if ((e as { code?: string }).code !== 'P2002') throw e;
      return this.ensure(compte, code, libelle, owner);
    }
  }

  createForCedante(cedanteId: string, compteComptable: string, raisonSociale: string) {
    return this.ensure(CDC_GENERAL.cedante, compteComptable, raisonSociale, { cedanteId });
  }

  createForReassureur(reassureurId: string, compteComptable: string, raisonSociale: string) {
    return this.ensure(CDC_GENERAL.reassureur, compteComptable, raisonSociale, { reassureurId });
  }
}