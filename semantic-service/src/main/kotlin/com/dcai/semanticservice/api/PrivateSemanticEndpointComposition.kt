package com.dcai.semanticservice.api

import com.dcai.semanticservice.actions.OntologyActionAuditService
import com.dcai.semanticservice.actions.OntologyActionPreconditionValidator
import com.dcai.semanticservice.actions.OntologyActionRdfMapper
import com.dcai.semanticservice.actions.OntologyActionTransitionService
import com.dcai.semanticservice.actions.OntologyActionValidationGate
import com.dcai.semanticservice.governance.AiGovernanceProposalValidationGate
import com.dcai.semanticservice.governance.AiGovernanceReviewService
import com.dcai.semanticservice.graph.FusekiGraphStoreConfig
import com.dcai.semanticservice.graph.FusekiNamedGraphWriter
import com.dcai.semanticservice.graph.FusekiReadOnlyConfig
import com.dcai.semanticservice.query.ApprovedQueryCatalog
import com.dcai.semanticservice.query.JenaFusekiReadOnlyQueryExecutor
import com.dcai.semanticservice.query.QueryContractRegistry
import com.dcai.semanticservice.query.QueryResultShaper
import com.dcai.semanticservice.query.RedisQueryCache
import java.nio.file.Path
import com.dcai.semanticservice.simulation.UpsIngestionSimulation
import com.dcai.semanticservice.simulation.SharedUpsRevisions

object PrivateSemanticEndpointComposition {
    fun createServer(
        repoRoot: Path,
        config: PrivateSemanticQueryEndpointServerConfig = PrivateSemanticQueryEndpointServerConfig(),
        fusekiConfig: FusekiReadOnlyConfig = FusekiReadOnlyConfig.fromEnvironment(),
        graphStoreConfig: FusekiGraphStoreConfig = FusekiGraphStoreConfig.fromEnvironment(),
        log: (String) -> Unit = ::println,
        upsSimulation: UpsIngestionSimulation? = null,
        sharedUpsRevisions: SharedUpsRevisions? = null,
        cacheEnvironment: Map<String, String> = emptyMap(),
    ): PrivateSemanticQueryEndpointServer {
        val manifest = ApprovedQueryCatalog(repoRoot).load()
        val registry = QueryContractRegistry.fromManifest(manifest, requireCompleteManifest = true)
        val cache = if (sharedUpsRevisions != null && upsSimulation == null)
            RedisQueryCache.fromEnvironment(manifest, cacheEnvironment) else null
        val endpoint = PrivateSemanticQueryEndpoint(
            queryExecutor = JenaFusekiReadOnlyQueryExecutor(
                registry = registry,
                config = fusekiConfig,
            ),
            queryResultShaper = QueryResultShaper(registry),
            queryCache = cache,
        )
        val actionEndpoint = PrivateOntologyActionEndpoint(
            actionSubmitter = OntologyActionAuditService(
                mapper = OntologyActionRdfMapper(),
                preconditionValidator = OntologyActionPreconditionValidator(),
                validationGate = OntologyActionValidationGate(repoRoot),
                graphStore = FusekiNamedGraphWriter(graphStoreConfig),
            ),
            transitionSubmitter = OntologyActionTransitionService(
                validationGate = OntologyActionValidationGate(repoRoot),
                graphStore = FusekiNamedGraphWriter(graphStoreConfig),
            ),
        )
        val aiGovernanceEndpoint = PrivateAiGovernanceEndpoint(
            reviewSubmitter = AiGovernanceReviewService(
                validationGate = AiGovernanceProposalValidationGate(repoRoot),
                graphStore = FusekiNamedGraphWriter(graphStoreConfig),
                actionSubmitter = OntologyActionAuditService(
                    mapper = OntologyActionRdfMapper(),
                    preconditionValidator = OntologyActionPreconditionValidator(),
                    validationGate = OntologyActionValidationGate(repoRoot),
                    graphStore = FusekiNamedGraphWriter(graphStoreConfig),
                ),
            ),
        )
        val legacyWrites = upsSimulation == null && sharedUpsRevisions == null
        val readiness = sharedUpsRevisions?.let { it::ready } ?: FusekiReadiness(fusekiConfig)::status
        return PrivateSemanticQueryEndpointServer(endpoint, actionEndpoint.takeIf { legacyWrites },
            aiGovernanceEndpoint.takeIf { legacyWrites }, config, readiness, log, upsSimulation, sharedUpsRevisions, cache,
            codexChat = cacheEnvironment["DCAI_RECOVERY_CODEX_CLI"]?.takeIf(String::isNotBlank)?.let {
                it to repoRoot.resolve("frontend/src/features/recovery-case/runbooks.ko-KR.json")
            })
    }
}
