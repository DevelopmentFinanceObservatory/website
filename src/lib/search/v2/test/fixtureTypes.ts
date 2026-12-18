/**
 * Every generated v2 fixture, typed as the answer it is: tsc fails when a
 * fixture's members do not fit the hand-written types in ../types.ts.
 * Literal values widen to strings here, since a JSON import types them as
 * strings; fixtures.test.ts checks each value against the contract, and that
 * this list names every generated fixture.
 */

import broadTruncatedBroadTruncated from './fixtures/generated/broad-truncated.broadTruncated.json' with { type: 'json' };
import catalogueKenyaCatalogueKenya from './fixtures/generated/catalogue-kenya.catalogueKenya.json' with { type: 'json' };
import crsHierarchicalPurposeCrsHierarchicalPurpose from './fixtures/generated/crs-hierarchical-purpose.crsHierarchicalPurpose.json' with { type: 'json' };
import declinedOutOfScopeDeclinedOutOfScope from './fixtures/generated/declined-out-of-scope.declinedOutOfScope.json' with { type: 'json' };
import definiteExplainOperationDefiniteExplainEdited from './fixtures/generated/definite-explain-operation.definiteExplainEdited.json' with { type: 'json' };
import definiteExplainOperationDefiniteExplainOperation from './fixtures/generated/definite-explain-operation.definiteExplainOperation.json' with { type: 'json' };
import definiteRankOperationDefiniteRankOperation from './fixtures/generated/definite-rank-operation.definiteRankOperation.json' with { type: 'json' };
import definiteSingleDefiniteSingle from './fixtures/generated/definite-single.definiteSingle.json' with { type: 'json' };
import entityAmbiguousEntityAmbiguous from './fixtures/generated/entity-ambiguous.entityAmbiguous.json' with { type: 'json' };
import indexBroadTruncated from './fixtures/generated/index.broadTruncated.json' with { type: 'json' };
import indexCatalogueKenya from './fixtures/generated/index.catalogueKenya.json' with { type: 'json' };
import indexCrsHierarchicalPurpose from './fixtures/generated/index.crsHierarchicalPurpose.json' with { type: 'json' };
import indexDeclinedOutOfScope from './fixtures/generated/index.declinedOutOfScope.json' with { type: 'json' };
import indexDefiniteExplainEdited from './fixtures/generated/index.definiteExplainEdited.json' with { type: 'json' };
import indexDefiniteExplainOperation from './fixtures/generated/index.definiteExplainOperation.json' with { type: 'json' };
import indexDefiniteRankOperation from './fixtures/generated/index.definiteRankOperation.json' with { type: 'json' };
import indexDefiniteSingle from './fixtures/generated/index.definiteSingle.json' with { type: 'json' };
import indexEntityAmbiguous from './fixtures/generated/index.entityAmbiguous.json' with { type: 'json' };
import indexMethodBound from './fixtures/generated/index.methodBound.json' with { type: 'json' };
import indexMethodUnbound from './fixtures/generated/index.methodUnbound.json' with { type: 'json' };
import indexMultiCandidate from './fixtures/generated/index.multiCandidate.json' with { type: 'json' };
import indexRegionGroup from './fixtures/generated/index.regionGroup.json' with { type: 'json' };
import indexTwoPartAmbiguous from './fixtures/generated/index.twoPartAmbiguous.json' with { type: 'json' };
import indexWorldBankAmbiguous from './fixtures/generated/index.worldBankAmbiguous.json' with { type: 'json' };
import methodBoundMethodBound from './fixtures/generated/method-bound.methodBound.json' with { type: 'json' };
import methodUnboundMethodUnbound from './fixtures/generated/method-unbound.methodUnbound.json' with { type: 'json' };
import multiCandidateMultiCandidate from './fixtures/generated/multi-candidate.multiCandidate.json' with { type: 'json' };
import regionGroupRegionGroup from './fixtures/generated/region-group.regionGroup.json' with { type: 'json' };
import servedOptionsServedAid from './fixtures/generated/served-options.servedAid.json' with { type: 'json' };
import servedOptionsServedAidSector from './fixtures/generated/served-options.servedAidSector.json' with { type: 'json' };
import servedOptionsServedDebt from './fixtures/generated/served-options.servedDebt.json' with { type: 'json' };
import servedOptionsServedGdp from './fixtures/generated/served-options.servedGdp.json' with { type: 'json' };
import servedOptionsServedHealth from './fixtures/generated/served-options.servedHealth.json' with { type: 'json' };
import servedOptionsServedMulti from './fixtures/generated/served-options.servedMulti.json' with { type: 'json' };
import twoPartAmbiguousTwoPartAmbiguous from './fixtures/generated/two-part-ambiguous.twoPartAmbiguous.json' with { type: 'json' };
import unitConversionUnitAid from './fixtures/generated/unit-conversion.unitAid.json' with { type: 'json' };
import unitConversionUnitAidEuroConstant from './fixtures/generated/unit-conversion.unitAidEuroConstant.json' with { type: 'json' };
import unitConversionUnitAidFolded from './fixtures/generated/unit-conversion.unitAidFolded.json' with { type: 'json' };
import unitConversionUnitDebt from './fixtures/generated/unit-conversion.unitDebt.json' with { type: 'json' };
import unitConversionUnitHealth from './fixtures/generated/unit-conversion.unitHealth.json' with { type: 'json' };
import worldBankAmbiguousWorldBankAmbiguous from './fixtures/generated/world-bank-ambiguous.worldBankAmbiguous.json' with { type: 'json' };

