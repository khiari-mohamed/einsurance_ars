import {
  Controller, Get, Post, Put, Patch, Delete,
  Body, Param, Query, UseGuards, DefaultValuePipe, ParseIntPipe,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiQuery } from '@nestjs/swagger';
import { AffaireStatut, AffaireType } from '@prisma/client';
import { AffairesService } from './affaires.service';
import { CreateAffaireDto } from './dto/create-affaire.dto';
import { UpdateAffaireDto } from './dto/update-affaire.dto';
import { ChangeAffaireStatusDto } from './dto/change-status.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Permission } from '../../config/permissions.config';
import { CreateNegotiationDto, UpdateNegotiationDto } from './dto/negotiation.dto';

@ApiTags('Affaires')
@ApiBearerAuth()
@Controller('affaires')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class AffairesController {
  constructor(private service: AffairesService) {}

  @Get()
  @RequirePermissions(Permission.AFFAIRES_READ)
  @ApiQuery({ name: 'cedanteId', required: false })
  @ApiQuery({ name: 'assureId', required: false })
  @ApiQuery({ name: 'statut', required: false, enum: AffaireStatut })
  @ApiQuery({ name: 'type', required: false, enum: AffaireType })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  findAll(
    @Query('cedanteId') cedanteId?: string,
    @Query('assureId') assureId?: string,
    @Query('statut') statut?: AffaireStatut,
    @Query('type') type?: AffaireType,
    @Query('search') search?: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page?: number,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit?: number,
  ) {
    return this.service.findAll({ cedanteId, assureId, statut, type, search, page, limit });
  }

  @Get('charge-dossier-options')
  @RequirePermissions(Permission.AFFAIRES_READ)
  @ApiOperation({ summary: 'Chargés de dossier sélectionnables' })
  listChargeDossierOptions() { return this.service.listChargeDossierOptions(); }

  @Get(':id')
  @RequirePermissions(Permission.AFFAIRES_READ)
  findOne(@Param('id') id: string) { return this.service.findOne(id); }

  @Post()
  @RequirePermissions(Permission.AFFAIRES_CREATE)
  create(@Body() dto: CreateAffaireDto, @CurrentUser() user: any) {
    return this.service.create(dto, user.id);
  }

  @Put(':id')
  @RequirePermissions(Permission.AFFAIRES_UPDATE)
  update(@Param('id') id: string, @Body() dto: UpdateAffaireDto, @CurrentUser() user: any) {
    return this.service.update(id, dto, user.id);
  }

  @Patch(':id/renewal-details')
  @RequirePermissions(Permission.AFFAIRES_UPDATE)
  updateRenewalDetails(@Param('id') id: string, @Body('details') details: string) {
    return this.service.updateRenewalDetails(id, details);
  }

  @Post(':id/negotiations')
  @RequirePermissions(Permission.AFFAIRES_UPDATE)
  createNegotiation(@Param('id') id: string, @Body() dto: CreateNegotiationDto, @CurrentUser() user: any) {
    return this.service.createNegotiation(id, dto, user.id);
  }

  @Put(':id/negotiations/:negotiationId')
  @RequirePermissions(Permission.AFFAIRES_UPDATE)
  updateNegotiation(@Param('id') id: string, @Param('negotiationId') negotiationId: string, @Body() dto: UpdateNegotiationDto, @CurrentUser() user: any) {
    return this.service.updateNegotiation(id, negotiationId, dto, user.id);
  }

  @Delete(':id/negotiations/:negotiationId')
  @RequirePermissions(Permission.AFFAIRES_UPDATE)
  deleteNegotiation(@Param('id') id: string, @Param('negotiationId') negotiationId: string, @CurrentUser() user: any) {
    return this.service.deleteNegotiation(id, negotiationId, user.id);
  }

  @Patch(':id/status')
  @RequirePermissions(Permission.AFFAIRES_VALIDATE)
  @ApiOperation({ summary: 'Changer le statut d\'une affaire (workflow)' })
  changeStatus(
    @Param('id') id: string,
    // FIX (Affaires pass): was `@Body('statut') statut: AffaireStatut` with
    // no validation at all — any string was accepted and passed straight to
    // the workflow service. Now validated against the enum via a proper DTO.
    @Body() dto: ChangeAffaireStatusDto,
    @CurrentUser() user: any,
  ) {
    return this.service.changeStatus(id, dto.statut, user.id);
  }

  @Post(':id/recalculate-commissions')
  @RequirePermissions(Permission.AFFAIRES_UPDATE)
  @ApiOperation({ summary: 'Recalculer les commissions d\'une affaire facultative' })
  recalculate(@Param('id') id: string) {
    return this.service.recalculateCommissions(id);
  }

  @Delete(':id')
  @RequirePermissions(Permission.AFFAIRES_DELETE)
  remove(@Param('id') id: string, @CurrentUser() user: any) {
    return this.service.remove(id, user.id);
  }
}