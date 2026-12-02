import {
  Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, StreamableFile,
  UploadedFile, UseGuards, UseInterceptors, UsePipes, ValidationPipe,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import type { Multer } from 'multer';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { BordereauxService } from './bordereaux.service';
import { CreateBordereauDto } from './dto/create-bordereau.dto';
import { UpdateBordereauDto } from './dto/update-bordereau.dto';
import { GenerateBordereauDto } from './dto/generate-bordereau.dto';
import { RejectBordereauDto } from './dto/reject-bordereau.dto';
import { SendBordereauDto } from './dto/send-bordereau.dto';
import { PayBordereauDto } from './dto/pay-bordereau.dto';
import { AttachDocumentDto } from './dto/attach-document.dto';
import { CancelBordereauDto, ReplaceBordereauDto } from './dto/cancel-bordereau.dto';
import { BulkBordereauDto, BulkSendBordereauDto } from './dto/bulk-bordereau.dto';
import { ListBordereauQueryDto } from './dto/list-bordereau.query.dto';
import { DueSoonQueryDto, StatisticsQueryDto, VolumeQueryDto } from './dto/report-range.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { CurrentUserPayload } from '../../common/decorators/current-user.decorator';
import { Permission } from '../../config/permissions.config';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

// Validation is enforced here (not only by a global pipe): unknown properties are rejected, query
// strings are converted/bounded, and nothing reaches the service unvalidated.
@ApiTags('Bordereaux')
@ApiBearerAuth()
@Controller('bordereaux')
@UseGuards(JwtAuthGuard, PermissionsGuard)
@UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
export class BordereauxController {
  constructor(private service: BordereauxService) {}

  // ── Fixed-path GETs — MUST be declared before ':id' routes ────────────

  @Get('statistics')
  @RequirePermissions(Permission.BORDEREAUX_READ)
  getStatistics(@Query() q: StatisticsQueryDto) {
    return this.service.getStatistics(q);
  }

  @Get('reports/aging')
  @RequirePermissions(Permission.BORDEREAUX_READ)
  getAgingReport() {
    return this.service.getAgingReport();
  }

  @Get('reports/volume')
  @RequirePermissions(Permission.BORDEREAUX_READ)
  getVolumeMetrics(@Query() q: VolumeQueryDto) {
    return this.service.getVolumeMetrics(q.startDate, q.endDate);
  }

  @Get('overdue')
  @RequirePermissions(Permission.BORDEREAUX_READ)
  getOverdue() {
    return this.service.getOverdue();
  }

  @Get('due-soon')
  @RequirePermissions(Permission.BORDEREAUX_READ)
  getDueSoon(@Query() q: DueSoonQueryDto) {
    return this.service.getDueSoon(q.days ?? 7);
  }

  @Get('numero/:numero')
  @RequirePermissions(Permission.BORDEREAUX_READ)
  findByNumero(@Param('numero') numero: string) {
    return this.service.findByNumero(numero);
  }

  // ── Collection ──────────────────────────────────────────────────────

  @Get()
  @RequirePermissions(Permission.BORDEREAUX_READ)
  findAll(@Query() q: ListBordereauQueryDto) {
    return this.service.findAll(q);
  }

  @Post()
  @RequirePermissions(Permission.BORDEREAUX_CREATE)
  @ApiOperation({ summary: 'Créer un bordereau manuellement' })
  create(@Body() dto: CreateBordereauDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.create(dto, user?.id);
  }

  @Post('generate')
  @RequirePermissions(Permission.BORDEREAUX_CREATE)
  @ApiOperation({ summary: "Générer automatiquement un bordereau depuis les données de l'affaire" })
  generate(@Body() dto: GenerateBordereauDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.generate(dto, user?.id);
  }

  @Post('bulk-validate')
  @RequirePermissions(Permission.BORDEREAUX_VALIDATE)
  bulkValidate(@Body() dto: BulkBordereauDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.bulkValidate(dto.bordereauIds, user?.id);
  }

  @Post('bulk-archive')
  @RequirePermissions(Permission.BORDEREAUX_PAY)
  bulkArchive(@Body() dto: BulkBordereauDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.bulkArchive(dto.bordereauIds, user?.id);
  }

  @Post('bulk-send')
  @RequirePermissions(Permission.BORDEREAUX_VALIDATE)
  bulkSend(@Body() dto: BulkSendBordereauDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.bulkSend(dto.bordereauIds, dto.recipients, user?.id);
  }

  @Post('bulk-generate-pdf')
  @RequirePermissions(Permission.BORDEREAUX_READ)
  bulkGeneratePdf(@Body() dto: BulkBordereauDto) {
    return this.service.bulkGeneratePdf(dto.bordereauIds);
  }

  // ── Single-resource ─────────────────────────────────────────────────

  @Get(':id')
  @RequirePermissions(Permission.BORDEREAUX_READ)
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.findOne(id);
  }

  @Put(':id')
  @RequirePermissions(Permission.BORDEREAUX_CREATE)
  @ApiOperation({ summary: 'Modifier un bordereau (BROUILLON uniquement)' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBordereauDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.update(id, dto, user?.id);
  }

  @Delete(':id')
  @RequirePermissions(Permission.BORDEREAUX_CREATE)
  @ApiOperation({ summary: 'Supprimer un bordereau (BROUILLON uniquement)' })
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: CurrentUserPayload) {
    return this.service.remove(id, user?.id);
  }

  @Post(':id/replace')
  @RequirePermissions(Permission.BORDEREAUX_CREATE)
  @ApiOperation({ summary: 'Annule et remplace : crée une nouvelle version, le bordereau émis est annulé (motif requis)' })
  replace(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReplaceBordereauDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.replaceIssued(id, dto, user?.id);
  }

  @Patch(':id/cancel')
  @RequirePermissions(Permission.BORDEREAUX_VALIDATE)
  @ApiOperation({ summary: 'Annuler un bordereau validé/émis sans remplacement (motif requis)' })
  cancel(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelBordereauDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.cancel(id, dto, user?.id);
  }

  @Patch(':id/submit-validation')
  @RequirePermissions(Permission.BORDEREAUX_CREATE)
  @ApiOperation({ summary: 'Soumettre pour validation (BROUILLON → EN_VALIDATION)' })
  submit(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: CurrentUserPayload) {
    return this.service.submitForValidation(id, user?.id);
  }

  @Patch(':id/validate')
  @RequirePermissions(Permission.BORDEREAUX_VALIDATE)
  @ApiOperation({ summary: 'Valider (EN_VALIDATION → VALIDE)' })
  validate(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: CurrentUserPayload) {
    return this.service.validate(id, user?.id);
  }

  @Patch(':id/reject')
  @RequirePermissions(Permission.BORDEREAUX_VALIDATE)
  @ApiOperation({ summary: 'Rejeter (EN_VALIDATION → BROUILLON, avec motif)' })
  reject(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RejectBordereauDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.reject(id, dto, user?.id);
  }

  @Patch(':id/send')
  @RequirePermissions(Permission.BORDEREAUX_VALIDATE)
  @ApiOperation({ summary: 'Émettre et envoyer au partenaire (VALIDE → EMIS)' })
  send(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SendBordereauDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.send(id, dto, user?.id);
  }

  @Post(':id/send-reminder')
  @RequirePermissions(Permission.BORDEREAUX_VALIDATE)
  sendReminder(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: CurrentUserPayload) {
    return this.service.sendReminder(id, user?.id);
  }

  @Post(':id/pay')
  @RequirePermissions(Permission.BORDEREAUX_PAY)
  @ApiOperation({ summary: 'Enregistrer un paiement (peut clôturer EMIS → ACQUITTE)' })
  pay(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PayBordereauDto, @CurrentUser() user: CurrentUserPayload) {
    return this.service.pay(id, dto, user?.id);
  }

  @Patch(':id/archive')
  @RequirePermissions(Permission.BORDEREAUX_PAY)
  @ApiOperation({ summary: 'Archiver (ACQUITTE → ARCHIVE)' })
  archive(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: CurrentUserPayload) {
    return this.service.archive(id, user?.id);
  }

  @Get(':id/history')
  @RequirePermissions(Permission.BORDEREAUX_READ)
  getHistory(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.getHistory(id);
  }

  // ── Documents (backed by DocumentLink/Document) ────────────────────

  @Get(':id/documents')
  @RequirePermissions(Permission.BORDEREAUX_READ)
  getDocuments(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.getDocuments(id);
  }

  @Get(':id/documents/validate')
  @RequirePermissions(Permission.BORDEREAUX_READ)
  validateDocuments(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.validateDocuments(id);
  }

  @Post(':id/documents')
  @RequirePermissions(Permission.BORDEREAUX_CREATE)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  uploadDocument(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: Multer.File,
    @Body() dto: AttachDocumentDto,
    @CurrentUser() user: CurrentUserPayload,
  ) {
    return this.service.uploadDocument(id, file, dto, user?.id);
  }

  @Delete(':id/documents/:documentLinkId')
  @RequirePermissions(Permission.BORDEREAUX_CREATE)
  deleteDocument(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentLinkId', ParseUUIDPipe) documentLinkId: string,
    @CurrentUser() user: CurrentUserPayload,
  ) {
    return this.service.deleteDocument(id, documentLinkId, user?.id);
  }

  // ── PDF ──────────────────────────────────────────────────────────────

  @Get(':id/pdf')
  @RequirePermissions(Permission.BORDEREAUX_READ)
  @ApiOperation({ summary: 'Télécharger le PDF du bordereau (copie figée une fois émis)' })
  async downloadPdf(@Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    const { buffer, fileName } = await this.service.getPdf(id);
    const safe = fileName.replace(/[^A-Za-z0-9._-]/g, '_');
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${safe}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return new StreamableFile(buffer);
  }
}