import type { Answer } from '../types.ts';

/** A type with every string literal widened to `string`. */
export type Widened<T> = T extends string
    ? string
    : T extends readonly (infer Item)[]
      ? Widened<Item>[]
      : T extends object
        ? { [Key in keyof T]: Widened<T[Key]> }
        : T;

export const generatedAnswers = {
    'broad-truncated.broadTruncated.json': broadTruncatedBroadTruncated,
    'catalogue-kenya.catalogueKenya.json': catalogueKenyaCatalogueKenya,
    'crs-hierarchical-purpose.crsHierarchicalPurpose.json':
        crsHierarchicalPurposeCrsHierarchicalPurpose,
    'declined-out-of-scope.declinedOutOfScope.json': declinedOutOfScopeDeclinedOutOfScope,
    'definite-explain-operation.definiteExplainEdited.json':
        definiteExplainOperationDefiniteExplainEdited,
    'definite-explain-operation.definiteExplainOperation.json':
        definiteExplainOperationDefiniteExplainOperation,
    'definite-rank-operation.definiteRankOperation.json':
        definiteRankOperationDefiniteRankOperation,
    'definite-single.definiteSingle.json': definiteSingleDefiniteSingle,
    'entity-ambiguous.entityAmbiguous.json': entityAmbiguousEntityAmbiguous,
    'index.broadTruncated.json': indexBroadTruncated,
    'index.catalogueKenya.json': indexCatalogueKenya,
    'index.crsHierarchicalPurpose.json': indexCrsHierarchicalPurpose,
    'index.declinedOutOfScope.json': indexDeclinedOutOfScope,
    'index.definiteExplainEdited.json': indexDefiniteExplainEdited,
    'index.definiteExplainOperation.json': indexDefiniteExplainOperation,
    'index.definiteRankOperation.json': indexDefiniteRankOperation,
    'index.definiteSingle.json': indexDefiniteSingle,
    'index.entityAmbiguous.json': indexEntityAmbiguous,
    'index.methodBound.json': indexMethodBound,
    'index.methodUnbound.json': indexMethodUnbound,
    'index.multiCandidate.json': indexMultiCandidate,
    'index.regionGroup.json': indexRegionGroup,
    'index.twoPartAmbiguous.json': indexTwoPartAmbiguous,
    'index.worldBankAmbiguous.json': indexWorldBankAmbiguous,
    'method-bound.methodBound.json': methodBoundMethodBound,
    'method-unbound.methodUnbound.json': methodUnboundMethodUnbound,
    'multi-candidate.multiCandidate.json': multiCandidateMultiCandidate,
    'region-group.regionGroup.json': regionGroupRegionGroup,
    'served-options.servedAid.json': servedOptionsServedAid,
    'served-options.servedAidSector.json': servedOptionsServedAidSector,
    'served-options.servedDebt.json': servedOptionsServedDebt,
    'served-options.servedGdp.json': servedOptionsServedGdp,
    'served-options.servedHealth.json': servedOptionsServedHealth,
    'served-options.servedMulti.json': servedOptionsServedMulti,
    'two-part-ambiguous.twoPartAmbiguous.json': twoPartAmbiguousTwoPartAmbiguous,
    'unit-conversion.unitAid.json': unitConversionUnitAid,
    'unit-conversion.unitAidEuroConstant.json': unitConversionUnitAidEuroConstant,
    'unit-conversion.unitAidFolded.json': unitConversionUnitAidFolded,
    'unit-conversion.unitDebt.json': unitConversionUnitDebt,
    'unit-conversion.unitHealth.json': unitConversionUnitHealth,
    'world-bank-ambiguous.worldBankAmbiguous.json': worldBankAmbiguousWorldBankAmbiguous,
} satisfies Record<string, Widened<Answer>>;
