package com.dcai.semanticservice.reasoning

import com.dcai.semanticservice.ontology.Dcai
import com.dcai.semanticservice.ontology.Prov
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.apache.jena.rdf.model.ModelFactory
import org.apache.jena.vocabulary.RDF

class ReviewPriorityAssessmentTest {
    @Test
    fun defersOnlyWhenCurrentTrustedPassAndFailSupportTheSameFact() {
        val model = ModelFactory.createDefaultModel()
        val incident = model.createResource("urn:test:INC-001")
        val impact = model.createResource("urn:test:IMPACT-001")
        val now = Instant.parse("2026-06-09T00:00:00Z")
        model.add(incident, RDF.type, Dcai.InfrastructureIncident)
        model.add(impact, Dcai.impactForIncident, incident)

        fun validation(id: String, status: String, fact: org.apache.jena.rdf.model.Resource) =
            model.createResource("urn:test:$id")
                .addProperty(RDF.type, Dcai.ValidationEvidence)
                .addProperty(Dcai.supportsFact, fact)
                .addProperty(Dcai.hasConfidenceState, "trusted")
                .addProperty(Dcai.hasEvidenceTimestamp, now.toString())
                .addProperty(Dcai.hasValidationStatus, status)

        fun assess(): org.apache.jena.rdf.model.Resource {
            val output = ModelFactory.createDefaultModel()
            ReviewPriorityAssessment.publish(model, output, output.createResource("urn:test:activity"), "R1", now)
            return output.getResource("urn:dcai:review-priority:INC-001")
        }

        val failed = validation("VAL-FAIL", "failed", incident)
        val passed = validation("VAL-PASS", "PASS", impact)
        val status = model.createProperty("${Dcai.NAMESPACE}hasReviewPriorityStatus")
        assertEquals("PRIORITY_REVIEW", assess().getProperty(status).string)
        passed.removeAll(Dcai.supportsFact).addProperty(Dcai.supportsFact, incident)
        val conflict = assess()
        assertEquals("ASSESSMENT_DEFERRED", conflict.getProperty(status).string)
        assertTrue(conflict.hasProperty(Prov.wasDerivedFrom, failed))
        assertTrue(conflict.hasProperty(Prov.wasDerivedFrom, passed))
        // The current projection excludes a superseded validation while retaining it in history.
        model.removeAll(failed, null, null)
        assertEquals(false, assess().hasProperty(Prov.wasDerivedFrom, failed))
    }
}
