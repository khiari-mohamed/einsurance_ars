import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
} from "@nestjs/common";
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
} from "@nestjs/swagger";
import { SinistreStatut, CashCallStatut } from "@prisma/client";
import { SinistresService } from "./sinistres.service";
import { SinistreAnalyticsService } from "./sinistre-analytics.service";
import { CreateSinistreDto } from "./dto/create-sinistre.dto";
import { UpdateSinistreDto } from "./dto/update-sinistre.dto";
import { CreateCashCallDto } from "./dto/cash-call.dto";
import { AdjustSapDto } from "./dto/adjust-sap.dto";
import { RecordCashCallPaymentDto } from "./dto/record-cash-call-payment.dto";
import {
  CreateSinistrePaymentDto,
  ReverseSinistrePaymentDto,
  UpdateSinistrePaymentDto,
} from "./dto/sinistre-payment.dto";
import {
  CancelSinistreRecoveryDto,
  CreateSinistreRecoveryDto,
  SettleSinistreRecoveryDto,
} from "./dto/sinistre-recovery.dto";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import { PermissionsGuard } from "../../common/guards/permissions.guard";
import { RequirePermissions } from "../../common/decorators/permissions.decorator";
import { CurrentUser } from "../../common/decorators/current-user.decorator";
import { Permission } from "../../config/permissions.config";

