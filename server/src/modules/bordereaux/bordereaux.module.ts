import { Module } from '@nestjs/common';
import { BordereauxController } from './bordereaux.controller';
import { BordereauxService } from './bordereaux.service';
import { ComptabiliteModule } from '../comptabilite/comptabilite.module';
import { ReportingModule } from '../reporting/reporting.module';

// ReportingModule exports PdfGeneratorService (not re-provided here → single Handlebars cache).
// SharedModule is @Global(): SequenceService / AmountToWordsService / EmailService / StorageService
// are injectable without importing it. Unchanged from the original, deliberately.
@Module({
  imports: [ComptabiliteModule, ReportingModule],
  controllers: [BordereauxController],
  providers: [BordereauxService],
  exports: [BordereauxService],
})
export class BordereauxModule {}
