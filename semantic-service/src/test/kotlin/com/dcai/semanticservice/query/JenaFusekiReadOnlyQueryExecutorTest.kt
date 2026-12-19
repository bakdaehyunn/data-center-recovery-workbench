package com.dcai.semanticservice.query

import com.dcai.semanticservice.runtime.SemanticServiceComposition
import org.apache.jena.query.DatasetFactory
import org.apache.jena.query.ParameterizedSparqlString
import org.apache.jena.query.QueryExecutionFactory
import org.apache.jena.query.QueryFactory
import org.apache.jena.rdf.model.ModelFactory
import org.apache.jena.riot.Lang
import org.apache.jena.riot.RDFParser
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

class JenaFusekiReadOnlyQueryExecutorTest {
    private val repoRoot = SemanticServiceComposition.locateRepoRoot()

    @Test
    fun rejectsUnapprovedQueryIdBeforeNetworkExecution() {
        val executor = JenaFusekiReadOnlyQueryExecutor(
            manifest = ApprovedQueryManifest(
                entries = mapOf(
                    "fixtureNamedGraphInventory" to ApprovedQueryDefinition(
                        id = "fixtureNamedGraphInventory",
                        path = java.nio.file.Path.of("queries/inspection/fixture_named_graph_inventory.select.rq"),
                        mode = QueryMode.SELECT,
                        graphScope = "fixture graphs",
                        sparql = "SELECT * WHERE { ?s ?p ?o } LIMIT 1",
                    ),
                ),
            ),
        )

        assertFailsWith<IllegalStateException> {
            executor.execute("dependencyExposureReasoning")
        }
    }

    @Test
    fun parameterizedReadModelQueriesRemainParseableAfterLiteralBinding() {
        val manifest = ApprovedQueryCatalog(repoRoot).load()
        val parameterizedQueries = mapOf(
            "semanticFollowUpDetail" to "incidentIdParam",
            "semanticIncidentEvidence" to "incidentIdParam",
            "semanticIncidentTimeline" to "incidentIdParam",
            "semanticDependencyImpactByAsset" to "assetIdParam",
            "semanticBlastRadiusByAsset" to "assetIdParam",
            "semanticTrustFindingList" to "trustFindingIdParam",
        )

        parameterizedQueries.forEach { (queryId, parameterName) ->
            val query = ParameterizedSparqlString(manifest.requireQuery(queryId).sparql)
            query.setLiteral(parameterName, "INC-REASONING-0001")

            QueryFactory.create(query.toString())
        }
    }

    @Test
    fun incidentEvidenceReadsDirectAndImpactRecordsWithoutOntologyTriplesInTheCanonicalGraph() {
        val model = ModelFactory.createDefaultModel()
        RDFParser.fromString(
            """
            @prefix dcai: <urn:dcai:ontology:> .
            @prefix id: <urn:test:> .
            @prefix prov: <http://www.w3.org/ns/prov#> .
            id:incident a dcai:InfrastructureIncident ; dcai:hasIdentifier "INC-1" ;
                dcai:hasCurrentStage id:recovery ; prov:wasDerivedFrom id:source .
            id:validation a dcai:ValidationEvidence ; dcai:supportsFact id:incident ;
                dcai:hasValidationId "VAL-1" ; prov:wasDerivedFrom id:validationSource ;
                dcai:hasDelayEventId "EVT-1" ; dcai:hasDelayReason "Recorded validation hold" .
            id:work a dcai:WorkOrderEvidence ; dcai:supportsFact id:incident ;
                dcai:hasWorkOrderId "WO-1" .
            id:impact a dcai:ImpactObservation ; dcai:impactForIncident id:incident .
            id:telemetry a dcai:TelemetryEvidence ; dcai:supportsFact id:impact .
            id:unrelated a dcai:ValidationEvidence ; dcai:supportsFact id:other ;
                dcai:hasValidationId "VAL-OTHER" .
            """.trimIndent(),
        ).lang(Lang.TURTLE).parse(model)
        val dataset = DatasetFactory.create().addNamedModel("urn:dcai:graph:canonical:incident-evidence-test", model)
        val definition = ApprovedQueryCatalog(repoRoot).load().requireQuery("semanticIncidentEvidence")
        val query = ParameterizedSparqlString(definition.sparql).apply { setLiteral("incidentIdParam", "INC-1") }

        QueryExecutionFactory.create(query.asQuery(), dataset).use { execution ->
            val records = execution.execSelect().asSequence().toList()
            assertEquals(setOf("urn:test:validation", "urn:test:work", "urn:test:telemetry"), records.map { it.getResource("evidence").uri }.toSet())
            assertEquals(listOf("VAL-1"), records.mapNotNull { it.getLiteral("validationId")?.string })
            assertEquals(listOf("WO-1"), records.mapNotNull { it.getLiteral("workOrderId")?.string })
            val validation = records.single { it.getLiteral("validationId")?.string == "VAL-1" }
            assertEquals("EVT-1", validation.getLiteral("delayEventId").string)
            assertEquals("Recorded validation hold", validation.getLiteral("delayReason").string)
            assertEquals("urn:test:validationSource", validation.getResource("evidenceSourceRecord").uri)
        }
    }
}