@ApiTags("Sinistres")
@ApiBearerAuth()
@Controller("sinistres")
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class SinistresController {
  constructor(
    private service: SinistresService,
    private analytics: SinistreAnalyticsService,
  ) {}

  @Get()
  @RequirePermissions(Permission.SINISTRES_READ)
  @ApiQuery({ name: "affaireId", required: false })
  @ApiQuery({ name: "statut", required: false, enum: SinistreStatut })
  @ApiQuery({ name: "cedanteId", required: false })
  @ApiQuery({ name: "page", required: false })
  @ApiQuery({ name: "limit", required: false })
  findAll(
    @Query("affaireId") affaireId?: string,
    @Query("statut") statut?: SinistreStatut,
    @Query("cedanteId") cedanteId?: string,
    @Query("page") page?: number,
    @Query("limit") limit?: number,
  ) {
    return this.service.findAll({ affaireId, statut, cedanteId, page, limit });
  }

  // ── Analytics — fixed-path GETs before ':id' ──────────────────────

  @Get("analytics/kpis")
  @RequirePermissions(Permission.SINISTRES_READ)
  @ApiQuery({ name: "cedanteId", required: false })
  @ApiQuery({ name: "year", required: false })
  getKpis(
    @Query("cedanteId") cedanteId?: string,
    @Query("year") year?: number,
  ) {
    return this.analytics.getKpis(cedanteId, year);
  }

  @Get("analytics/loss-ratio")
  @RequirePermissions(Permission.SINISTRES_READ)
  getLossRatio(
    @Query("cedanteId") cedanteId?: string,
    @Query("year") year?: number,
  ) {
    return this.analytics.getLossRatio(cedanteId, year);
  }

  // NEW (Sinistres pass) — real implementations, replacing dead frontend stubs.
  @Get("analytics/evolution")
  @RequirePermissions(Permission.SINISTRES_READ)
  @ApiQuery({ name: "months", required: false })
  getEvolution(@Query("months") months?: number) {
    return this.analytics.getEvolution(months ? Number(months) : 12);
  }

  @Get("analytics/by-cedante")
  @RequirePermissions(Permission.SINISTRES_READ)
  @ApiQuery({ name: "limit", required: false })
  getByCedante(@Query("limit") limit?: number) {
    return this.analytics.getByCedante(limit ? Number(limit) : 10);
  }

  @Get("analytics/by-status")
  @RequirePermissions(Permission.SINISTRES_READ)
  getByStatus() {
    return this.analytics.getByStatus();
  }

  @Get("analytics/aging")
  @RequirePermissions(Permission.SINISTRES_READ)
  getAging() {
    return this.analytics.getAging();
  }

  @Get("eligible-affaires")
  @RequirePermissions(Permission.SINISTRES_CREATE)
  @ApiOperation({
    summary: "Affaires placées disponibles pour une déclaration de sinistre",
  })
  eligibleAffaires(
    @Query("search") search?: string,
    @Query("dateSurvenance") dateSurvenance?: string,
  ) {
    return this.service.findEligibleAffaires(search, dateSurvenance);
  }

  @Get(":id")
  @RequirePermissions(Permission.SINISTRES_READ)
  findOne(@Param("id") id: string) {
    return this.service.findOne(id);
  }

  @Get(":id/events")
  @RequirePermissions(Permission.SINISTRES_READ)
  @ApiOperation({ summary: "Timeline chronologique du sinistre" })
  getEvents(@Param("id") id: string) {
    return this.service.getEvents(id);
  }

  @Get(":id/payments")
  @RequirePermissions(Permission.SINISTRES_READ)
  listPayments(@Param("id") id: string) {
    return this.service.listPayments(id);
  }

  @Get(":id/payment-summary")
  @RequirePermissions(Permission.SINISTRES_READ)
  @ApiQuery({ name: "referenceYear", required: true, type: Number })
  getPaymentExerciseSummary(
    @Param("id") id: string,
    @Query("referenceYear") referenceYear: string,
  ) {
    return this.service.getPaymentExerciseSummary(id, Number(referenceYear));
  }

  @Post(":id/payments")
  @RequirePermissions(Permission.SINISTRES_UPDATE)
  addPayment(
    @Param("id") id: string,
    @Body() dto: CreateSinistrePaymentDto,
    @CurrentUser() user: any,
  ) {
    return this.service.addPayment(id, dto, user.id);
  }

  @Put(":id/payments/:paymentId")
  @RequirePermissions(Permission.SINISTRES_UPDATE)
  updatePayment(
    @Param("id") id: string,
    @Param("paymentId") paymentId: string,
    @Body() dto: UpdateSinistrePaymentDto,
    @CurrentUser() user: any,
  ) {
    return this.service.updatePayment(id, paymentId, dto, user.id);
  }

  @Post(":id/payments/:paymentId/reversals")
  @RequirePermissions(Permission.SINISTRES_UPDATE)
  reversePayment(
    @Param("id") id: string,
    @Param("paymentId") paymentId: string,
    @Body() dto: ReverseSinistrePaymentDto,
    @CurrentUser() user: any,
  ) {
    return this.service.reversePayment(id, paymentId, dto, user.id);
  }

  @Post()
  @RequirePermissions(Permission.SINISTRES_CREATE)
  create(@Body() dto: CreateSinistreDto, @CurrentUser() user: any) {
    return this.service.create(dto, user.id);
  }

  @Put(":id")
  @RequirePermissions(Permission.SINISTRES_UPDATE)
  update(
    @Param("id") id: string,
    @Body() dto: UpdateSinistreDto,
    @CurrentUser() user: any,
  ) {
    return this.service.update(id, dto, user.id);
  }

  @Patch(":id/adjust-sap")
  @RequirePermissions(Permission.SINISTRES_UPDATE)
  @ApiOperation({ summary: "Ajuster le SAP (Sinistres A Payer) au 31/12" })
  adjustSap(
    @Param("id") id: string,
    @Body() dto: AdjustSapDto,
    @CurrentUser() user: any,
  ) {
    return this.service.adjustSap(id, dto, user.id);
  }

  @Patch(":id/submit-validation")
  @RequirePermissions(Permission.SINISTRES_UPDATE)
  @HttpCode(HttpStatus.OK)
  submitValidation(
    @Param("id") id: string,
    @Body("note") note: string,
    @CurrentUser() user: any,
  ) {
    return this.service.submitForValidation(id, user.id, note);
  }

  @Patch(":id/approve")
  @RequirePermissions(Permission.SINISTRES_VALIDATE)
  @HttpCode(HttpStatus.OK)
  approve(
    @Param("id") id: string,
    @Body("note") note: string,
    @CurrentUser() user: any,
  ) {
    return this.service.approve(id, user.id, note);
  }

  @Patch(":id/reject")
  @RequirePermissions(Permission.SINISTRES_VALIDATE)
  @HttpCode(HttpStatus.OK)
  reject(
    @Param("id") id: string,
    @Body("motif") motif: string,
    @CurrentUser() user: any,
  ) {
    return this.service.reject(id, user.id, motif);
  }

  @Patch(":id/declare-reassureurs")
  @RequirePermissions(Permission.SINISTRES_UPDATE)
  @HttpCode(HttpStatus.OK)
  declareReassureurs(
    @Param("id") id: string,
    @Body("note") note: string,
    @CurrentUser() user: any,
  ) {
    return this.service.declareToReassureurs(id, user.id, note);
  }

  @Patch(":id/comptabilise")
  @RequirePermissions(Permission.SINISTRES_UPDATE)
  @HttpCode(HttpStatus.OK)
  comptabilize(
    @Param("id") id: string,
    @Body("note") note: string,
    @CurrentUser() user: any,
  ) {
    return this.service.comptabilize(id, user.id, note);
  }

  @Patch(":id/recovery")
  @RequirePermissions(Permission.SINISTRES_UPDATE)
  @HttpCode(HttpStatus.OK)
  markRecovery(
    @Param("id") id: string,
    @Body("note") note: string,
    @CurrentUser() user: any,
  ) {
    return this.service.markInRecovery(id, user.id, note);
  }

  @Post(":id/recoveries")
  @RequirePermissions(Permission.SINISTRES_UPDATE)
  createRecovery(
    @Param("id") id: string,
    @Body() dto: CreateSinistreRecoveryDto,
    @CurrentUser() user: any,
  ) {
    return this.service.createRecovery(id, dto, user.id);
  }

  @Patch(":id/recoveries/:recoveryId/settle")
  @RequirePermissions(Permission.SINISTRES_UPDATE)
  settleRecovery(
    @Param("id") id: string,
    @Param("recoveryId") recoveryId: string,
    @Body() dto: SettleSinistreRecoveryDto,
    @CurrentUser() user: any,
  ) {
    return this.service.settleRecovery(id, recoveryId, dto, user.id);
  }

  @Patch(":id/recoveries/:recoveryId/cancel")
  @RequirePermissions(Permission.SINISTRES_UPDATE)
  cancelRecovery(
    @Param("id") id: string,
    @Param("recoveryId") recoveryId: string,
    @Body() dto: CancelSinistreRecoveryDto,
    @CurrentUser() user: any,
  ) {
    return this.service.cancelRecovery(id, recoveryId, dto, user.id);
  }

  @Patch(":id/recoveries/finalize")
  @RequirePermissions(Permission.SINISTRES_UPDATE)
  finalizeRecovery(
    @Param("id") id: string,
    @Body("note") note: string,
    @CurrentUser() user: any,
  ) {
    return this.service.finalizeRecovery(id, user.id, note);
  }

  @Patch(":id/close")
  @RequirePermissions(Permission.SINISTRES_CLOSE)
  @HttpCode(HttpStatus.OK)
  close(
    @Param("id") id: string,
    @Body("note") note: string,
    @CurrentUser() user: any,
  ) {
    return this.service.close(id, user.id, note);
  }

  @Patch(":id/verify-cedante-settlement")
  @RequirePermissions(Permission.SINISTRES_UPDATE)
  @HttpCode(HttpStatus.OK)
  verifyCedanteSettlement(
    @Param("id") id: string,
    @Body("note") note: string,
    @CurrentUser() user: any,
  ) {
    return this.service.verifyCedanteSettlement(id, user.id, note);
  }

  @Post(":id/cash-call")
  @RequirePermissions(Permission.SINISTRES_UPDATE)
  @ApiOperation({ summary: "Déclencher un appel au comptant" })
  triggerCashCall(
    @Param("id") id: string,
    @Body() dto: CreateCashCallDto,
    @CurrentUser() user: any,
  ) {
    return this.service.triggerCashCall(id, dto, user.id);
  }

  @Patch(":id/cash-calls/:cashCallId/advance")
  @RequirePermissions(Permission.SINISTRES_UPDATE)
  @HttpCode(HttpStatus.OK)
  advanceCashCall(
    @Param("id") id: string,
    @Param("cashCallId") cashCallId: string,
    @Body("statut") statut: CashCallStatut,
    @Body("note") note: string,
    @CurrentUser() user: any,
  ) {
    return this.service.advanceCashCall(id, cashCallId, statut, user.id, note);
  }

  // NEW (Sinistres pass) — the only real path to CashCallStatut.PAIEMENT_RECU.
  @Post(":id/cash-calls/:cashCallId/record-payment")
  @RequirePermissions(Permission.SINISTRES_UPDATE)
  @ApiOperation({
    summary:
      "Enregistrer le paiement reçu du cash call (EN_ATTENTE_PAIEMENT → PAIEMENT_RECU)",
  })
  recordCashCallPayment(
    @Param("id") id: string,
    @Param("cashCallId") cashCallId: string,
    @Body() dto: RecordCashCallPaymentDto,
    @CurrentUser() user: any,
  ) {
    return this.service.recordCashCallPayment(
      id,
      cashCallId,
      dto.montantRecu,
      user.id,
      dto.encaissementId,
    );
  }
}
