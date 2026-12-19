package com.dcai.semanticservice.ingestion

import com.dcai.semanticservice.runtime.SemanticServiceComposition
import kotlin.io.path.createTempFile
import kotlin.io.path.writeText
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

class FileSourceExtractLoaderTest {
    private val repoRoot = SemanticServiceComposition.locateRepoRoot()

    @Test
    fun loadsControlledPropertiesFixture() {
        val batch = FileSourceExtractLoader().load(repoRoot.resolve("fixtures/source-extracts/local-controlled-source-v1.properties"))

        assertEquals("local-controlled-source-v1", batch.batchId)
        assertEquals("local-controlled-facility-ops-file", batch.sourceSystemId)
        assertEquals(1, batch.facilities.size)
        assertEquals(1, batch.zones.size)
        assertEquals(4, batch.assets.size)
        assertEquals(1, batch.incidents.size)
        assertEquals(IncidentLifecycleState.IN_PROGRESS, batch.incidents.single().lifecycleState)
        assertEquals(3, batch.dependencies.size)
        assertEquals(
            setOf("ASSET-UPS-A", "ASSET-UPS-B"),
            batch.dependencies.filter { it.dependencyRole == "POWER_SUPPLY" }.map { it.dependencyAssetId }.toSet(),
        )
        assertEquals(1, batch.workflowEvents.size)
        assertEquals(1, batch.impacts.size)
        assertEquals(3, batch.evidence.size)
        assertEquals(setOf("VAL-001", "WO-001"), batch.evidence.filter { it.delayEventId == "EVT-001" }.map { it.evidenceId }.toSet())
    }

    @Test
    fun rejectsInvalidSourceFile() {
        val path = createTempFile(prefix = "invalid-source-extract", suffix = ".properties")
        path.writeText(
            """
            format=dcai-source-extract-v1
            batch.id=bad-source
            sourceSystem.id=bad-source-system
            sourceSystem.label=Bad Source System
            importedAt=2026-06-09T00:00:00Z
            incidents.count=1
            incidents.0.recordId=SRC-INC-001
            incidents.0.payloadHash=sha256:bad
            incidents.0.incidentId=INC-001
            incidents.0.assetId=ASSET-001
            incidents.0.currentStageId=VALIDATION
            """.trimIndent(),
        )

        assertFailsWith<IllegalStateException> {
            FileSourceExtractLoader().load(path)
        }
    }
}
